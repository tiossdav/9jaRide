import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { Anchor, Fix, haversineM, step, trackingConfig } from './tracking';

const CLOCK_ROOM_MS = 30_000;
/** A silence this long, with the car having moved on meanwhile, is a gap in the record: the phone was off or had no GPS. It is bridged by road at settlement. */
const GAP_MS = 120_000;
const GAP_MIN_M = 300;
/** The kept anchor, with the time of the latest reading that showed the car had not moved from it (used to tell when a car has stood still). */
type StoredAnchor = Anchor & { stillMs?: number };

export interface RideProgress {
  /** Metres driven so far on the way to the pickup. */
  pickupTravelledM: number;
  /** Metres driven with the rider so far. When the trip is finished this is the trip's tracked distance. */
  tripTravelledM: number;
  finished: boolean;
}

/**
 * Turns the driver's GPS readings into distance travelled, per booking, and notices arrival at the pickup. Called with every
 * batch of readings that arrives while the driver has a ride; it never throws into the location path.
 */
@Injectable()
export class TrackingService {
  private readonly log = new Logger(TrackingService.name);
  private readonly cfg = trackingConfig();

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** `points` are the driver's accepted readings, oldest first. */
  async record(driverId: string, rideId: string, points: (Fix & { atMs: number })[]): Promise<void> {
    try {
      await this.apply(driverId, rideId, points);
    } catch (e) {
      this.log.error(`tracking failed for ride ${rideId}: ${e}`);
    }
  }

  private async apply(driverId: string, rideId: string, points: Fix[]) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ride = (
        await client.query(
          `SELECT r.status, ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng,
                  (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'DRIVER_ARRIVED' ORDER BY id DESC LIMIT 1) AS arrived_at,
                  (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1) AS started_at
             FROM rides r WHERE r.id = $1 AND r.driver_id = $2`, [rideId, driverId],
        )
      ).rows[0];
      if (!ride || !['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(ride.status)) { await client.query('ROLLBACK'); return; }

      await client.query(`INSERT INTO ride_tracking (ride_id) VALUES ($1) ON CONFLICT (ride_id) DO NOTHING`, [rideId]);
      const t = (await client.query(`SELECT * FROM ride_tracking WHERE ride_id = $1 FOR UPDATE`, [rideId])).rows[0];
      if (t.finished_at) { await client.query('ROLLBACK'); return; }

      let pickupM: number = t.pickup_leg_m;
      let tripM: number = t.trip_m;
      let pAnchor: Anchor | null = t.pickup_anchor;
      let tAnchor: StoredAnchor | null = t.trip_anchor;
      let destAt: number | null = t.destination_arrived_at ? new Date(t.destination_arrived_at).getTime() : null;
      const gaps: unknown[] = Array.isArray(t.trip_gaps) ? [...t.trip_gaps] : [];
      let pJumps: number = t.pickup_jumps;
      let tJumps: number = t.trip_jumps;
      let accepted = 0;
      const ignored = { noise: 0, inaccurate: 0, jump: 0, duplicate: 0 };
      const count = (outcome: string) => {
        if (outcome === 'added' || outcome === 'start' || outcome === 'reset') accepted++;
        else if (outcome === 'noise' || outcome === 'inaccurate' || outcome === 'jump' || outcome === 'duplicate') ignored[outcome]++;
      };
      // phone and server clocks never agree exactly, so the change between the parts of a booking is given some room
      const startedMs = ride.started_at ? new Date(ride.started_at).getTime() - CLOCK_ROOM_MS : null;
      const arrivedMs = ride.arrived_at ? new Date(ride.arrived_at).getTime() - CLOCK_ROOM_MS : null;

      for (const p of points) {
        // which part of the booking this reading belongs to is decided by when it was taken, so an offline batch lands in the right one
        if (startedMs != null && p.atMs >= startedMs) {
          const before: StoredAnchor | null = tAnchor;
          const r = step(tAnchor, tJumps, p, this.cfg);
          tripM += r.addM; tAnchor = r.anchor; tJumps = r.jumps;
          count(r.outcome);
          // Standing still is remembered with the anchor, so a car that has not moved for 5 minutes can be asked if all is well.
          if (r.outcome === 'noise' && tAnchor) tAnchor = { ...tAnchor, stillMs: p.atMs };
          // The car moved a long way after a long silence: nobody saw that stretch. It is written down and bridged by road when the trip is priced.
          if (r.outcome === 'added' && before && p.atMs - Math.max(before.atMs, before.stillMs ?? 0) > GAP_MS && r.addM > GAP_MIN_M) {
            gaps.push({ from: { lat: before.lat, lng: before.lng, atMs: Math.max(before.atMs, before.stillMs ?? 0) }, to: { lat: p.lat, lng: p.lng, atMs: p.atMs }, straightM: Math.round(r.addM) });
          }
          // arrival at the destination is the reading's own time: the first good one within the radius, forgotten if the car then drives well away
          if (p.accuracyM == null || p.accuracyM <= this.cfg.maxAccuracyM) {
            const d = haversineM(p, { lat: ride.dlat, lng: ride.dlng });
            if (d <= this.cfg.destinationRadiusM && destAt == null) destAt = p.atMs;
            else if (d > this.cfg.destinationRadiusM * 3 && destAt != null) destAt = null;
          }
        } else if (arrivedMs != null && p.atMs >= arrivedMs) {
          continue; // waiting at the pickup: no distance
        } else {
          const r = step(pAnchor, pJumps, p, this.cfg);
          pickupM += r.addM; pAnchor = r.anchor; pJumps = r.jumps;
          count(r.outcome);
        }
      }
      await client.query(
        `UPDATE ride_tracking SET pickup_leg_m = $2, trip_m = $3, pickup_anchor = $4, trip_anchor = $5, pickup_jumps = $6, trip_jumps = $7,
                accepted_points = accepted_points + $8, ignored_points = ignored_points + $9, updated_at = now(),
                noise_points = noise_points + $10, inaccurate_points = inaccurate_points + $11, jump_points = jump_points + $12, duplicate_points = duplicate_points + $13,
                destination_arrived_at = $14, trip_gaps = $15::jsonb
          WHERE ride_id = $1`,
        [rideId, Math.round(pickupM), Math.round(tripM), pAnchor, tAnchor, pJumps, tJumps, accepted, ignored.noise + ignored.inaccurate + ignored.jump + ignored.duplicate,
         ignored.noise, ignored.inaccurate, ignored.jump, ignored.duplicate, destAt == null ? null : new Date(destAt), JSON.stringify(gaps)],
      );

      // The newest good reading within the arrival radius of the pickup moves the booking to "arrived" by itself.
      const newest = points[points.length - 1];
      if (ride.status === 'DRIVER_ASSIGNED' && newest && (newest.accuracyM == null || newest.accuracyM <= this.cfg.maxAccuracyM)
          && haversineM(newest, { lat: ride.plat, lng: ride.plng }) <= this.cfg.arriveRadiusM) {
        const res = await client.query(`UPDATE rides SET status = 'DRIVER_ARRIVED', updated_at = now() WHERE id = $1 AND driver_id = $2 AND status = 'DRIVER_ASSIGNED'`, [rideId, driverId]);
        if (res.rowCount) {
          await client.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, reason) VALUES ($1, 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', $2, 'reached the pickup point')`, [rideId, driverId]);
        }
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** The distances are final once the trip is completed. */
  async finish(rideId: string): Promise<void> {
    await this.pool.query(`UPDATE ride_tracking SET finished_at = now(), updated_at = now() WHERE ride_id = $1 AND finished_at IS NULL`, [rideId]);
  }

  async progress(rideId: string): Promise<RideProgress> {
    const t = (await this.pool.query(`SELECT pickup_leg_m, trip_m, finished_at FROM ride_tracking WHERE ride_id = $1`, [rideId])).rows[0];
    return { pickupTravelledM: t?.pickup_leg_m ?? 0, tripTravelledM: t?.trip_m ?? 0, finished: !!t?.finished_at };
  }
}
