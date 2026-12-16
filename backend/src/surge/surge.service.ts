import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';

export const NO_SURGE = 10_000;
/** The most any zone may multiply a fare by (SURGE_MAX_MULTIPLIER, default 1.5; never above 3). */
export const maxSurgeBps = (env: NodeJS.ProcessEnv = process.env): number => {
  const n = Number(env.SURGE_MAX_MULTIPLIER);
  return Number.isFinite(n) && n > 1 ? Math.round(Math.min(n, 3) * 10_000) : 15_000;
};

export interface Place { lat: number; lng: number }
export interface Surge { bps: number; name: string | null }
export interface ZoneInput {
  name: string; lat: number; lng: number; radiusM: number; appliesTo: 'pickup' | 'dropoff' | 'either';
  multiplier: number; days: number[]; startMinute: number; endMinute: number; active?: boolean;
}

const VIEW = `id, name, ST_Y(centre::geometry) AS lat, ST_X(centre::geometry) AS lng, radius_m AS "radiusM", applies_to AS "appliesTo",
  multiplier_bps::float8 / 10000 AS multiplier, days, start_minute AS "startMinute", end_minute AS "endMinute", active`;

@Injectable()
export class SurgeService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The surge for a trip booked at `at`. Zones are never added together: the highest one that applies is used, and never more than the ceiling. */
  async forTrip(pickup: Place | undefined, dropoff: Place | undefined, at = new Date(), db: Pick<Pool, 'query'> = this.pool): Promise<Surge> {
    if (!pickup && !dropoff) return { bps: NO_SURGE, name: null };
    const { rows } = await db.query(
      `WITH now_there AS (SELECT EXTRACT(ISODOW FROM t)::int AS day, (EXTRACT(HOUR FROM t) * 60 + EXTRACT(MINUTE FROM t))::int AS minute
                            FROM (SELECT $5::timestamptz AT TIME ZONE 'Africa/Lagos' AS t) x)
       SELECT z.name, z.multiplier_bps FROM surge_zones z, now_there n
        WHERE z.active AND n.day = ANY(z.days)
          AND CASE WHEN z.start_minute < z.end_minute THEN n.minute >= z.start_minute AND n.minute < z.end_minute
                   ELSE n.minute >= z.start_minute OR n.minute < z.end_minute END
          AND ((z.applies_to IN ('pickup', 'either') AND $1::float8 IS NOT NULL AND ST_DWithin(z.centre, ST_SetSRID(ST_MakePoint($2::float8, $1::float8), 4326)::geography, z.radius_m))
            OR (z.applies_to IN ('dropoff', 'either') AND $3::float8 IS NOT NULL AND ST_DWithin(z.centre, ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography, z.radius_m)))
        ORDER BY z.multiplier_bps DESC LIMIT 1`,
      [pickup?.lat ?? null, pickup?.lng ?? null, dropoff?.lat ?? null, dropoff?.lng ?? null, at],
    );
    if (!rows[0]) return { bps: NO_SURGE, name: null };
    return { bps: Math.min(Number(rows[0].multiplier_bps), maxSurgeBps()), name: rows[0].name };
  }

  async list() {
    const { rows } = await this.pool.query(`SELECT ${VIEW} FROM surge_zones ORDER BY active DESC, name`);
    return { maxMultiplier: maxSurgeBps() / 10_000, zones: rows };
  }

  async create(z: ZoneInput, staffId: string) {
    const { rows } = await this.pool.query(
      `INSERT INTO surge_zones (name, centre, radius_m, applies_to, multiplier_bps, days, start_minute, end_minute, active, created_by)
       VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${VIEW}`,
      [z.name.trim(), z.lng, z.lat, z.radiusM, z.appliesTo, Math.round(z.multiplier * 10_000), z.days, z.startMinute, z.endMinute, z.active ?? true, staffId],
    );
    return rows[0];
  }

  async update(id: string, z: ZoneInput) {
    const { rows } = await this.pool.query(
      `UPDATE surge_zones SET name = $2, centre = ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, radius_m = $5, applies_to = $6, multiplier_bps = $7,
              days = $8, start_minute = $9, end_minute = $10, active = $11, updated_at = now() WHERE id = $1 RETURNING ${VIEW}`,
      [id, z.name.trim(), z.lng, z.lat, z.radiusM, z.appliesTo, Math.round(z.multiplier * 10_000), z.days, z.startMinute, z.endMinute, z.active ?? true],
    );
    if (!rows[0]) throw new NotFoundException('surge area not found');
    return rows[0];
  }

  async remove(id: string): Promise<void> {
    const res = await this.pool.query(`DELETE FROM surge_zones WHERE id = $1`, [id]);
    if (!res.rowCount) throw new NotFoundException('surge area not found');
  }
}
