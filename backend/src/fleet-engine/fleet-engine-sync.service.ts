import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { FleetEngineClient, FleetEngineError, TripStatus } from './fleet-engine-client';
import { stepsBetween, tripIdFor, tripStatusFor } from './fleet-engine-trip';

export const FLEET_ENGINE_ADMIN = 'FLEET_ENGINE_ADMIN';
/** true when completed trips are to be reported to Google for billing (FLEET_ENGINE_BILLING=on). */
export const FLEET_ENGINE_BILLING = 'FLEET_ENGINE_BILLING';
const LOCK_KEY = 727010;
/** Only rides touched in the last day are looked at, so switching the sync on never replays old history. */
const WINDOW = "interval '24 hours'";

interface Row {
  id: string; status: string; driver_id: string | null; vehicle_id: string | null;
  plat: number; plng: number; dlat: number; dlng: number; assignments: number;
  trip_id: string | null; synced_status: string | null; attempts: number | null;
}
const FINISHED = ['COMPLETE', 'CANCELED'];

/**
 * Tells Google Fleet Engine what is happening to our rides, so the Consumer SDK in the rider's app can show the driver coming and the Driver SDK has a trip to work on.
 * Our database stays the truth: this only reads it and copies it across, and a failure here never touches a ride, a payment or a driver. It works from a small table
 * (fleet_engine_sync) saying what Fleet Engine has been told, so it can stop and start, run on several servers, and retry later with a growing wait.
 *
 * Switched on with FLEET_ENGINE_SYNC=on (see fleet-engine.module.ts). Money, dispatch and the apps behave exactly as before when it is off.
 */
@Injectable()
export class FleetEngineSyncService {
  private readonly log = new Logger(FleetEngineSyncService.name);
  private running = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional() @Inject(FLEET_ENGINE_ADMIN) private readonly client: FleetEngineClient | null = null,
    @Optional() @Inject(FLEET_ENGINE_BILLING) private readonly billing: boolean = false,
  ) {}

  get enabled(): boolean { return !!this.client; }

  /** The driver's vehicle must exist in Fleet Engine before the Driver SDK can report on it (Fleet Engine deletes idle ones after 7 days, so this is asked again each time). */
  async ensureVehicle(vehicleId: string): Promise<void> {
    if (!this.client) return;
    try { await this.client.ensureVehicle(vehicleId); } catch (e) { this.log.error(`could not make vehicle ${vehicleId} in Fleet Engine: ${describe(e)}`); }
  }

  /** One pass: brings Fleet Engine up to date with the rides that changed. Returns how many rides were handled. */
  async runOnce(limit = 25): Promise<number> {
    if (!this.client || this.running) return 0;
    this.running = true;
    const lock = await this.pool.connect();
    try {
      if (!(await lock.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY])).rows[0].ok) return 0; // another server is doing it
      try {
        const rows = await this.due(limit);
        for (const r of rows) await this.syncRide(r);
        if (this.billing) await this.reportCompleted(limit);
        return rows.length;
      } finally {
        await lock.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
      }
    } finally {
      lock.release();
      this.running = false;
    }
  }

  private async due(limit: number): Promise<Row[]> {
    const { rows } = await this.pool.query<Row>(
      `WITH x AS (
         SELECT r.id, r.status, r.driver_id, r.updated_at,
                ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng,
                (SELECT count(*) FROM ride_status_history h WHERE h.ride_id = r.id AND h.to_status = 'DRIVER_ASSIGNED')::int AS assignments,
                (SELECT v.id FROM vehicles v WHERE v.driver_id = r.driver_id AND v.active LIMIT 1) AS vehicle_id,
                s.trip_id, s.synced_status, s.attempts, s.next_try_at,
                CASE r.status WHEN 'DRIVER_ASSIGNED' THEN 'ENROUTE_TO_PICKUP' WHEN 'DRIVER_ARRIVED' THEN 'ARRIVED_AT_PICKUP'
                              WHEN 'IN_TRANSIT' THEN 'ENROUTE_TO_DROPOFF' WHEN 'TRIP_STARTED' THEN 'ENROUTE_TO_DROPOFF' WHEN 'TRIP_COMPLETED' THEN 'COMPLETE'
                              WHEN 'CANCELLED_BY_RIDER' THEN 'CANCELED' WHEN 'CANCELLED_BY_DRIVER' THEN 'CANCELED' WHEN 'CANCELLED_BY_SYSTEM' THEN 'CANCELED' END AS want
           FROM rides r LEFT JOIN fleet_engine_sync s ON s.ride_id = r.id
          WHERE r.updated_at > now() - ${WINDOW})
       SELECT * FROM x
        WHERE (next_try_at IS NULL OR next_try_at <= now())
          AND ( (driver_id IS NOT NULL AND want IS NOT NULL AND (synced_status IS DISTINCT FROM want OR trip_id IS DISTINCT FROM CASE WHEN assignments > 1 THEN id::text || '-' || assignments ELSE id::text END))
             OR (trip_id IS NOT NULL AND synced_status NOT IN ('COMPLETE', 'CANCELED') AND (driver_id IS NULL OR want IS NULL)) )
        ORDER BY updated_at LIMIT $1`,
      [limit],
    );
    return rows;
  }

  /**
   * Google charges for each successfully completed trip, and wants each one reported. Only trips that Fleet Engine itself has as COMPLETE are reported
   * (a ride that never reached Fleet Engine is not billable there), each once; a failure is tried again later with a growing wait.
   */
  private async reportCompleted(limit: number): Promise<void> {
    const { rows } = await this.pool.query<{ ride_id: string; trip_id: string; bill_attempts: number }>(
      `SELECT ride_id, trip_id, bill_attempts FROM fleet_engine_sync
        WHERE synced_status = 'COMPLETE' AND billed_at IS NULL AND bill_next_at <= now() ORDER BY bill_next_at LIMIT $1`, [limit]);
    for (const r of rows) {
      try {
        await this.client!.reportBillableTrip(r.trip_id);
        await this.pool.query(`UPDATE fleet_engine_sync SET billed_at = now(), bill_error = NULL WHERE ride_id = $1`, [r.ride_id]);
      } catch (e) {
        const attempts = r.bill_attempts + 1;
        this.log.warn(`reporting trip ${r.trip_id} to Google for billing will be retried: ${describe(e)}`);
        await this.pool.query(
          `UPDATE fleet_engine_sync SET bill_attempts = $2, bill_error = $3, bill_next_at = now() + make_interval(secs => $4) WHERE ride_id = $1`,
          [r.ride_id, attempts, describe(e).slice(0, 300), Math.min(3600, 10 * 2 ** Math.min(attempts, 9))]).catch(() => undefined);
      }
    }
  }

  private async save(rideId: string, tripId: string, status: string, error: string | null, attempts: number) {
    const wait = error ? Math.min(900, 5 * 2 ** Math.min(attempts, 8)) : 0; // seconds: 10, 20, 40 ... up to 15 minutes
    await this.pool.query(
      `INSERT INTO fleet_engine_sync (ride_id, trip_id, synced_status, attempts, last_error, next_try_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6), now())
       ON CONFLICT (ride_id) DO UPDATE SET trip_id = $2, synced_status = $3, attempts = $4, last_error = $5, next_try_at = now() + make_interval(secs => $6), updated_at = now()`,
      [rideId, tripId, status, attempts, error, wait],
    );
  }

  async syncRide(r: Row): Promise<void> {
    const client = this.client!;
    const want = tripStatusFor(r.status);
    const desired = tripIdFor(r.id, r.assignments);
    let tripId = r.trip_id ?? desired;
    let current: string = r.synced_status ?? '';
    let attempts = r.attempts ?? 0;
    try {
      // the trip Fleet Engine has is for a driver the ride no longer has (or an earlier driver): close it first
      if (r.trip_id && !FINISHED.includes(current) && (!r.driver_id || !want || r.trip_id !== desired)) {
        for (const step of stepsBetween(current, 'CANCELED')) await cancelQuietly(client, r.trip_id, step);
        current = 'CANCELED';
        await this.save(r.id, r.trip_id, current, null, 0);
      }
      if (!r.driver_id || !want) return;
      if (want === 'COMPLETE' || want === 'CANCELED') { if (!r.trip_id || r.trip_id !== desired) return; } // never replay a finished ride that Fleet Engine never saw
      if (r.trip_id !== desired || current === 'PENDING') { // a new trip (or one whose making failed last time): its vehicle first, then the trip, given to that vehicle
        if (!r.vehicle_id) throw new Error('the driver has no active vehicle');
        await client.ensureVehicle(r.vehicle_id);
        await client.ensureTrip(desired, { vehicleId: r.vehicle_id, pickup: { lat: r.plat, lng: r.plng }, dropoff: { lat: r.dlat, lng: r.dlng } });
        tripId = desired; current = 'NEW';
        await this.save(r.id, tripId, current, null, 0);
      }
      for (const step of stepsBetween(current as TripStatus, want)) {
        await client.setTripStatus(tripId, step);
        current = step;
        await this.save(r.id, tripId, current, null, 0);
      }
    } catch (e) {
      attempts += 1;
      this.log.warn(`Fleet Engine sync for ride ${r.id} will be retried: ${describe(e)}`);
      // 'PENDING' = the trip has not been made in Fleet Engine yet, so the next try makes it instead of assuming it is there
      await this.save(r.id, tripId, current || 'PENDING', describe(e).slice(0, 300), attempts).catch(() => undefined);
    }
  }
}

/** Closing an old trip must not stop the new one: a trip Fleet Engine no longer has, or one already closed, is as good as closed. */
async function cancelQuietly(client: FleetEngineClient, tripId: string, step: TripStatus) {
  try { await client.setTripStatus(tripId, step); } catch (e) { if (!(e instanceof FleetEngineError && ['NOT_FOUND', 'FAILED_PRECONDITION'].includes(e.code))) throw e; }
}

const describe = (e: unknown) => (e instanceof FleetEngineError ? `${e.status} ${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e));
