import { Body, Controller, Get, Headers, HttpCode, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { IsBoolean, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { Public } from '../auth/auth.types';
import { RateLimit } from '../common/rate-limit';
import { SecurityEventsService } from '../security/security-events.service';
import { DestinationModeService } from './destination-mode.service';
import { RidesService } from './rides.service';

/**
 * The owner's own tool for a trip that is stuck (the driver's phone is gone and nobody can end it). It is not part of the staff portal or the apps.
 *
 *  - OFF unless OPS_KEY is set on the server (at least 32 characters). Until then every route answers 404, as if it did not exist.
 *  - Needs that key in the X-Ops-Key header. A wrong key is refused, written to the security log, and slowed down by the rate limit.
 *  - Nothing changes unless the call says `confirm: true`; without it the answer only says what would happen.
 *  - Every change is written to the security log with the reason, as a high-severity event.
 */
const MIN_KEY = 32;

class OpsEndDto {
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
  /** When the trip really ended (ISO time). Left out, the last location reading the server recorded is used. */
  @IsOptional() @IsISO8601() endedAt?: string;
  /** The distance to charge in metres. Left out, the distance the server recorded is used. */
  @IsOptional() @IsInt() @Min(0) @Max(500_000) distanceM?: number;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class OpsCancelDto {
  @IsString() @MinLength(5) @MaxLength(300) reason!: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

@Controller('ops/trips')
export class OpsTripsController {
  constructor(private readonly rides: RidesService, private readonly destinationMode: DestinationModeService, private readonly security: SecurityEventsService) {}

  /** 404 when the tool is off; 401 (and a log entry) when the key is wrong. */
  private async guard(key: string | undefined, req: Request) {
    const configured = process.env.OPS_KEY ?? '';
    if (configured.length < MIN_KEY) throw new NotFoundException();
    if (!key || !timingSafeEqual(digest(key), digest(configured))) {
      await this.security.record({ kind: 'ops_key_refused', severity: 'high', response: 'flag', subjectKind: 'ip', subjectId: req.ip ?? 'unknown', ip: req.ip ?? null, details: { path: req.path } });
      throw new UnauthorizedException('wrong key');
    }
  }

  private async note(kind: string, req: Request, ride: { rideId?: string; rideCode?: string }, details: Record<string, unknown>) {
    await this.security.record({ kind, severity: 'high', response: 'flag', subjectKind: 'ip', subjectId: req.ip ?? 'unknown', ip: req.ip ?? null, details: { ...ride, ...details } });
  }

  @Public() @Get(':ref') @RateLimit({ limit: 20, windowSeconds: 60, per: 'ip' })
  async show(@Param('ref') ref: string, @Headers('x-ops-key') key: string | undefined, @Req() req: Request) {
    await this.guard(key, req);
    const r = await this.rides.opsFind(ref);
    if (!r) throw new NotFoundException('no ride with that code');
    return { rideCode: r.short_code, rideId: r.id, status: r.status, paymentMethod: r.payment_method, paymentStatus: r.payment_status, startedAt: r.started_at, heldKobo: Number(r.held_kobo), recordedTripM: Number(r.trip_m) || 0, lastReadingAt: r.trip_anchor?.atMs ? new Date(Number(r.trip_anchor.atMs)).toISOString() : null, quotedDistanceM: r.quoted_distance_m, fareKobo: r.fare_kobo ? Number(r.fare_kobo) : null };
  }

  @Public() @Post(':ref/end') @HttpCode(200) @RateLimit({ limit: 10, windowSeconds: 60, per: 'ip' })
  async end(@Param('ref') ref: string, @Body() dto: OpsEndDto, @Headers('x-ops-key') key: string | undefined, @Req() req: Request) {
    await this.guard(key, req);
    const result = await this.rides.opsEndTrip(ref, { endedAtMs: dto.endedAt ? Date.parse(dto.endedAt) : undefined, distanceM: dto.distanceM, confirm: dto.confirm === true });
    if (result.done) {
      const driverId = (await this.rides.opsFind(result.rideId))?.driver_id;
      if (driverId) await this.destinationMode.stop(driverId).catch(() => undefined);
      await this.note('ops_trip_ended', req, { rideId: result.rideId, rideCode: result.rideCode }, { reason: dto.reason, endedAt: result.endedAt, distanceM: result.distanceM, fare: (result as any).fare });
    }
    return result;
  }

  @Public() @Post(':ref/cancel') @HttpCode(200) @RateLimit({ limit: 10, windowSeconds: 60, per: 'ip' })
  async cancel(@Param('ref') ref: string, @Body() dto: OpsCancelDto, @Headers('x-ops-key') key: string | undefined, @Req() req: Request) {
    await this.guard(key, req);
    const result: any = await this.rides.opsCancelTrip(ref, { reason: dto.reason, confirm: dto.confirm === true });
    if (result.done) await this.note('ops_trip_cancelled', req, { rideId: result.rideId, rideCode: result.rideCode }, { reason: dto.reason, wasStatus: result.status });
    return result;
  }
}
