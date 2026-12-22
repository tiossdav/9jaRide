import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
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
/** One corner of a zone's shape, as [lat, lng]. */
export type Corner = [number, number];
export interface ZoneInput {
  name: string; lat: number; lng: number; boundary: Corner[]; appliesTo: 'pickup' | 'dropoff' | 'either';
  multiplier: number; days: number[]; startMinute: number; endMinute: number; note?: string;
}

const VIEW = `id, name, ST_Y(centre::geometry) AS lat, ST_X(centre::geometry) AS lng, ST_AsGeoJSON(boundary::geometry)::json AS shape, applies_to AS "appliesTo",
  multiplier_bps::float8 / 10000 AS multiplier, days, start_minute AS "startMinute", end_minute AS "endMinute", state, note, legacy,
  proposed_by AS "proposedBy", approved_by AS "approvedBy", approved_at AS "approvedAt", ST_Area(boundary) / 1000000 AS "areaKm2"`;

/** A zone's corners as the map wants them ([lat, lng], without the repeated closing corner). */
const shown = (row: any) => {
  const { shape, ...rest } = row;
  return { ...rest, boundary: (shape.coordinates[0] as [number, number][]).slice(0, -1).map(([lng, lat]) => [lat, lng] as Corner) };
};

/** The shape as well-known text. A zone must have 3 to 200 corners and stay inside Nigeria, so a typo cannot cover the country. */
export function polygonText(corners: Corner[]): string {
  if (corners.length < 3 || corners.length > 200) throw new BadRequestException({ code: 'bad_shape', message: 'A zone needs between 3 and 200 corners.' });
  for (const [lat, lng] of corners) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 4 || lat > 14 || lng < 2.5 || lng > 15) {
      throw new BadRequestException({ code: 'bad_shape', message: 'Every corner must be in Nigeria.' });
    }
  }
  const ring = [...corners, corners[0]].map(([lat, lng]) => `${lng} ${lat}`).join(', ');
  return `POLYGON((${ring}))`;
}

@Injectable()
export class SurgeService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** The surge for a trip booked at `at`. Zones are never added together: the highest live one that applies is used, and never more than the ceiling. */
  async forTrip(pickup: Place | undefined, dropoff: Place | undefined, at = new Date(), db: Pick<Pool, 'query'> = this.pool): Promise<Surge> {
    if (!pickup && !dropoff) return { bps: NO_SURGE, name: null };
    const { rows } = await db.query(
      `WITH now_there AS (SELECT EXTRACT(ISODOW FROM t)::int AS day, (EXTRACT(HOUR FROM t) * 60 + EXTRACT(MINUTE FROM t))::int AS minute
                            FROM (SELECT $5::timestamptz AT TIME ZONE 'Africa/Lagos' AS t) x)
       SELECT z.name, z.multiplier_bps FROM pricing_zones z, now_there n
        WHERE z.state = 'live' AND n.day = ANY(z.days)
          AND CASE WHEN z.start_minute < z.end_minute THEN n.minute >= z.start_minute AND n.minute < z.end_minute
                   ELSE n.minute >= z.start_minute OR n.minute < z.end_minute END
          AND ((z.applies_to IN ('pickup', 'either') AND $1::float8 IS NOT NULL AND ST_Covers(z.boundary, ST_SetSRID(ST_MakePoint($2::float8, $1::float8), 4326)::geography))
            OR (z.applies_to IN ('dropoff', 'either') AND $3::float8 IS NOT NULL AND ST_Covers(z.boundary, ST_SetSRID(ST_MakePoint($4::float8, $3::float8), 4326)::geography)))
        ORDER BY z.multiplier_bps DESC LIMIT 1`,
      [pickup?.lat ?? null, pickup?.lng ?? null, dropoff?.lat ?? null, dropoff?.lng ?? null, at],
    );
    if (!rows[0]) return { bps: NO_SURGE, name: null };
    return { bps: Math.min(Number(rows[0].multiplier_bps), maxSurgeBps()), name: rows[0].name };
  }

  async list() {
    const { rows } = await this.pool.query(
      `SELECT ${VIEW} FROM pricing_zones ORDER BY CASE state WHEN 'live' THEN 0 WHEN 'pending' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, name`);
    return { maxMultiplier: maxSurgeBps() / 10_000, zones: rows.map(shown) };
  }

  private args(z: ZoneInput) {
    return [z.name.trim(), z.lng, z.lat, polygonText(z.boundary), Math.round(z.multiplier * 10_000), z.days, z.startMinute, z.endMinute, z.appliesTo, z.note?.trim() || null];
  }

  /** Staff cannot make a zone with a shape that crosses itself or is far too big; the database refuses an invalid shape, which is reported plainly. */
  private async shape(db: Pick<Pool, 'query'>, z: ZoneInput) {
    const { rows } = await db.query(`SELECT ST_IsValid(g::geometry) AS ok, ST_Area(g) / 1000000 AS km2, ST_Covers(g, ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography) AS has_centre
                                       FROM (SELECT ST_GeogFromText($1) AS g) x`, [polygonText(z.boundary), z.lng, z.lat]);
    if (!rows[0].ok) throw new BadRequestException({ code: 'bad_shape', message: 'The shape crosses itself. Move the corners so the lines do not cross.' });
    if (rows[0].km2 < 0.05 || rows[0].km2 > 300) throw new BadRequestException({ code: 'bad_shape', message: 'A zone must cover between 0.05 and 300 square kilometres.' });
    if (!rows[0].has_centre) throw new BadRequestException({ code: 'bad_shape', message: 'The zone point must be inside the shape.' });
  }

  async create(z: ZoneInput, staffId: string) {
    await this.shape(this.pool, z);
    const { rows } = await this.pool.query(
      `INSERT INTO pricing_zones (name, centre, boundary, multiplier_bps, days, start_minute, end_minute, applies_to, note, created_by, state)
       VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, ST_GeogFromText($4), $5, $6, $7, $8, $9, $10, $11, 'draft') RETURNING ${VIEW}`,
      [...this.args(z), staffId],
    );
    return shown(rows[0]);
  }

  /** Any change puts the zone back to a draft, so a live zone is always exactly what two people approved. */
  async update(id: string, z: ZoneInput) {
    await this.shape(this.pool, z);
    const { rows } = await this.pool.query(
      `UPDATE pricing_zones SET name = $1, centre = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, boundary = ST_GeogFromText($4), multiplier_bps = $5, days = $6,
              start_minute = $7, end_minute = $8, applies_to = $9, note = $10, state = 'draft', proposed_by = NULL, approved_by = NULL, approved_at = NULL, legacy = false,
              updated_at = now() WHERE id = $11 RETURNING ${VIEW}`,
      [...this.args(z), id],
    );
    if (!rows[0]) throw new NotFoundException('zone not found');
    return shown(rows[0]);
  }

  /** The first person says "this is ready": the zone waits for someone else. */
  async propose(id: string, staffId: string) {
    const { rows } = await this.pool.query(
      `UPDATE pricing_zones SET state = 'pending', proposed_by = $2, approved_by = NULL, approved_at = NULL, updated_at = now()
        WHERE id = $1 AND state IN ('draft', 'off') AND multiplier_bps <= $3 RETURNING ${VIEW}`, [id, staffId, maxSurgeBps()]);
    if (!rows[0]) await this.explain(id, 'ask for approval');
    return shown(rows[0]);
  }

  /** A DIFFERENT person approves it, and only then does it start to count in prices. */
  async approve(id: string, staffId: string) {
    const found = await this.pool.query(`SELECT state, proposed_by FROM pricing_zones WHERE id = $1`, [id]);
    if (!found.rows[0]) throw new NotFoundException('zone not found');
    if (found.rows[0].state !== 'pending') throw new ConflictException({ code: 'not_pending', message: 'This zone is not waiting for approval.' });
    if (found.rows[0].proposed_by === staffId) throw new ForbiddenException({ code: 'same_person', message: 'A different person must approve it: you asked for this one.' });
    const { rows } = await this.pool.query(
      `UPDATE pricing_zones SET state = 'live', approved_by = $2, approved_at = now(), updated_at = now() WHERE id = $1 AND state = 'pending' AND proposed_by <> $2 RETURNING ${VIEW}`, [id, staffId]);
    if (!rows[0]) throw new ConflictException({ code: 'not_pending', message: 'This zone is not waiting for approval.' });
    return shown(rows[0]);
  }

  /** Stopping a zone needs only one person, so it can be done at once if a price looks wrong. */
  async switchOff(id: string) {
    const { rows } = await this.pool.query(
      `UPDATE pricing_zones SET state = 'off', updated_at = now() WHERE id = $1 AND state IN ('live', 'pending') RETURNING ${VIEW}`, [id]);
    if (!rows[0]) await this.explain(id, 'switch off');
    return shown(rows[0]);
  }

  async remove(id: string): Promise<void> {
    const res = await this.pool.query(`DELETE FROM pricing_zones WHERE id = $1 AND state <> 'live'`, [id]);
    if (!res.rowCount) await this.explain(id, 'delete');
  }

  private async explain(id: string, what: string): Promise<never> {
    const { rows } = await this.pool.query(`SELECT state FROM pricing_zones WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('zone not found');
    throw new ConflictException({ code: 'wrong_state', message: `A zone that is ${rows[0].state} cannot ${what}.` });
  }
}
