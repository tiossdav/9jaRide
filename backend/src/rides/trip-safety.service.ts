import { TrackingService } from './tracking.service';
import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { keys } from '../dispatch/dispatch.types';

/**
 * What each kind is, and how far it travels:
 *  - log:   only written down on the trip (already resolved); the system settles it from its own records. Staff see it on the trip's history ("All").
 *  - page:  waits on the Trip Reviews page for a decision, with a count in the menu, but no pop-up.
 *  - alert: also pops up in the bell: only safety.
 */
export type ReviewKind = 'signal_lost' | 'rider_backup' | 'both_silent' | 'destination_wait' | 'end_saved_late' | 'gap_bridged' | 'no_response' | 'not_ok' | 'fare_held';
export type ReviewLevel = 'log' | 'page' | 'alert';

export const REVIEW_TEXT: Record<ReviewKind, { title: string; severity: 'critical' | 'warning' | 'info'; level: ReviewLevel }> = {
  signal_lost: { title: 'Driver\'s phone went quiet on a trip', severity: 'info', level: 'log' },
  rider_backup: { title: 'Rider\'s phone reported the trip while the driver\'s was quiet', severity: 'info', level: 'log' },
  destination_wait: { title: 'Driver waited at the destination before the trip was ended', severity: 'info', level: 'log' },
  end_saved_late: { title: 'Trip was ended offline and saved late', severity: 'info', level: 'log' },
  gap_bridged: { title: 'A stretch nobody recorded was added by road distance', severity: 'warning', level: 'log' },
  fare_held: { title: 'Fare was far above the quote and was charged at the quote', severity: 'warning', level: 'page' },
  both_silent: { title: 'Nobody\'s phone is reporting this trip', severity: 'critical', level: 'alert' },
  no_response: { title: 'Car stopped for 5 minutes and nobody answered the safety check', severity: 'critical', level: 'alert' },
  not_ok: { title: 'Someone said they are not okay on a trip', severity: 'critical', level: 'alert' },
};

const SILENT_AFTER_MS = 60_000;      // no reading from the driver's phone for this long: the rider's phone is asked to report
const ALERT_AFTER_MS = 180_000;      // and for this long: staff are told
const RIDER_FRESH_MS = 135_000;      // the rider's phone reports every 45 s: three in a row missed means it is silent too
const STILL_ASK_MS = 5 * 60_000;     // a car that has not moved for this long is asked if all is well
const ANSWER_WITHIN_MS = 2 * 60_000; // and staff are told only if nobody answers in this time
const ASK_AGAIN_AFTER_MS = 10 * 60_000;

@Injectable()
export class TripSafetyService {
  private readonly log = new Logger(TripSafetyService.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis, @Optional() private readonly tracking?: TrackingService) {}

  /**
   * Records something about a trip, at the kind's level (or the given one): "log" kinds are saved already resolved, once per trip, and never reach staff unless they look at
   * the trip; "page" and "alert" kinds are open for staff, one open review of each kind per trip.
   */
  async raise(rideId: string, kind: ReviewKind, detail: Record<string, unknown> = {}, level: ReviewLevel = REVIEW_TEXT[kind].level): Promise<void> {
    try {
      if (level === 'log') {
        await this.pool.query(
          `INSERT INTO trip_reviews (ride_id, kind, detail, resolved_at, resolution) SELECT $1, $2, $3, now(), 'Recorded by the system'
            WHERE NOT EXISTS (SELECT 1 FROM trip_reviews WHERE ride_id = $1 AND kind = $2)`, [rideId, kind, JSON.stringify(detail)]);
      } else {
        await this.pool.query(`INSERT INTO trip_reviews (ride_id, kind, detail) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [rideId, kind, JSON.stringify(detail)]);
      }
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

  /** Looks at every trip in progress and raises, or clears, what needs doing. Public so the tests can run it. */
  async scan(nowMs = Date.now()): Promise<void> {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.driver_id, t.destination_arrived_at, t.trip_anchor,
              EXISTS (SELECT 1 FROM ride_stopovers s WHERE s.ride_id = r.id AND s.ended_at IS NULL AND s.rider_said_no_at IS NULL) AS on_stopover,
              (SELECT max(received_at) FROM rider_location_points p WHERE p.ride_id = r.id) AS rider_at
         FROM rides r LEFT JOIN ride_tracking t ON t.ride_id = r.id WHERE r.status = 'IN_TRANSIT' AND r.driver_id IS NOT NULL`);
    for (const r of rows) {
      const live = await this.tracking?.buffered(r.id); // newer than the database while it waits to be saved
      if (live) Object.assign(r, { destination_arrived_at: live.destination_arrived_at, trip_anchor: live.trip_anchor });
      const silentKey = `ride:${r.id}:silent-since`;
      if (await this.driverSilent(r.driver_id, nowMs)) {
        const since = Number((await this.redis.set(silentKey, String(nowMs), 'EX', 3600, 'NX')) ? nowMs : await this.redis.get(silentKey));
        if (nowMs - since >= ALERT_AFTER_MS) {
          const silentSince = new Date(since).toISOString();
          await this.raise(r.id, 'signal_lost', { silentSince });
          const riderOk = r.rider_at && nowMs - new Date(r.rider_at).getTime() <= RIDER_FRESH_MS;
          if (riderOk) { await this.raise(r.id, 'rider_backup', { silentSince }); await this.clear(r.id, ['both_silent'], 'the rider\'s phone is reporting'); }
          else await this.raise(r.id, 'both_silent', { silentSince });
        }
      } else {
        await this.redis.del(silentKey);
        await this.clear(r.id, ['both_silent'], 'the driver\'s phone is reporting again');
      }

      const arrived = r.destination_arrived_at ? new Date(r.destination_arrived_at).getTime() : null;
      const a = r.trip_anchor as { atMs: number; stillMs?: number } | null;
      // a car that has not moved for 5 minutes (its phone still reporting, not at the destination) is asked if all is well; standing in traffic costs nobody an alert
      if (arrived == null && !r.on_stopover && a && a.stillMs && nowMs - a.atMs > STILL_ASK_MS && nowMs - a.stillMs < 120_000) {
        await this.pool.query(
          `INSERT INTO trip_safety_checks (ride_id, asked_at) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM trip_safety_checks WHERE ride_id = $1 AND asked_at > $3)`,
          [r.id, new Date(nowMs), new Date(nowMs - ASK_AGAIN_AFTER_MS)]);
      }
      if (arrived != null && nowMs - arrived > STILL_ASK_MS) await this.raise(r.id, 'destination_wait', { arrivedAt: new Date(arrived).toISOString() });
    }
    // asked and not answered in time: now staff hear
    const unanswered = (await this.pool.query(
      `UPDATE trip_safety_checks SET escalated_at = now() WHERE answered_at IS NULL AND escalated_at IS NULL AND asked_at < $1 RETURNING ride_id, asked_at`, [new Date(nowMs - ANSWER_WITHIN_MS)])).rows;
    for (const c of unanswered) await this.raise(c.ride_id, 'no_response', { askedAt: new Date(c.asked_at).toISOString() });
    // trips that are no longer in progress: the passing alert is done
    await this.pool.query(
      `UPDATE trip_reviews v SET resolved_at = now(), resolution = 'the trip ended' FROM rides r
        WHERE r.id = v.ride_id AND v.resolved_at IS NULL AND v.kind = 'both_silent' AND r.status <> 'IN_TRANSIT'`);
  }

  // ---------------------------------------------------------------- "are you okay?"

  /** The question waiting for an answer on this trip, for both phones to show; null when there is none. */
  async openCheck(rideId: string): Promise<{ id: string; askedAt: string } | null> {
    const c = (await this.pool.query(`SELECT id, asked_at FROM trip_safety_checks WHERE ride_id = $1 AND answered_at IS NULL ORDER BY asked_at DESC LIMIT 1`, [rideId])).rows[0];
    return c ? { id: c.id as string, askedAt: new Date(c.asked_at).toISOString() } : null;
  }

  /** Either person answers for the trip: fine closes it, "not okay" goes straight to staff. */
  async answerCheck(userId: string, role: 'rider' | 'driver', rideId: string, ok: boolean): Promise<void> {
    const ride = (await this.pool.query(`SELECT 1 FROM rides WHERE id = $1 AND ${role === 'rider' ? 'rider_id' : 'driver_id'} = $2`, [rideId, userId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    const res = await this.pool.query(
      `UPDATE trip_safety_checks SET answered_by = $2, answered_role = $3, ok = $4, answered_at = now()
        WHERE id = (SELECT id FROM trip_safety_checks WHERE ride_id = $1 AND answered_at IS NULL ORDER BY asked_at DESC LIMIT 1) RETURNING id`, [rideId, userId, role, ok]);
    if (!res.rows[0]) return; // nothing was being asked any more
    if (ok) await this.clear(rideId, ['no_response'], `${role} answered that all is well`);
    else await this.raise(rideId, 'not_ok', { by: role });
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
      id: v.id, kind: v.kind as ReviewKind, title: REVIEW_TEXT[v.kind as ReviewKind].title, severity: REVIEW_TEXT[v.kind as ReviewKind].severity, level: REVIEW_TEXT[v.kind as ReviewKind].level, detail: v.detail, createdAt: v.created_at,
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
