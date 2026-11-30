import { Inject, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { FleetEngineSyncService } from './fleet-engine-sync.service';
import { tripIdFor } from './fleet-engine-trip';
import { FleetEngineKind, misconfiguredAccount, serviceAccountFromEnv, signFleetEngineToken, SignedFleetEngineToken, tokenSeconds } from './fleet-engine-auth';

/** A ride that has finished one way or another: no live tracking to hand out a token for. */
const ENDED = ['TRIP_COMPLETED', 'NO_DRIVER_FOUND', 'CANCELLED_BY_RIDER', 'CANCELLED_BY_DRIVER', 'CANCELLED_BY_SYSTEM'];

/**
 * Hands the phones their Fleet Engine tokens. The driver app asks for a token for the vehicle the driver is on (our vehicle id is the Fleet Engine vehicle id) and
 * the rider app for the trip it booked (our ride id is the Fleet Engine trip id). Each person can only ever be given a token for their OWN vehicle or trip, and the
 * answer carries nothing but the token, when it ends, and the id it is for. The keys that sign never leave the server.
 */
@Injectable()
export class FleetEngineService implements OnModuleInit {
  private readonly log = new Logger(FleetEngineService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly sync: FleetEngineSyncService) {}

  onModuleInit() {
    for (const k of ['driver', 'consumer'] as const) { const bad = misconfiguredAccount(k); if (bad) this.log.error(`Fleet Engine ${k} tokens are REFUSED: ${bad}`); }
    const on = (['driver', 'consumer'] as const).filter((k) => serviceAccountFromEnv(k) && !misconfiguredAccount(k));
    this.log.log(on.length ? `Fleet Engine tokens on for: ${on.join(', ')}` : 'Fleet Engine tokens are off (no service account is set up)');
  }

  private sign(kind: FleetEngineKind, authorization: { vehicleid: string } | { tripid: string }): SignedFleetEngineToken {
    const account = misconfiguredAccount(kind) ? null : serviceAccountFromEnv(kind);
    if (!account) throw new ServiceUnavailableException({ code: 'fleet_engine_unavailable', message: 'live tracking is not available right now' });
    try {
      return signFleetEngineToken(account, authorization, tokenSeconds());
    } catch (e) {
      // a key that does not sign: say so in the log (never the key), and tell the phone only that it is unavailable
      this.log.error(`could not sign a Fleet Engine ${kind} token: ${e instanceof Error ? e.message : 'error'}`);
      throw new ServiceUnavailableException({ code: 'fleet_engine_unavailable', message: 'live tracking is not available right now' });
    }
  }

  /** For the Driver SDK: a token for the driver's active vehicle. */
  async driverToken(driverId: string) {
    const { rows } = await this.pool.query(`SELECT id FROM vehicles WHERE driver_id = $1 AND active AND suspended_at IS NULL`, [driverId]);
    if (!rows[0]) throw new NotFoundException({ code: 'no_vehicle', message: 'there is no active vehicle on this account' });
    const vehicleId = rows[0].id as string;
    await this.sync.ensureVehicle(vehicleId); // the Driver SDK can only report on a vehicle that exists in Fleet Engine
    const t = this.sign('driver', { vehicleid: vehicleId });
    this.log.log(`driver token issued for vehicle ${vehicleId}`); // ids only, never the token
    return { token: t.token, expiresAt: t.expiresAt.toISOString(), expiresInSeconds: t.expiresInSeconds, vehicleId };
  }

  /** For the Consumer SDK: a token for one of the rider's own trips that has not ended. */
  async riderTripToken(riderId: string, rideId: string) {
    const { rows } = await this.pool.query(`SELECT id FROM rides WHERE id = $1 AND rider_id = $2 AND status <> ALL($3::text[])`, [rideId, riderId, ENDED]);
    if (!rows[0]) throw new NotFoundException('ride not found'); // someone else's ride, a finished one and a made-up id all look the same
    // the trip's id in Fleet Engine: the ride id, or "<ride id>-2" when a second driver took the ride over (see fleet-engine-trip.ts)
    const n = (await this.pool.query(`SELECT count(*)::int AS n FROM ride_status_history WHERE ride_id = $1 AND to_status = 'DRIVER_ASSIGNED'`, [rideId])).rows[0].n as number;
    const tripId = tripIdFor(rideId, n);
    const t = this.sign('consumer', { tripid: tripId });
    this.log.log(`rider token issued for trip ${tripId}`);
    return { token: t.token, expiresAt: t.expiresAt.toISOString(), expiresInSeconds: t.expiresInSeconds, tripId };
  }
}
