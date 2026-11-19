import { Inject, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { FleetEngineKind, serviceAccountFromEnv, signFleetEngineToken, SignedFleetEngineToken, tokenSeconds } from './fleet-engine-auth';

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

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  onModuleInit() {
    const on = (['driver', 'consumer'] as const).filter((k) => serviceAccountFromEnv(k));
    this.log.log(on.length ? `Fleet Engine tokens on for: ${on.join(', ')}` : 'Fleet Engine tokens are off (no service account is set up)');
  }

  private sign(kind: FleetEngineKind, authorization: { vehicleid: string } | { tripid: string }): SignedFleetEngineToken {
    const account = serviceAccountFromEnv(kind);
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
    const { rows } = await this.pool.query(`SELECT id FROM vehicles WHERE driver_id = $1 AND active`, [driverId]);
    if (!rows[0]) throw new NotFoundException({ code: 'no_vehicle', message: 'there is no active vehicle on this account' });
    const vehicleId = rows[0].id as string;
    const t = this.sign('driver', { vehicleid: vehicleId });
    return { token: t.token, expiresAt: t.expiresAt.toISOString(), expiresInSeconds: t.expiresInSeconds, vehicleId };
  }

  /** For the Consumer SDK: a token for one of the rider's own trips that has not ended. */
  async riderTripToken(riderId: string, rideId: string) {
    const { rows } = await this.pool.query(`SELECT id FROM rides WHERE id = $1 AND rider_id = $2 AND status <> ALL($3::text[])`, [rideId, riderId, ENDED]);
    if (!rows[0]) throw new NotFoundException('ride not found'); // someone else's ride, a finished one and a made-up id all look the same
    const t = this.sign('consumer', { tripid: rideId });
    return { token: t.token, expiresAt: t.expiresAt.toISOString(), expiresInSeconds: t.expiresInSeconds, tripId: rideId };
  }
}
