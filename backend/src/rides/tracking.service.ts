import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { Anchor, Fix, haversineM, step, trackingConfig } from './tracking';
import { bufferSeconds, withLock } from './trip-buffer';

const CLOCK_ROOM_MS = 30_000;
/** A silence this long, with the car having moved on meanwhile, is a gap in the record: the phone was off or had no GPS. It is bridged by road at settlement. */
const GAP_MS = 120_000;
const GAP_MIN_M = 300;
/** The kept anchor, with the time of the latest reading that showed the car had not moved from it (used to tell when a car has stood still). */
type StoredAnchor = Anchor & { stillMs?: number };

/** A ride_tracking row, as it is held while waiting to be saved. */
export interface TrackingState {
  pickup_leg_m: number; trip_m: number; pickup_anchor: Anchor | null; trip_anchor: StoredAnchor | null; pickup_jumps: number; trip_jumps: number;
  accepted_points: number; ignored_points: number; noise_points: number; inaccurate_points: number; jump_points: number; duplicate_points: number;
  destination_arrived_at: string | null; trip_gaps: unknown[]; finished_at: string | null;
}

const blank = (): TrackingState => ({
  pickup_leg_m: 0, trip_m: 0, pickup_anchor: null, trip_anchor: null, pickup_jumps: 0, trip_jumps: 0, accepted_points: 0, ignored_points: 0,
  noise_points: 0, inaccurate_points: 0, jump_points: 0, duplicate_points: 0, destination_arrived_at: null, trip_gaps: [], finished_at: null,
});
const stateKey = (rideId: string) => `trk:state:${rideId}`;
const lockKey = (rideId: string) => `trk:lock:${rideId}`;
const DIRTY = 'trk:dirty';
/** Far longer than the save interval: only a backstop for a ride that nothing ever saves. */
const KEEP_SECONDS = 86_400;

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

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  /** `points` are the driver's accepted readings, oldest first. */
  async record(driverId: string, rideId: string, points: (Fix & { atMs: number })[]): Promise<void> {
    try {
      await this.apply(driverId, rideId, points);
    } catch (e) {
      this.log.error(`tracking failed for ride ${rideId}: ${e}`);
    }
  }

  private async apply(driverId: string, rideId: string, points: Fix[]) {
    await withLock(this.redis, lockKey(rideId), async () => {
      const ride = (
        await this.pool.query(
          `SELECT r.status, ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng,
                  (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'DRIVER_ARRIVED' ORDER BY id DESC LIMIT 1) AS arrived_at,
                  (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1) AS started_at
             FROM rides r WHERE r.id = $1 AND r.driver_id = $2`, [rideId, driverId],
        )
      ).rows[0];
      if (!ride || !['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(ride.status)) return;

      const t = (await this.buffered(rideId)) ?? (await this.stored(rideId)) ?? blank();
      if (t.finished_at) return;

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
      const next: TrackingState = {
        pickup_leg_m: Math.round(pickupM), trip_m: Math.round(tripM), pickup_anchor: pAnchor, trip_anchor: tAnchor, pickup_jumps: pJumps, trip_jumps: tJumps,
        accepted_points: t.accepted_points + accepted, ignored_points: t.ignored_points + ignored.noise + ignored.inaccurate + ignored.jump + ignored.duplicate,
        noise_points: t.noise_points + ignored.noise, inaccurate_points: t.inaccurate_points + ignored.inaccurate, jump_points: t.jump_points + ignored.jump,
        duplicate_points: t.duplicate_points + ignored.duplicate, destination_arrived_at: destAt == null ? null : new Date(destAt).toISOString(), trip_gaps: gaps, finished_at: null,
      };
      if (bufferSeconds() === 0) await this.persist(rideId, next);
      else await this.redis.multi().set(stateKey(rideId), JSON.stringify(next), 'EX', KEEP_SECONDS).sadd(DIRTY, rideId).exec();

      // The newest good reading within the arrival radius of the pickup moves the booking to "arrived" by itself. A status is never buffered.
      const newest = points[points.length - 1];
      if (ride.status === 'DRIVER_ASSIGNED' && newest && (newest.accuracyM == null || newest.accuracyM <= this.cfg.maxAccuracyM)
          && haversineM(newest, { lat: ride.plat, lng: ride.plng }) <= this.cfg.arriveRadiusM) {
        await this.pool.query(
          `WITH moved AS (UPDATE rides SET status = 'DRIVER_ARRIVED', updated_at = now() WHERE id = $1 AND driver_id = $2 AND status = 'DRIVER_ASSIGNED' RETURNING id)
           INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, reason) SELECT id, 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', $2, 'reached the pickup point' FROM moved`,
          [rideId, driverId],
        );
      }
    });
  }

  /** The running totals still waiting to be saved, or null when the database is up to date. */
  async buffered(rideId: string): Promise<TrackingState | null> {
    const raw = await this.redis.get(stateKey(rideId));
    return raw ? (JSON.parse(raw) as TrackingState) : null;
  }

  private async stored(rideId: string): Promise<TrackingState | null> {
    return (await this.pool.query(`SELECT * FROM ride_tracking WHERE ride_id = $1`, [rideId])).rows[0] ?? null;
  }

  private async persist(rideId: string, t: TrackingState): Promise<void> {
    await this.pool.query(
      `INSERT INTO ride_tracking AS rt (ride_id, pickup_leg_m, trip_m, pickup_anchor, trip_anchor, pickup_jumps, trip_jumps, accepted_points, ignored_points,
                                        noise_points, inaccurate_points, jump_points, duplicate_points, destination_arrived_at, trip_gaps)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
       ON CONFLICT (ride_id) DO UPDATE SET pickup_leg_m = $2, trip_m = $3, pickup_anchor = $4, trip_anchor = $5, pickup_jumps = $6, trip_jumps = $7,
              accepted_points = $8, ignored_points = $9, noise_points = $10, inaccurate_points = $11, jump_points = $12, duplicate_points = $13,
              destination_arrived_at = $14, trip_gaps = $15::jsonb, updated_at = now()
        WHERE rt.finished_at IS NULL`,
      [rideId, t.pickup_leg_m, t.trip_m, t.pickup_anchor, t.trip_anchor, t.pickup_jumps, t.trip_jumps, t.accepted_points, t.ignored_points,
       t.noise_points, t.inaccurate_points, t.jump_points, t.duplicate_points, t.destination_arrived_at, JSON.stringify(t.trip_gaps)],
    );
  }

  /** Saves one booking's totals to the database now. Call it before reading ride_tracking for anything that matters. */
  async sync(rideId: string): Promise<void> {
    if (!(await this.redis.exists(stateKey(rideId)))) return;
    await withLock(this.redis, lockKey(rideId), async () => {
      const t = await this.buffered(rideId);
      if (t) await this.persist(rideId, t);
      await this.redis.multi().del(stateKey(rideId)).srem(DIRTY, rideId).exec();
    });
  }

  async syncAll(): Promise<void> {
    for (const rideId of await this.redis.smembers(DIRTY)) {
      await this.sync(rideId).catch((e) => this.log.error(`could not save the tracking of ride ${rideId}: ${e}`));
    }
  }

  /** The distances are final once the trip is completed. */
  async finish(rideId: string): Promise<void> {
    await this.sync(rideId);
    await this.pool.query(`UPDATE ride_tracking SET finished_at = now(), updated_at = now() WHERE ride_id = $1 AND finished_at IS NULL`, [rideId]);
  }

  async progress(rideId: string): Promise<RideProgress> {
    const t = (await this.buffered(rideId)) ?? (await this.stored(rideId));
    return { pickupTravelledM: t?.pickup_leg_m ?? 0, tripTravelledM: t?.trip_m ?? 0, finished: !!t?.finished_at };
  }
}
