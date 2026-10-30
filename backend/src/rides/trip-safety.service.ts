import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { keys } from '../dispatch/dispatch.types';

export type ReviewKind = 'signal_lost' | 'rider_backup' | 'both_silent' | 'no_movement' | 'destination_wait' | 'end_saved_late' | 'priced_at_quote' | 'fare_held';

/** Words for staff, and how loudly each shows in the portal. */
export const REVIEW_TEXT: Record<ReviewKind, { title: string; severity: 'critical' | 'warning' | 'info' }> = {
  signal_lost: { title: 'Driver\'s phone has gone quiet on a trip', severity: 'warning' },
  rider_backup: { title: 'Rider\'s phone is reporting the trip (driver\'s is quiet)', severity: 'warning' },
  both_silent: { title: 'Nobody\'s phone is reporting this trip', severity: 'critical' },
  no_movement: { title: 'Car has not moved for 5 minutes', severity: 'warning' },
  destination_wait: { title: 'Driver is waiting at the destination without ending the trip', severity: 'critical' },
  end_saved_late: { title: 'Trip was ended offline and saved late', severity: 'warning' },
  priced_at_quote: { title: 'Trip priced at the quoted fare: no evidence of the drive', severity: 'critical' },
  fare_held: { title: 'Fare was far above the quote and was held at the quote', severity: 'critical' },
};

const SILENT_AFTER_MS = 60_000;      // no reading from the driver's phone for this long: the rider's phone is asked to report
const ALERT_AFTER_MS = 180_000;      // and for this long: staff are told
const RIDER_FRESH_MS = 135_000;      // the rider's phone reports every 45 s: three in a row missed means it is silent too
const STILL_ALERT_MS = 5 * 60_000;   // a car that has not moved for this long
/** Cleared by themselves when the condition passes or the trip ends. The others stay until a staff member resolves them. */
const TRANSIENT: ReviewKind[] = ['signal_lost', 'rider_backup', 'both_silent', 'no_movement'];

@Injectable()
export class TripSafetyService {
  private readonly log = new Logger(TripSafetyService.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  /** Puts a trip in front of staff. One open review of each kind per trip: asking again changes nothing. */
  async raise(rideId: string, kind: ReviewKind, detail: Record<string, unknown> = {}): Promise<void> {
    try {
      await this.pool.query(`INSERT INTO trip_reviews (ride_id, kind, detail) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [rideId, kind, JSON.stringify(detail)]);
    } catch (e) {
      this.log.error(`could not raise ${kind} for ${rideId}: ${e}`);
    }
  }

  private async clear(rideId: string, kinds: ReviewKind[], why: string): Promise<void> {
    await this.pool.query(`UPDATE trip_reviews SET resolved_at = now(), resolution = $3 WHERE ride_id = $1 AND kind = ANY($2) AND resolved_at IS NULL`, [rideId, kinds, why]);
  }

  /** True when the driver's phone has stopped reporting (its state in the fast store expires 45 s after its last reading). */
  async driverSilent(driverId: string, nowMs = Date.now()): Promise<boolean> {
    const at = Number(await this.redis.hget(keys.driverState(driverId), 'at'));
    return !at || nowMs - at > SILENT_AFTER_MS;
  }

  @Interval(30_000)
  async tick(): Promise<void> {
    if (!(await this.redis.set('lock:trip-safety', '1', 'EX', 25, 'NX'))) return; // another instance is doing it
    try { await this.scan(); } catch (e) { this.log.error(`trip safety scan failed: ${e}`); }
  }

  /** Looks at every trip in progress and raises, or clears, what needs staff. Public so the tests can run it. */
  async scan(nowMs = Date.now()): Promise<void> {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.driver_id, t.destination_arrived_at, t.trip_anchor,
              (SELECT max(received_at) FROM rider_location_points p WHERE p.ride_id = r.id) AS rider_at
         FROM rides r LEFT JOIN ride_tracking t ON t.ride_id = r.id WHERE r.status = 'IN_TRANSIT' AND r.driver_id IS NOT NULL`);
    for (const r of rows) {
      const silentKey = `ride:${r.id}:silent-since`;
      if (await this.driverSilent(r.driver_id, nowMs)) {
        const since = Number((await this.redis.set(silentKey, String(nowMs), 'EX', 3600, 'NX')) ? nowMs : await this.redis.get(silentKey));
        if (nowMs - since >= ALERT_AFTER_MS) {
          const riderOk = r.rider_at && nowMs - new Date(r.rider_at).getTime() <= RIDER_FRESH_MS;
          if (riderOk) { await this.raise(r.id, 'rider_backup', { silentSince: new Date(since).toISOString() }); await this.clear(r.id, ['both_silent'], 'the rider\'s phone is reporting'); }
          else await this.raise(r.id, 'both_silent', { silentSince: new Date(since).toISOString() });
          await this.raise(r.id, 'signal_lost', { silentSince: new Date(since).toISOString() });
        }
      } else {
        await this.redis.del(silentKey);
        await this.clear(r.id, ['signal_lost', 'rider_backup', 'both_silent'], 'the driver\'s phone is reporting again');
      }

      const arrived = r.destination_arrived_at ? new Date(r.destination_arrived_at).getTime() : null;
      const a = r.trip_anchor as { atMs: number; stillMs?: number } | null;
      if (arrived == null && a && a.stillMs && nowMs - a.atMs > STILL_ALERT_MS && nowMs - a.stillMs < 120_000) {
        await this.raise(r.id, 'no_movement', { stoppedAt: new Date(a.atMs).toISOString() });
      } else await this.clear(r.id, ['no_movement'], 'the car moved');
      if (arrived != null && nowMs - arrived > STILL_ALERT_MS) await this.raise(r.id, 'destination_wait', { arrivedAt: new Date(arrived).toISOString() });
    }
    // trips that are no longer in progress: the passing kinds are done
    await this.pool.query(
      `UPDATE trip_reviews v SET resolved_at = now(), resolution = 'the trip ended' FROM rides r
        WHERE r.id = v.ride_id AND v.resolved_at IS NULL AND v.kind = ANY($1) AND r.status <> 'IN_TRANSIT'`, [TRANSIENT]);
  }

  // ---------------------------------------------------------------- the rider's phone as a witness

  /** Keeps the rider's reading, but only while the driver's own phone is silent: the rider's location is not collected otherwise. */
  async saveRiderPoint(riderId: string, rideId: string, p: { lat: number; lng: number; accuracyM?: number; atMs?: number }): Promise<boolean> {
    const ride = (await this.pool.query(`SELECT driver_id, status FROM rides WHERE id = $1 AND rider_id = $2`, [rideId, riderId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    if (ride.status !== 'IN_TRANSIT' || !ride.driver_id || !(await this.driverSilent(ride.driver_id))) return false;
    const at = new Date(p.atMs && Math.abs(Date.now() - p.atMs) < 10 * 60_000 ? p.atMs : Date.now());
    await this.pool.query(
      `INSERT INTO rider_location_points (ride_id, rider_id, recorded_at, location, accuracy_m) VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($5, $4), 4326)::geography, $6) ON CONFLICT DO NOTHING`,
      [rideId, riderId, at, p.lat, p.lng, p.accuracyM ?? null]);
    return true;
  }

  // ---------------------------------------------------------------- staff

  async list(status: 'open' | 'all' = 'open') {
    const { rows } = await this.pool.query(
      `SELECT v.id, v.kind, v.detail, v.created_at, v.resolved_at, v.resolution, r.id AS ride_id, r.short_code, r.status AS ride_status,
              d.full_name AS driver_name, d.phone AS driver_phone, u.full_name AS rider_name, u.phone AS rider_phone
         FROM trip_reviews v JOIN rides r ON r.id = v.ride_id LEFT JOIN users d ON d.id = r.driver_id JOIN users u ON u.id = r.rider_id
        WHERE ($1 = 'all' OR v.resolved_at IS NULL) ORDER BY (v.resolved_at IS NULL) DESC, v.created_at DESC LIMIT 200`, [status]);
    return rows.map((v) => ({
      id: v.id, kind: v.kind as ReviewKind, title: REVIEW_TEXT[v.kind as ReviewKind].title, severity: REVIEW_TEXT[v.kind as ReviewKind].severity, detail: v.detail, createdAt: v.created_at,
      resolvedAt: v.resolved_at, resolution: v.resolution,
      trip: { id: v.ride_id, code: v.short_code, status: v.ride_status },
      driver: v.driver_name ? { name: v.driver_name, phone: v.driver_phone } : null, rider: { name: v.rider_name, phone: v.rider_phone },
    }));
  }

  /** How many are waiting for staff: the count beside Trip Reviews in the portal's menu. */
  async openCount(): Promise<{ open: number; critical: number }> {
    const { rows } = await this.pool.query(`SELECT kind FROM trip_reviews WHERE resolved_at IS NULL`);
    return { open: rows.length, critical: rows.filter((r) => REVIEW_TEXT[r.kind as ReviewKind].severity === 'critical').length };
  }

  async resolve(id: string, staffId: string, note: string): Promise<void> {
    const res = await this.pool.query(`UPDATE trip_reviews SET resolved_at = now(), resolved_by = $2, resolution = $3 WHERE id = $1 AND resolved_at IS NULL RETURNING id`, [id, staffId, note.trim()]);
    if (!res.rows[0]) throw new NotFoundException('review not found, or already resolved');
  }
}
