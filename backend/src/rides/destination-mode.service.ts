import { ConflictException, BadRequestException, Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { DESTINATION_MODE_DAILY_USES, keys } from '../dispatch/dispatch.types';
import { SettingsService } from '../settings/settings.service';
import { insideServiceArea } from '../settings/settings.types';

export interface PreferredRoute { label: string; lat: number; lng: number }
export interface DestinationModeState { active: PreferredRoute | null; usesToday: number; usesLeft: number; limit: number }

/** A mode left on by mistake is forgotten after this long, so it does not follow the driver into the next day. */
const ACTIVE_HOLD_SECONDS = 8 * 3600;

/**
 * Destination Mode, the driver's "Preferred Route": the driver names a place and is offered only rides whose drop-off is there (dispatch does the matching, see
 * DispatchService.destinationModeAllows). Turning it on uses one of the day's DESTINATION_MODE_DAILY_USES (Lagos time); turning it off early gives nothing back.
 */
@Injectable()
export class DestinationModeService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly settings: SettingsService,
  ) {}

  private async usesToday(driverId: string): Promise<number> {
    const { rows } = await this.pool.query(`SELECT uses FROM driver_destination_uses WHERE driver_id = $1 AND day = (now() AT TIME ZONE 'Africa/Lagos')::date`, [driverId]);
    return rows[0]?.uses ?? 0;
  }

  async state(driverId: string): Promise<DestinationModeState> {
    const raw = await this.redis.get(keys.destinationMode(driverId));
    let active: PreferredRoute | null = null;
    try { active = raw ? (JSON.parse(raw) as PreferredRoute) : null; } catch { active = null; }
    const usesToday = await this.usesToday(driverId);
    return { active, usesToday, usesLeft: Math.max(0, DESTINATION_MODE_DAILY_USES - usesToday), limit: DESTINATION_MODE_DAILY_USES };
  }

  /** Turns it on for a place. The same place while it is already on costs nothing; anything else uses one, and the third try of the day is refused. */
  async start(driverId: string, place: PreferredRoute): Promise<DestinationModeState> {
    if (!insideServiceArea(await this.settings.effective('service_area'), place.lat, place.lng)) {
      throw new BadRequestException({ code: 'outside_service_area', message: 'that place is outside the area 9jaRide serves' });
    }
    const current = (await this.state(driverId)).active;
    if (current && Math.abs(current.lat - place.lat) < 1e-6 && Math.abs(current.lng - place.lng) < 1e-6) return this.state(driverId);
    // one statement counts and checks, so two quick taps cannot both slip under the limit
    const counted = await this.pool.query(
      `INSERT INTO driver_destination_uses (driver_id, day, uses) VALUES ($1, (now() AT TIME ZONE 'Africa/Lagos')::date, 1)
       ON CONFLICT (driver_id, day) DO UPDATE SET uses = driver_destination_uses.uses + 1, updated_at = now() WHERE driver_destination_uses.uses < $2 RETURNING uses`,
      [driverId, DESTINATION_MODE_DAILY_USES],
    );
    if (!counted.rowCount) throw new ConflictException({ code: 'no_uses_left', message: `Preferred Route can be used ${DESTINATION_MODE_DAILY_USES} times a day. It is back tomorrow.` });
    await this.redis.set(keys.destinationMode(driverId), JSON.stringify({ label: place.label.trim(), lat: place.lat, lng: place.lng }), 'EX', ACTIVE_HOLD_SECONDS);
    return this.state(driverId);
  }

  /** Turns it off (the driver did, or went offline). The use it took is not given back. */
  async stop(driverId: string): Promise<void> { await this.redis.del(keys.destinationMode(driverId)); }
}
