import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { bufferSeconds, withLock } from './trip-buffer';

export interface TrailPoint { recordedAt: Date; lat: number; lng: number; accuracyM?: number | null; speedKmh?: number | null }
type Stored = { t: string; r: string; lat: number; lng: number; a: number | null; s: number | null };

const PENDING = 'trail:pending';
const listKey = (driverId: string) => `trail:points:${driverId}`;
const CHUNK = 1000;

/** The GPS trail of drivers on a trip: held in Valkey, saved to driver_location_points in batches. */
@Injectable()
export class TrailBufferService {
  private readonly log = new Logger(TrailBufferService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  async add(driverId: string, points: TrailPoint[]): Promise<void> {
    const receivedAt = new Date().toISOString();
    const rows: Stored[] = points.map((p) => ({ t: p.recordedAt.toISOString(), r: receivedAt, lat: p.lat, lng: p.lng, a: p.accuracyM ?? null, s: p.speedKmh ?? null }));
    if (bufferSeconds() === 0) return this.insert(driverId, rows);
    await this.redis.multi().rpush(listKey(driverId), ...rows.map((r) => JSON.stringify(r))).sadd(PENDING, driverId).exec();
  }

  /** The readings still waiting to be saved, for a screen that shows them: looking must not force a save. */
  async pending(driverId: string): Promise<TrailPoint[]> {
    const raw = await this.redis.lrange(listKey(driverId), 0, -1);
    return raw.map((x) => JSON.parse(x) as Stored).map((r) => ({ recordedAt: new Date(r.t), lat: r.lat, lng: r.lng, accuracyM: r.a, speedKmh: r.s }));
  }

  /** Saves what is held for one driver. Points are removed from Valkey only after the database has them, so a failure loses nothing. */
  async flush(driverId: string): Promise<void> {
    await withLock(this.redis, `trail:lock:${driverId}`, async () => {
      for (;;) {
        const raw = await this.redis.lrange(listKey(driverId), 0, CHUNK - 1);
        if (!raw.length) break;
        await this.insert(driverId, raw.map((x) => JSON.parse(x) as Stored));
        await this.redis.ltrim(listKey(driverId), raw.length, -1);
      }
      await this.redis.srem(PENDING, driverId);
      // a reading may have arrived between the last look and the line above: keep it on the list of what is waiting
      if (await this.redis.llen(listKey(driverId))) await this.redis.sadd(PENDING, driverId);
    });
  }

  async flushAll(): Promise<void> {
    for (const driverId of await this.redis.smembers(PENDING)) {
      await this.flush(driverId).catch((e) => this.log.error(`could not save the trail of driver ${driverId}: ${e}`));
    }
  }

  private async insert(driverId: string, rows: Stored[]): Promise<void> {
    await this.pool.query(
      `INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m, speed_kmh, received_at)
       SELECT $1, t.ts, ST_SetSRID(ST_MakePoint(t.lng, t.lat), 4326)::geography, t.acc, t.spd, t.got
         FROM unnest($2::timestamptz[], $3::float8[], $4::float8[], $5::real[], $6::real[], $7::timestamptz[]) AS t(ts, lat, lng, acc, spd, got)
       ON CONFLICT (driver_id, recorded_at) DO NOTHING`,
      [driverId, rows.map((r) => r.t), rows.map((r) => r.lat), rows.map((r) => r.lng), rows.map((r) => r.a), rows.map((r) => r.s), rows.map((r) => r.r)],
    );
  }
}
