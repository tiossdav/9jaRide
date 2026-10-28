import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { SettingsService } from '../settings/settings.service';
import { insideServiceArea } from '../settings/settings.types';

export type HeadingKind = 'out' | 'home';
export interface HeadingSpot { label: string; lat: number; lng: number }
export interface HeadingState { out: HeadingSpot | null; home: HeadingSpot | null; active: HeadingKind | null }

/** A switched-on spot is forgotten after this long, so one left on by mistake does not follow the driver into the next day. */
const ACTIVE_HOLD_SECONDS = 8 * 3600;

/**
 * "Heading out" and "Heading home": a driver saves up to two places and switches one on. While it is on, orders are matched to drivers near THAT place
 * instead of near the phone (only the matching index moves; the real position still drives the trip, the map and the safety checks).
 */
@Injectable()
export class HeadingService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly settings: SettingsService,
  ) {}

  private activeKey = (driverId: string) => `driver:${driverId}:heading`;

  async state(driverId: string): Promise<HeadingState> {
    const { rows } = await this.pool.query(`SELECT kind, label, lat, lng FROM driver_heading_spots WHERE driver_id = $1`, [driverId]);
    const spot = (k: HeadingKind): HeadingSpot | null => { const r = rows.find((x) => x.kind === k); return r ? { label: r.label, lat: Number(r.lat), lng: Number(r.lng) } : null; };
    const active = (await this.redis.get(this.activeKey(driverId))) as HeadingKind | null;
    return { out: spot('out'), home: spot('home'), active: active === 'out' || active === 'home' ? active : null };
  }

  /** Saves (or replaces) one of the two places. It must be inside the area 9jaRide serves, or no order could ever be near it. */
  async save(driverId: string, kind: HeadingKind, spot: HeadingSpot): Promise<HeadingState> {
    if (!insideServiceArea(await this.settings.effective('service_area'), spot.lat, spot.lng)) throw new BadRequestException({ code: 'outside_service_area', message: 'that place is outside the area 9jaRide serves' });
    await this.pool.query(
      `INSERT INTO driver_heading_spots (driver_id, kind, label, lat, lng) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (driver_id, kind) DO UPDATE SET label = EXCLUDED.label, lat = EXCLUDED.lat, lng = EXCLUDED.lng, updated_at = now()`,
      [driverId, kind, spot.label.trim(), spot.lat, spot.lng],
    );
    return this.state(driverId);
  }

  async remove(driverId: string, kind: HeadingKind): Promise<HeadingState> {
    await this.pool.query(`DELETE FROM driver_heading_spots WHERE driver_id = $1 AND kind = $2`, [driverId, kind]);
    if ((await this.redis.get(this.activeKey(driverId))) === kind) await this.redis.del(this.activeKey(driverId));
    return this.state(driverId);
  }

  /** Switches one saved place on (the other goes off), or everything off with null. */
  async setActive(driverId: string, kind: HeadingKind | null): Promise<HeadingState> {
    if (kind === null) { await this.redis.del(this.activeKey(driverId)); return this.state(driverId); }
    const s = await this.state(driverId);
    if (!s[kind]) throw new BadRequestException({ code: 'no_spot', message: 'save that place first' });
    await this.redis.set(this.activeKey(driverId), kind, 'EX', ACTIVE_HOLD_SECONDS);
    return { ...s, active: kind };
  }

  /** Where orders should be matched for this driver instead of their phone, or null when no place is on. */
  async matchPoint(driverId: string): Promise<{ lat: number; lng: number } | null> {
    const kind = await this.redis.get(this.activeKey(driverId));
    if (kind !== 'out' && kind !== 'home') return null;
    const { rows } = await this.pool.query(`SELECT lat, lng FROM driver_heading_spots WHERE driver_id = $1 AND kind = $2`, [driverId, kind]);
    return rows[0] ? { lat: Number(rows[0].lat), lng: Number(rows[0].lng) } : null;
  }

  /** Going offline ends it. */
  async clear(driverId: string): Promise<void> { await this.redis.del(this.activeKey(driverId)); }
}
