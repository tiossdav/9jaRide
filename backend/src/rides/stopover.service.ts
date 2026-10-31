import { ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { PushService } from '../push/push.service';

/** The first part of every stopover is free: a rider who is back at once pays nothing for it. */
export const STOPOVER_FREE_S = 90;

/**
 * Stopover: the rider stops along the trip to get something. The driver marks it; the rider sees a notice and can say it is not a stopover; the waiting after the first 90
 * seconds is paid by the minute at the rate on the ride's fee version (Trip Fees, "Stopover waiting"); and the normal per-minute trip charge pauses while the car is stopped,
 * so the rider is not charged for both. When the rider says No, the stopover charge stops from that moment and the minutes after it are ordinary trip time. What was already
 * counted stays. Nobody on staff is told: the driver is.
 */
@Injectable()
export class StopoverService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Optional() private readonly push?: PushService) {}

  /** The price per minute on the fee version this ride was booked under (0: stopovers are not priced, so the button is not offered). */
  private async rate(rideId: string): Promise<number> {
    const { rows } = await this.pool.query(`SELECT pv.stopover_per_minute_kobo AS r FROM rides r JOIN pricing_versions pv ON pv.id = r.pricing_version_id WHERE r.id = $1`, [rideId]);
    return Number(rows[0]?.r ?? 0);
  }

  async start(driverId: string, rideId: string): Promise<void> {
    const ride = (await this.pool.query(`SELECT rider_id, status FROM rides WHERE id = $1 AND driver_id = $2`, [rideId, driverId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    if (ride.status !== 'IN_TRANSIT') throw new ConflictException({ code: 'wrong_state', message: 'A stopover can only be started during the trip.' });
    const rate = await this.rate(rideId);
    if (rate <= 0) throw new ConflictException({ code: 'stopover_not_available', message: 'Stopovers are not available yet.' });
    try {
      await this.pool.query(`INSERT INTO ride_stopovers (ride_id) VALUES ($1)`, [rideId]);
    } catch (e: any) {
      if (e?.code === '23505') return; // a retried tap: it is already running
      throw e;
    }
    void this.push?.toUser(ride.rider_id, {
      type: 'stopover', title: 'Stopover', body: 'Your driver says you are stopping to get something. The first 90 seconds are free. If that is not right, open 9jaRide and tap No.', data: { rideId },
    }, 'rider');
  }

  async end(driverId: string, rideId: string): Promise<void> {
    const ride = (await this.pool.query(`SELECT rider_id FROM rides WHERE id = $1 AND driver_id = $2`, [rideId, driverId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    const res = await this.pool.query(`UPDATE ride_stopovers SET ended_at = now() WHERE ride_id = $1 AND ended_at IS NULL RETURNING id`, [rideId]);
    if (res.rows[0]) void this.push?.toUser(ride.rider_id, { type: 'stopover', title: 'Back on the way', body: 'Your driver has resumed the trip.', data: { rideId } }, 'rider');
  }

  /** The rider says it is not a stopover. The driver is told; nobody else. */
  async dispute(riderId: string, rideId: string): Promise<void> {
    const ride = (await this.pool.query(`SELECT driver_id FROM rides WHERE id = $1 AND rider_id = $2`, [rideId, riderId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    const res = await this.pool.query(`UPDATE ride_stopovers SET rider_said_no_at = now() WHERE ride_id = $1 AND ended_at IS NULL AND rider_said_no_at IS NULL RETURNING id`, [rideId]);
    if (res.rows[0] && ride.driver_id) {
      void this.push?.toUser(ride.driver_id, { type: 'stopover', title: 'Not a stopover', body: 'The rider says this is not a stopover. Waiting is no longer charged.', data: { rideId } }, 'driver');
    }
  }

  /** The stopover running now, for the driver's and the rider's screens. Null when there is none. */
  async open(rideId: string) {
    const s = (await this.pool.query(`SELECT id, started_at, rider_said_no_at FROM ride_stopovers WHERE ride_id = $1 AND ended_at IS NULL`, [rideId])).rows[0];
    if (!s) return null;
    return { id: s.id as string, startedAt: new Date(s.started_at).toISOString(), freeUntil: new Date(new Date(s.started_at).getTime() + STOPOVER_FREE_S * 1000).toISOString(), riderSaidNo: !!s.rider_said_no_at, ratePerMinuteKobo: await this.rate(rideId) };
  }

  /** What the driver's trip screen needs: whether stopovers are on offer for this trip, and the one running. */
  async view(rideId: string) {
    return { available: (await this.rate(rideId)) > 0, open: await this.open(rideId) };
  }

  /**
   * Seconds to take off the trip's time (the whole of each stop, until it ended, the rider said No, or the trip ended) and seconds of waiting to charge (each stop less its free
   * first 90 seconds). A stop still open counts to `endMs`.
   */
  async windows(rideId: string, endMs: number): Promise<{ pauseS: number; billableS: number }> {
    const { rows } = await this.pool.query(`SELECT started_at, ended_at, rider_said_no_at FROM ride_stopovers WHERE ride_id = $1`, [rideId]);
    let pauseS = 0; let billableS = 0;
    for (const s of rows) {
      const from = new Date(s.started_at).getTime();
      const to = Math.min(endMs, s.ended_at ? new Date(s.ended_at).getTime() : endMs, s.rider_said_no_at ? new Date(s.rider_said_no_at).getTime() : Infinity);
      const windowS = Math.max(0, Math.round((to - from) / 1000));
      pauseS += windowS;
      billableS += Math.max(0, windowS - STOPOVER_FREE_S);
    }
    return { pauseS, billableS };
  }

  /** The trip is over: a stop still open ends with it. */
  async closeOpen(rideId: string, endMs: number): Promise<void> {
    await this.pool.query(`UPDATE ride_stopovers SET ended_at = $2 WHERE ride_id = $1 AND ended_at IS NULL`, [rideId, new Date(endMs)]);
  }
}
