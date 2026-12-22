import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { maxSurgeBps } from './surge.service';

/** How far back requests are counted. */
export const WINDOW_MINUTES = 15;
/** Fewer requests than this is too little to say anything: a recommendation from three rides would be noise. */
export const MIN_REQUESTS = 5;
const LOCK_KEY = 727004;
const KEEP_DAYS = 30;

/**
 * Recommendation only. Requests per free driver, in steps: these steps are a first guess for staff to judge against what they see, and they
 * change no price. Never above the fare ceiling.
 */
export function recommend(requests: number, driversFree: number, ceilingBps = maxSurgeBps()): number | null {
  if (requests < MIN_REQUESTS) return null;
  const pressure = requests / Math.max(driversFree, 1);
  const bps = pressure >= 3 ? 13_000 : pressure >= 2 ? 12_000 : pressure >= 1.25 ? 11_000 : 10_000;
  return Math.min(bps, ceilingBps);
}

export interface ZoneDemand { zoneId: string; name: string; requests: number; unmet: number; driversFree: number; recommended: number | null }  // recommended is a multiplier such as 1.2, like a zone's own fare

@Injectable()
export class ZoneDemandService {
  private readonly log = new Logger(ZoneDemandService.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(REDIS) private readonly redis: Redis) {}

  /** Free drivers inside each zone right now, from the live driver positions. */
  private async driversIn(zones: { id: string; lat: number; lng: number; reachM: number }[]): Promise<Map<string, number>> {
    const out = new Map<string, number>(zones.map((z) => [z.id, 0]));
    const geoKeys: string[] = [];
    let cursor = '0';
    do {
      const [next, found] = await this.redis.scan(cursor, 'MATCH', 'drivers:geo:*', 'COUNT', 100);
      cursor = next; geoKeys.push(...found);
    } while (cursor !== '0');
    for (const zone of zones) {
      const seen = new Map<string, [number, number]>();
      for (const key of geoKeys) {
        const raw = (await this.redis.geosearch(key, 'FROMLONLAT', zone.lng, zone.lat, 'BYRADIUS', zone.reachM, 'm', 'ASC', 'WITHCOORD')) as [string, [string, string]][];
        for (const [id, [lng, lat]] of raw) seen.set(id, [Number(lat), Number(lng)]);
      }
      const free: [number, number][] = [];
      for (const [id, at] of seen) {
        const status = await this.redis.hget(`driver:${id}:state`, 'status');
        if (status === 'available' || status === 'finishing') free.push(at);
      }
      if (!free.length) continue;
      const { rows } = await this.pool.query(
        `SELECT count(*)::int AS n FROM unnest($1::float8[], $2::float8[]) p(lat, lng), pricing_zones z
          WHERE z.id = $3 AND ST_Covers(z.boundary, ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326)::geography)`,
        [free.map((f) => f[0]), free.map((f) => f[1]), zone.id]);
      out.set(zone.id, rows[0].n);
    }
    return out;
  }

  /** Now: for every zone, the requests that started inside it in the last 15 minutes and the drivers free inside it. */
  async now(): Promise<ZoneDemand[]> {
    const { rows } = await this.pool.query(
      `SELECT z.id, z.name, ST_Y(z.centre::geometry) AS lat, ST_X(z.centre::geometry) AS lng,
              ceil((SELECT max(ST_Distance(z.centre, (d.geom)::geography)) FROM ST_DumpPoints(z.boundary::geometry) d))::int AS "reachM",
              count(r.id)::int AS requests, count(r.id) FILTER (WHERE r.status = 'NO_DRIVER_FOUND')::int AS unmet
         FROM pricing_zones z
         LEFT JOIN rides r ON r.created_at > now() - make_interval(mins => $1::int) AND r.scheduled_for IS NULL AND ST_Covers(z.boundary, r.pickup)
        GROUP BY z.id ORDER BY z.name`, [WINDOW_MINUTES]);
    const drivers = await this.driversIn(rows);
    return rows.map((z) => {
      const driversFree = drivers.get(z.id) ?? 0;
      return { zoneId: z.id, name: z.name, requests: z.requests, unmet: z.unmet, driversFree, recommended: ((bps) => (bps === null ? null : bps / 10_000))(recommend(z.requests, driversFree)) };
    });
  }

  /** Every five minutes: one row per zone, so staff can see how busy each was across the day and week. One instance at a time. */
  @Cron('*/5 * * * *', { timeZone: 'Africa/Lagos' })
  async scheduled(): Promise<void> { await this.record(); }

  async record(): Promise<number | null> {
    const c = await this.pool.connect();
    try {
      if (!(await c.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_KEY])).rows[0].ok) return null;
      try {
        const demand = await this.now();
        for (const d of demand) {
          await c.query(`INSERT INTO zone_demand_snapshots (zone_id, window_minutes, requests, unmet, drivers_free, recommended_bps) VALUES ($1, $2, $3, $4, $5, $6)`,
            [d.zoneId, WINDOW_MINUTES, d.requests, d.unmet, d.driversFree, d.recommended === null ? null : Math.round(d.recommended * 10_000)]);
        }
        await c.query(`DELETE FROM zone_demand_snapshots WHERE taken_at < now() - make_interval(days => $1::int)`, [KEEP_DAYS]);
        return demand.length;
      } finally {
        await c.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
      }
    } catch (e) {
      this.log.error(`zone demand snapshot failed: ${e}`);
      return null;
    } finally {
      c.release();
    }
  }

  /** The last `hours` of snapshots for one zone, oldest first. */
  async history(zoneId: string, hours = 24) {
    const { rows } = await this.pool.query(
      `SELECT taken_at AS "takenAt", requests, unmet, drivers_free AS "driversFree", recommended_bps::float8 / 10000 AS recommended
         FROM zone_demand_snapshots WHERE zone_id = $1 AND taken_at > now() - make_interval(hours => $2::int) ORDER BY taken_at`, [zoneId, Math.min(Math.max(hours, 1), 168)]);
    return rows;
  }
}
