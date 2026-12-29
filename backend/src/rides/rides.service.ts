import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { BonusService } from '../bonus/bonus.module';
import { TripSafetyService } from './trip-safety.service';
import { StopoverService } from './stopover.service';
import { SupportService } from '../support/support.service';
import { analyse } from '../sentiment/sentiment';
import { MapsService } from '../maps/maps.service';
import { billableTime } from './trip-timing';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { DispatchService } from '../dispatch/dispatch.service';
import { ChatService } from './chat.service';
import { DestinationService } from './destination.service';
import { TrackingService } from './tracking.service';
import { TrailBufferService } from './trail-buffer.service';
import { TrailStore } from './trail-store';
import { Batcher } from '../common/batcher';
import { Category, keys } from '../dispatch/dispatch.types';
import { PromoService } from '../promo/promo.service';
import { SettingsService } from '../settings/settings.service';
import { splitFare, walletCode } from '../ledger/postings';
import { PushService } from '../push/push.service';
import { minOnlineBalanceKobo } from './location.service';
import { vehicleLines } from '../fare/vehicle-line';
import { insideServiceArea } from '../settings/settings.types';

// Placeholders: the trip distance a driver reports is flagged when it is this much longer than the recorded route.
const TRAIL_MIN_POINTS = Number(process.env.TRAIL_MIN_POINTS ?? 10);
const TRAIL_FLAG_RATIO = Number(process.env.TRAIL_FLAG_RATIO ?? 1.3);
const TRAIL_FLAG_MIN_EXCESS_M = Number(process.env.TRAIL_FLAG_MIN_EXCESS_M ?? 1000);
/** A trip ended more than this far (metres) from its drop-off is flagged for staff to look at. */
const END_FAR_M = Number(process.env.TRIP_END_FAR_M ?? 1500);
import { FareService } from '../fare/fare.service';
import { Measured } from '../fare/fare.calc';
import { LimitedTrip, TripEvidence, limitTrip, tripLimitConfig } from './trip-limits';
import { SettlementService } from '../fare/settlement.service';
import { recordingNoticeForRider } from '../recordings/recordings.policy';
import { LedgerService } from '../ledger/ledger.service';
import { Principal } from '../auth/auth.types';


export interface RideInput {
  quoteId: string;
  category: Category;
  paymentMethod: 'cash' | 'wallet';
  pickup: { lat: number; lng: number };
  dropoff: { lat: number; lng: number };
  pickupAddress?: string;
  dropoffAddress?: string;
  /** A promo code the rider typed. Checked again here, inside the transaction, so a code cannot be over-used. */
  promoCode?: string;
}

const STAFF_ROLES = ['support', 'finance', 'admin'];

@Injectable()
export class RidesService {
  private readonly log = new Logger(RidesService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly dispatch: DispatchService,
    private readonly fares: FareService,
    private readonly settlement: SettlementService,
    private readonly ledger: LedgerService,
    private readonly promo: PromoService,
    private readonly settings: SettingsService,
    private readonly tracking: TrackingService,
    private readonly trail: TrailBufferService,
    private readonly trailStore: TrailStore,
    private readonly chat: ChatService,
    private readonly destination: DestinationService,
    @Optional() private readonly bonus?: BonusService,
    @Optional() private readonly safety?: TripSafetyService,
    @Optional() private readonly maps?: MapsService,
    @Optional() private readonly stopover?: StopoverService,
    @Optional() private readonly support?: SupportService,
    @Optional() private readonly push?: PushService,
  ) {}

  async checkPromo(riderId: string, code: string, category: Category, trip: { distanceM: number; durationS: number }) {
    const estimate = await this.fares.preview(category, trip);
    const { promo, discountKobo } = await this.promo.check(this.pool, riderId, code, category, estimate.expectedKobo);
    return { code: promo.code, description: promo.description, discountKobo, expectedKobo: estimate.expectedKobo, payKobo: estimate.expectedKobo - discountKobo };
  }

  quote(riderId: string, category: Category, trip: { distanceM: number; durationS: number }, places: { pickup?: { lat: number; lng: number }; dropoff?: { lat: number; lng: number } } = {}) {
    return this.fares.estimate(riderId, category, trip, new Date(), places);
  }

  /**
   * Request a ride. The quote is attached, and for a wallet ride the most the fare could be (top of the quoted
   * range) is held, in the SAME transaction as the ride. If the quote is stale or the wallet is short, no ride is created.
   */
  async request(riderId: string, idempotencyKey: string, input: RideInput) {
    // drivers work only inside the operating area, so a booking has to start inside it; where it ends is the rider's business
    const area = await this.settings.effective('service_area');
    if (!insideServiceArea(area, input.pickup.lat, input.pickup.lng)) {
      throw new ConflictException({ code: 'outside_service_area', message: `9jaRide drivers are not working at that pickup yet. We are in ${area.areas.map((a) => a.name).join(', ')} for now.` });
    }
    // a rider whose wallet is below zero (a trip they did not pay for was billed to them) clears it first
    const owed = Number((await this.pool.query(
      `SELECT COALESCE(SUM(e.amount_kobo), 0)::bigint AS balance FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id WHERE a.code = $1`, [walletCode(riderId)],
    )).rows[0]?.balance ?? 0);
    if (owed < 0) {
      throw new ConflictException({ code: 'rider_owes', owedKobo: -owed, message: `You owe ₦${(-owed / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })} from a past trip. Top up your wallet to clear it, then you can book again.` });
    }
    // a trip the driver reported as not paid in cash stops new requests until it is paid (in the app, or settled by support)
    const unpaid = (await this.pool.query(
      `SELECT COALESCE(SUM(f.total_kobo), 0)::bigint AS kobo FROM ride_cash_issues i JOIN ride_fares f ON f.ride_id = i.ride_id WHERE i.rider_id = $1 AND i.status IN ('OPEN', 'BILL_PENDING')`, [riderId],
    )).rows[0]?.kobo ?? 0;
    if (Number(unpaid) > 0) {
      throw new ConflictException({ code: 'rider_owes', owedKobo: Number(unpaid), message: `You have an unpaid trip of ₦${(Number(unpaid) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}. Pay it in the app (Wallet), then you can book again.` });
    }
    return this.dispatch.requestRide(
      {
        riderId,
        idempotencyKey,
        category: input.category,
        paymentMethod: input.paymentMethod,
        pickup: input.pickup,
        dropoff: input.dropoff,
        pickupAddress: input.pickupAddress,
        dropoffAddress: input.dropoffAddress,
      },
      async (client, rideId) => {
        await this.fares.attachQuote(client, rideId, riderId, input.quoteId);
        if (input.paymentMethod === 'wallet') {
          const { rows } = await client.query(`SELECT high_kobo FROM fare_quotes WHERE id = $1`, [input.quoteId]);
          await this.ledger.holdForRide(client, riderId, rideId, Number(rows[0].high_kobo));
        }
        if (input.promoCode?.trim()) {
          const q = await client.query(`SELECT expected_kobo FROM fare_quotes WHERE id = $1`, [input.quoteId]);
          await this.promo.reserve(client, rideId, riderId, input.promoCode, input.category, Number(q.rows[0].expected_kobo));
        }
      },
    );
  }

  /** A ride, visible only to its own rider and driver (and staff). Anyone else gets a 404, not a 403, so ids cannot be probed. */
  async get(me: Principal, rideId: string) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.status, r.payment_status, r.category, r.payment_method, r.rider_id, r.driver_id,
              ST_Y(r.pickup::geometry) AS pickup_lat, ST_X(r.pickup::geometry) AS pickup_lng,
              ST_Y(r.dropoff::geometry) AS dropoff_lat, ST_X(r.dropoff::geometry) AS dropoff_lng,
              r.created_at, r.scheduled_for, r.schedule_id, r.cancel_reason, r.pickup_address, r.dropoff_address, d.full_name AS driver_name, v.make, v.colour, v.plate,
              d.phone AS driver_phone,
              COALESCE((SELECT round(avg(x.stars)::numeric, 1) FROM ride_ratings x JOIN rides xr ON xr.id = x.ride_id WHERE x.direction = 'rider_to_driver' AND xr.driver_id = r.driver_id), 5.0) AS driver_rating, -- full marks until riders say otherwise
              (SELECT h.created_at FROM ride_status_history h WHERE h.ride_id = r.id ORDER BY h.id DESC LIMIT 1) AS status_changed_at,
              q.low_kobo, q.high_kobo, q.expected_kobo, f.total_kobo, r.promo_discount_kobo, pc.code AS promo_code, f.distance_m AS fare_distance_m, f.duration_s AS fare_duration_s, rr.stars AS my_stars
         FROM rides r
         LEFT JOIN users d ON d.id = r.driver_id
         LEFT JOIN vehicles v ON v.driver_id = r.driver_id AND v.active
         LEFT JOIN fare_quotes q ON q.id = r.fare_quote_id
         LEFT JOIN ride_fares f ON f.ride_id = r.id
         LEFT JOIN promo_codes pc ON pc.id = r.promo_code_id
         LEFT JOIN ride_ratings rr ON rr.ride_id = r.id AND rr.direction = 'rider_to_driver'
        WHERE r.id = $1 AND (r.rider_id = $2 OR r.driver_id = $2 OR $3::boolean)`,
      [rideId, me.id, STAFF_ROLES.includes(me.role)],
    );
    const r = rows[0];
    if (!r) throw new NotFoundException('ride not found');
    const destinationChanges = await this.destination.list(r.id);
    const extra = await this.destination.deltas(r.id);
    const tracking = await this.tracking.progress(r.id);
    return {
      id: r.id,
      shortCode: r.short_code,
      status: r.status,
      paymentStatus: r.payment_status,
      // told to the rider from the moment the driver can start recording; null when trip audio recording is not switched on
      audioRecordingNotice: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(r.status) ? recordingNoticeForRider() : null,
      category: r.category,
      paymentMethod: r.payment_method,
      pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
      dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng },
      createdAt: r.created_at,
      pickupAddress: r.pickup_address,
      dropoffAddress: r.dropoff_address,
      // the quoted range, moved by any change of drop-off during the trip
      estimate: r.low_kobo == null ? null : { lowKobo: Number(r.low_kobo) + extra.low, highKobo: Number(r.high_kobo) + extra.high, expectedKobo: r.expected_kobo == null ? null : Number(r.expected_kobo) + extra.expected },
      fareKobo: r.total_kobo == null ? null : Number(r.total_kobo),
      // Drop-off changes made during the trip (newest first); the destination above is always the current one
      destinationChanges,
      destinationVersion: await this.destination.version(r.id),
      canEditDestination: r.rider_id === me.id && ['DRIVER_ARRIVED', 'IN_TRANSIT'].includes(r.status),
      // What the rider actually pays: the fare less any promo code. Same as fareKobo when there is none.
      discountKobo: r.promo_discount_kobo == null ? 0 : Number(r.promo_discount_kobo),
      promoCode: r.promo_code ?? null,
      payableKobo: r.total_kobo == null ? null : Number(r.total_kobo) - (r.promo_discount_kobo == null ? 0 : Number(r.promo_discount_kobo)),
      distanceM: r.fare_distance_m ?? null,
      durationS: r.fare_duration_s ?? null,
      myRating: r.my_stars ?? null,
      // distance the driver really drove (from GPS), apart for the way to the pickup and the trip; final once the trip is done
      tracking,
      // What the trip comes to so far, by the same fare rules as the final price: it grows with the distance driven and the minutes since the trip started
      runningFareKobo: await this.runningFare(r.id, r.status, tracking.tripTravelledM),
      unreadMessages: await this.chat.unread(me.id, r.id),
      scheduledFor: r.scheduled_for,
      scheduleId: r.schedule_id,
      cancelReason: r.cancel_reason,
      statusChangedAt: r.status_changed_at,
      // The driver's number is shared with the rider only while the trip is live, so they can find each other.
      driver: r.driver_id
        ? {
            name: r.driver_name,
            rating: Number(r.driver_rating ?? 5),
            phone: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(r.status) && r.rider_id === me.id ? r.driver_phone : null,
            vehicle: { make: r.make, colour: r.colour, plate: r.plate },
          }
        : null,
    };
  }

  /** Where the rider's driver is right now, from the live position the driver app sends. Null when there is none to show. */
  async driverPosition(me: Principal, rideId: string) {
    const { rows } = await this.pool.query(
      `SELECT driver_id, status FROM rides WHERE id = $1 AND rider_id = $2`,
      [rideId, me.id],
    );
    const ride = rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    if (!ride.driver_id || !['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(ride.status)) return null;
    const state = await this.redis.hgetall(keys.driverState(ride.driver_id));
    const progress = await this.tracking.progress(rideId);
    // The driver's phone has stopped reporting during the trip: say so, and ask the rider's phone to report its own position (every 45 s) until the driver's returns
    const quiet = ride.status === 'IN_TRANSIT' && (!state.at || Date.now() - Number(state.at) > 60_000);
    const safetyCheck = (await this.safety?.openCheck(rideId)) ?? null;
    const stopover = (await this.stopover?.open(rideId)) ?? null;
    if (!state.lat || !state.lng) return quiet || safetyCheck || stopover ? { ...(quiet ? { silent: true, shareYourLocation: true } : {}), ...progress, safetyCheck, stopover, runningFareKobo: await this.runningFare(rideId, ride.status, progress.tripTravelledM) } : null;
    return { lat: Number(state.lat), lng: Number(state.lng), at: Number(state.at), ...progress, ...(quiet ? { shareYourLocation: true } : {}), safetyCheck, stopover, runningFareKobo: await this.runningFare(rideId, ride.status, progress.tripTravelledM) };
  }

  /** The rider's rides, newest first. `scope=active` is the ones still in progress; `history` is everything else. */
  async listForRider(riderId: string, scope: 'active' | 'history', limit = 50) {
    const active = "('SCHEDULED','REQUESTED','SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_TRANSIT')";
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.status, r.payment_method, r.category, r.created_at, r.scheduled_for, r.schedule_id,
              r.pickup_address, r.dropoff_address, f.total_kobo, q.low_kobo, q.high_kobo,
              ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng
         FROM rides r
         LEFT JOIN ride_fares f ON f.ride_id = r.id
         LEFT JOIN fare_quotes q ON q.id = r.fare_quote_id
        WHERE r.rider_id = $1 AND (r.status IN ${active}) = $2
        ORDER BY COALESCE(r.scheduled_for, r.created_at) ${scope === 'active' ? 'ASC' : 'DESC'}
        LIMIT $3`,
      [riderId, scope === 'active', limit],
    );
    return rows.map((r) => ({
      id: r.id as string,
      shortCode: r.short_code as string,
      status: r.status as string,
      paymentMethod: r.payment_method as string,
      category: r.category as string,
      createdAt: r.created_at as Date,
      scheduledFor: r.scheduled_for as Date | null,
      scheduleId: r.schedule_id as string | null,
      pickupAddress: r.pickup_address as string | null,
      dropoffAddress: r.dropoff_address as string | null,
      dropoff: r.dlat == null ? null : { lat: Number(r.dlat), lng: Number(r.dlng) },
      fareKobo: r.total_kobo == null ? null : Number(r.total_kobo),
      estimate: r.low_kobo == null ? null : { lowKobo: Number(r.low_kobo), highKobo: Number(r.high_kobo) },
    }));
  }

  /** The ride the rider is in right now, so the app can pick it back up after being closed. SCHEDULED rides do not count. */
  async activeForRider(riderId: string) {
    const { rows } = await this.pool.query(
      `SELECT id FROM rides WHERE rider_id = $1 AND status IN ('REQUESTED','SEARCHING_DRIVER','DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_TRANSIT')
        ORDER BY created_at DESC LIMIT 1`,
      [riderId],
    );
    return rows[0] ? { rideId: rows[0].id as string } : { rideId: null };
  }

  /** One rating per completed ride: the rider rates the driver. Drivers do not rate riders. */
  async rate(me: { id: string }, rideId: string, stars: number, tags: string[], comment?: string): Promise<{ saved: boolean }> {
    const ride = await this.pool.query(`SELECT status, rider_id, driver_id FROM rides WHERE id = $1 AND rider_id = $2`, [rideId, me.id]);
    if (!ride.rows[0]) throw new NotFoundException('ride not found');
    if (ride.rows[0].status !== 'TRIP_COMPLETED') throw new ConflictException({ code: 'wrong_state', message: 'only a finished trip can be rated' });
    const text = comment?.trim() ? comment.trim().slice(0, 500) : null;
    const res = await this.pool.query(
      `INSERT INTO ride_ratings (ride_id, rater_id, ratee_id, direction, stars, tags, comment) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (ride_id, direction) DO NOTHING`,
      [rideId, me.id, ride.rows[0].driver_id, 'rider_to_driver', stars, tags, text],
    );
    const saved = (res.rowCount ?? 0) > 0;
    // An unhappy rating (one or two stars, or unhappy words) goes straight to the support team as a ticket, so it is answered, not just counted
    if (saved && (stars <= 2 || analyse(text, { stars }).label === 'negative')) {
      await this.support?.raise(me.id, 'rider', `rating:${rideId}`, {
        topic: 'trip', rideId, stars, source: 'rating',
        message: `Rated ${stars} star${stars === 1 ? '' : 's'}${tags.length ? ` (${tags.join(', ')})` : ''}${text ? `: ${text}` : '. No comment.'}`,
      }).catch((e) => this.log.error(`could not raise a ticket for the rating of ${rideId}: ${e}`));
    }
    return { saved };
  }

  /**
   * A driver flags the rider they carried (insult, harassment, confrontation) for the support team. It goes in as an urgent safety report and is kept, so repeats can be
   * seen; the rider is not told. Once per trip.
   */
  async flagRider(driverId: string, rideId: string, reason: 'insult' | 'harassment' | 'confrontation' | 'other', note?: string): Promise<{ flagged: boolean }> {
    const ride = (await this.pool.query(`SELECT rider_id FROM rides WHERE id = $1 AND driver_id = $2`, [rideId, driverId])).rows[0];
    if (!ride) throw new NotFoundException('ride not found');
    const text = note?.trim() ? note.trim().slice(0, 500) : null;
    const res = await this.pool.query(`INSERT INTO rider_flags (ride_id, rider_id, driver_id, reason, note) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ride_id, driver_id) DO NOTHING RETURNING id`, [rideId, ride.rider_id, driverId, reason, text]);
    if (!res.rows[0]) return { flagged: false }; // already flagged on this trip
    const times = Number((await this.pool.query(`SELECT count(*)::int AS n FROM rider_flags WHERE rider_id = $1`, [ride.rider_id])).rows[0].n);
    const word = { insult: 'insult', harassment: 'harassment', confrontation: 'confrontation', other: 'a problem' }[reason];
    await this.support?.raise(driverId, 'driver', `flag:${rideId}`, {
      topic: 'safety', rideId, urgent: true, source: 'rider_flag',
      message: `A driver flagged the rider for ${word}.${text ? ` The driver says: ${text}` : ''} This rider has now been flagged by drivers ${times} time${times === 1 ? '' : 's'}.`,
    }).catch((e) => this.log.error(`could not raise a ticket for the flag on ${rideId}: ${e}`));
    return { flagged: true };
  }

  async receipt(me: Principal, rideId: string) {
    const ride = await this.get(me, rideId); // same visibility rule
    const fare = await this.fares.getReceipt(rideId);
    if (!fare) throw new NotFoundException('no receipt yet: the trip has not been completed');
    return { ...fare, promoCode: ride.promoCode, discountKobo: ride.discountKobo, payableKobo: fare.totalKobo - ride.discountKobo, destinationChanges: ride.destinationChanges };
  }

  // ------------------------------------------------------------------ driver side

  accept(driverId: string, rideId: string) {
    return this.dispatch.acceptOffer(rideId, driverId);
  }

  decline(driverId: string, rideId: string) {
    return this.dispatch.declineOffer(rideId, driverId);
  }

  /** DRIVER_ASSIGNED -> DRIVER_ARRIVED, or DRIVER_ARRIVED -> IN_TRANSIT. Only the assigned driver can do it. */
  async advanceTrip(driverId: string, rideId: string, from: 'DRIVER_ASSIGNED' | 'DRIVER_ARRIVED', to: 'DRIVER_ARRIVED' | 'IN_TRANSIT') {
    await this.ledger.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE rides SET status = $4, updated_at = now() WHERE id = $1 AND driver_id = $2 AND status = $3`,
        [rideId, driverId, from, to],
      );
      if (!res.rowCount) {
        const { rows } = await client.query(`SELECT status FROM rides WHERE id = $1 AND driver_id = $2`, [rideId, driverId]);
        if (!rows[0]) throw new NotFoundException('ride not found');
        if (rows[0].status === to) return; // a retry of the same tap
        throw new ConflictException({ code: 'wrong_state', message: `ride is ${rows[0].status}, expected ${from}` });
      }
      await client.query(
        `INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id) VALUES ($1, $2, $3, $4)`,
        [rideId, from, to, driverId],
      );
    });
    if (to === 'IN_TRANSIT') await this.rememberTripEnd(driverId, rideId);
  }

  /**
   * Finish the trip and settle the money. The distance, time and waiting come from the driver's phone, so before the trip is priced they are held against what
   * the server itself saw (when the trip started, how long it can have lasted, the GPS trail the phone sent): see trip-limits.ts. They are only ever lowered,
   * only to a figure an honest trip cannot exceed, and anything lowered is flagged for staff with both numbers.
   */
  async complete(driverId: string, rideId: string, claimed: Measured, extra: { endedAtMs?: number; attempts?: number[] } = {}) {
    const { rows } = await this.pool.query(`SELECT 1 FROM rides WHERE id = $1 AND driver_id = $2`, [rideId, driverId]);
    if (!rows[0]) throw new NotFoundException('ride not found');
    // the price is worked out from what the database holds, so whatever is still waiting in Valkey is saved first
    await this.trail.flush(driverId).catch((e) => this.log.error(`could not save the trail for ${rideId}: ${e}`));
    await this.tracking.sync(rideId).catch((e) => this.log.error(`could not save the tracking for ${rideId}: ${e}`));
    const held = await this.holdAgainstEvidence(rideId, driverId, claimed, extra);
    const anyReadings = !!(await this.pool.query(`SELECT 1 FROM ride_tracking WHERE ride_id = $1 AND trip_anchor IS NOT NULL`, [rideId])).rowCount;
    // the stopover waiting is added after the guard: it is not part of what the rider was quoted, and a held fare must not take the driver's waiting money with it
    const limited = { ...held, measured: { ...(await this.guardFare(rideId, held.measured, anyReadings)), stopoverS: held.stopoverS } };
    const fare = await this.settlement.settleCompletedTrip(rideId, limited.measured);
    await this.tracking.finish(rideId).catch((e) => this.log.error(`could not close tracking for ${rideId}: ${e}`));
    const earnings = await this.driverEarnings(rideId, fare.totalKobo, fare.taxKobo);
    // Free the driver for matching again; their next ping puts them back on the map.
    await this.releaseDriver(driverId, rideId);
    // The money is settled; a failure here must never undo or hide that, so it is logged, not thrown.
    await this.checkTripDistance(rideId, driverId, claimed.distanceM, limited.materiallyLowered).catch((e) => this.log.error(`distance check failed for ${rideId}: ${e}`));
    // Maintenance distance and first-trip referral rewards: after the money is settled, and never able to hold the trip up
    void this.bonus?.onTripCompleted(rideId);
    // How the trip was paid, read back from the database after settling: "PAID" is only ever written by the ledger posting that moved the money,
    // so the app can show a wallet trip as Paid on the server's word, never on the rider's choice of Wallet.
    const paid = (await this.pool.query(`SELECT payment_method, payment_status FROM rides WHERE id = $1`, [rideId])).rows[0];
    const wallet = await this.warnIfWalletLow(driverId);
    return { ...fare, ...earnings, paymentMethod: paid.payment_method as string, paymentStatus: paid.payment_status as string, ...wallet };
  }

  /**
   * The ₦1,000 wallet minimum is checked every time a driver goes online and before every trip offer (matching skips a driver below it). So that it never
   * comes as a surprise, a driver whose wallet is below it after a trip is told to top up: in the push notification, and in the trip result the app shows.
   */
  private async warnIfWalletLow(driverId: string): Promise<{ walletKobo: number; walletBelowMinimum: boolean; minimumWalletKobo: number }> {
    const minimumWalletKobo = minOnlineBalanceKobo();
    const row = (await this.pool.query(`SELECT COALESCE(b.balance_kobo, 0)::bigint AS balance FROM ledger_accounts a LEFT JOIN ledger_balances b ON b.account_id = a.id WHERE a.code = $1`, [`wallet:${driverId}`])).rows[0];
    const walletKobo = Number(row?.balance ?? 0);
    const walletBelowMinimum = minimumWalletKobo > 0 && walletKobo < minimumWalletKobo;
    if (walletBelowMinimum) {
      const owes = walletKobo < 0;
      void this.push?.toUser(driverId, {
        type: 'wallet_low', title: 'Top up your wallet',
        body: owes ? 'Your wallet is in debt, so no new trips are sent. Any money you pay in clears the debt first; keep at least ₦1,000 in it to get trips.' : 'Your wallet is below ₦1,000, so no new trips are sent. Top up to keep getting trips.',
      }, 'driver').catch(() => undefined);
    }
    return { walletKobo, walletBelowMinimum, minimumWalletKobo };
  }

  /** The ride waiting behind the driver's current one, for the driver's screen: where to pick up and take the rider. Null when there is none. */
  private async nextTripOf(driverId: string) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.pickup_address, r.dropoff_address, u.full_name AS rider_name,
              ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng
         FROM rides r JOIN users u ON u.id = r.rider_id
        WHERE r.driver_id = $1 AND r.follows_ride_id IS NOT NULL AND r.status = 'DRIVER_ASSIGNED' LIMIT 1`, [driverId]);
    const n = rows[0];
    return n ? { rideId: n.id as string, code: n.short_code as string, pickup: { lat: n.plat as number, lng: n.plng as number, address: n.pickup_address as string }, dropoffAddress: n.dropoff_address as string, riderName: String(n.rider_name).split(' ')[0] } : null;
  }

  /** Where the trip in transit ends, so each GPS ping can tell when the driver is 1 km from it (see DispatchService.recordPing). */
  async rememberTripEnd(driverId: string, rideId: string): Promise<void> {
    try {
      const { rows } = await this.pool.query(`SELECT ST_Y(dropoff::geometry) AS lat, ST_X(dropoff::geometry) AS lng FROM rides WHERE id = $1`, [rideId]);
      if (rows[0]) await this.redis.set(keys.driverRideEnd(driverId), `${rows[0].lat},${rows[0].lng}`, 'EX', 4 * 3600);
    } catch (e) {
      this.log.error(`could not note where trip ${rideId} ends: ${e}`);
    }
  }

  /**
   * A ride the driver was on has ended (finished or cancelled). If a next trip was waiting behind it, that one becomes their current ride; otherwise they are free
   * for matching again (their next ping puts them back on the map). If the ride that ended was the waiting one, only the waiting place is cleared.
   */
  private async releaseDriver(driverId: string, endedRideId: string): Promise<void> {
    const next = await this.redis.get(keys.driverNextRide(driverId));
    // A repeat of a call that already ran (the app retried "complete" after a dropped answer) must not touch the driver's NEXT trip: if their current ride is
    // some other ride, and the one that ended is not the waiting one, there is nothing left to release.
    const current = await this.redis.get(keys.driverRide(driverId));
    if (current && current !== endedRideId && next !== endedRideId) return;
    if (next && next === endedRideId) { await this.redis.del(keys.driverNextRide(driverId)); return; }
    if (next) {
      const { rows } = await this.pool.query(`UPDATE rides SET follows_ride_id = NULL, updated_at = now() WHERE id = $1 AND driver_id = $2 AND status = 'DRIVER_ASSIGNED' RETURNING id`, [next, driverId]);
      if (rows[0]) {
        await this.redis.multi().set(keys.driverRide(driverId), next, 'EX', 4 * 3600).del(keys.driverNextRide(driverId), keys.driverRideEnd(driverId)).hset(keys.driverState(driverId), 'status', 'on_trip').exec();
        return;
      }
    }
    await this.redis.del(keys.driverState(driverId), keys.driverRide(driverId), keys.driverNextRide(driverId), keys.driverRideEnd(driverId));
  }

  /** What a trip in progress costs so far, or null when it is not in progress (or was never priced). The final price is worked out the same way, so it never falls below this. */
  private async runningFare(rideId: string, status: string, distanceM: number): Promise<number | null> {
    if (status !== 'IN_TRANSIT') return null;
    try {
      const { rows } = await this.pool.query(`SELECT extract(epoch FROM now() - created_at)::float8 AS s FROM ride_status_history WHERE ride_id = $1 AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1`, [rideId]);
      if (!rows[0]) return null;
      const stop = this.stopover ? await this.stopover.windows(rideId, Date.now()) : { pauseS: 0, billableS: 0 };
      return await this.fares.running(this.pool, rideId, { distanceM, durationS: Math.max(0, Math.round(rows[0].s) - stop.pauseS), stopoverS: stop.billableS });
    } catch (e) {
      this.log.error(`running fare of ${rideId} could not be worked out: ${e}`);
      return null;
    }
  }

  /** The numbers the trip is priced on: the driver's claim, lowered where the server's own records say it cannot be true. Never stops a trip from completing. */
  private async holdAgainstEvidence(rideId: string, driverId: string, claimed: Measured, extra: { endedAtMs?: number; attempts?: number[] } = {}): Promise<LimitedTrip & { stopoverS: number }> {
    const cfg = tripLimitConfig();
    if (!cfg.enabled) return { ...limitTrip(claimed, { elapsedS: null, trail: null }, cfg), stopoverS: 0 };
    try {
      const evidence = await this.tripEvidence(rideId, driverId, cfg.trailMinPoints);
      // The trip's time is worked out by the server from its own records (see trip-timing.ts), not the phone's count of it: from the start to the moment the
      // drive ended, less long stops. Without a recorded start the phone's count stands.
      const timing = await this.tripTiming(rideId, extra);
      // A stop where the rider got something is not trip time: its waiting is charged on its own line, after the first 90 seconds
      const stop = timing && this.stopover ? await this.stopover.windows(rideId, timing.endMs) : { pauseS: 0, billableS: 0 };
      if (timing) await this.stopover?.closeOpen(rideId, timing.endMs);
      const durationS = timing ? Math.max(0, timing.billableS - stop.pauseS) : claimed.durationS;
      // Holes in the record (a phone off, no GPS) are bridged by road, and then the phone's own count is not the one priced: it has the same holes
      const arrivedMs = timing ? (await this.pool.query(`SELECT destination_arrived_at FROM ride_tracking WHERE ride_id = $1`, [rideId])).rows[0]?.destination_arrived_at : null;
      const bridge = timing ? await this.bridgeGaps(rideId, timing.endMs, arrivedMs ? new Date(arrivedMs).getTime() : null) : null;
      const counted: Measured = { ...claimed, distanceM: bridge ? Math.max(claimed.distanceM, bridge.distanceM) : claimed.distanceM, durationS, waitingS: Math.min(claimed.waitingS, durationS) };
      if (bridge) {
        const quoted = Number((await this.pool.query(`SELECT q.distance_m FROM rides r JOIN fare_quotes q ON q.id = r.fare_quote_id WHERE r.id = $1`, [rideId])).rows[0]?.distance_m ?? 0);
        // only written on the trip, unless the bridged part is a large share of what the rider was quoted
        await this.safety?.raise(rideId, 'gap_bridged', { gaps: bridge.gaps, addedM: bridge.addedM, bridgedDistanceM: bridge.distanceM, quotedDistanceM: quoted }, quoted > 0 && bridge.addedM > quoted * 0.5 ? 'page' : 'log');
      }
      const limited = limitTrip(counted, timing ? { ...evidence, elapsedS: (timing.endMs - timing.startMs) / 1000, trail: bridge ? null : evidence.trail } : evidence, cfg);
      if (limited.reasons.length) this.log.warn(`ride ${rideId}: the driver's numbers were lowered: ${limited.reasons.join('; ')}`);
      return { ...limited, stopoverS: stop.billableS };
    } catch (e) {
      // evidence that cannot be read must not strand a trip: the claim stands, and the after-the-fact check below still flags it for staff
      this.log.error(`could not check the trip numbers of ${rideId}: ${e}`);
      return { ...limitTrip(claimed, { elapsedS: null, trail: null }, { ...cfg, enabled: false }), stopoverS: 0 };
    }
  }

  /** When the drive ended and how long to bill, by the server's own records. Null when the start was never recorded. */
  private async tripTiming(rideId: string, extra: { endedAtMs?: number; attempts?: number[] }) {
    const row = (await this.pool.query(
      `SELECT (SELECT created_at FROM ride_status_history WHERE ride_id = $1 AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1) AS started_at,
              t.destination_arrived_at FROM (SELECT 1) x LEFT JOIN ride_tracking t ON t.ride_id = $1`, [rideId])).rows[0];
    if (!row?.started_at) return null;
    const nowMs = Date.now();
    const startMs = new Date(row.started_at).getTime();
    const t = billableTime({ nowMs, startMs, endedAtMs: extra.endedAtMs, arrivedMs: row.destination_arrived_at ? new Date(row.destination_arrived_at).getTime() : null });
    // These are only written on the trip (the timestamps settle them); staff see them in the trip's history, and nobody is alerted
    const failed = (extra.attempts ?? []).map((a) => new Date(a).toISOString());
    const lateMs = nowMs - t.endMs;
    if (t.source === 'arrival' && lateMs > 5 * 60_000) await this.safety?.raise(rideId, 'destination_wait', { arrivedAt: new Date(t.endMs).toISOString(), savedAt: new Date(nowMs).toISOString(), failedAttempts: failed });
    else if (t.source === 'driver_tap' && lateMs > 120_000) await this.safety?.raise(rideId, 'end_saved_late', { endedAt: new Date(t.endMs).toISOString(), savedAt: new Date(nowMs).toISOString(), failedAttempts: failed });
    return { ...t, startMs };
  }

  /**
   * The distance of a trip when the record has holes: the car moved while the phone sent nothing (switched off, no GPS), or the phone went quiet before the end. Each hole is
   * closed with the road distance between the last reading before it and the first after it (or the destination, at the end), or with the rider's phone's own trail when it
   * reported meanwhile. Time is never affected: it comes from the clock. Null when there are no holes, so the phone's own count stands.
   */
  private async bridgeGaps(rideId: string, endMs: number, arrivedMs: number | null): Promise<{ distanceM: number; gaps: number; addedM: number } | null> {
    const t = (await this.pool.query(
      `SELECT t.trip_m, t.trip_gaps, t.trip_anchor, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng
         FROM ride_tracking t JOIN rides r ON r.id = t.ride_id WHERE t.ride_id = $1`, [rideId])).rows[0];
    if (!t || !t.trip_anchor) return null; // nothing was ever reported for the trip itself: the phone's count stands
    type Pt = { lat: number; lng: number; atMs: number };
    type Gap = { from: Pt; to: Pt; straightM?: number; end?: boolean };
    const gaps: Gap[] = Array.isArray(t.trip_gaps) ? [...t.trip_gaps] : [];
    const a = t.trip_anchor as Pt & { stillMs?: number };
    const lastMs = Math.max(a.atMs, a.stillMs ?? 0);
    if (arrivedMs == null && endMs - lastMs > 120_000) gaps.push({ from: { lat: a.lat, lng: a.lng, atMs: lastMs }, to: { lat: t.dlat, lng: t.dlng, atMs: endMs }, end: true });
    if (!gaps.length) return null;
    let distance = Number(t.trip_m);
    for (const g of gaps) {
      const bridged = await this.gapDistance(rideId, g);
      distance += bridged - (g.end ? 0 : g.straightM ?? 0); // a recorded gap was counted as a straight line: replace that with the bridged road distance
    }
    const addedM = Math.max(0, Math.round(distance - Number(t.trip_m)));
    return { distanceM: Math.round(distance), gaps: gaps.length, addedM };
  }

  /** One hole: the rider's trail across it, else the road between its two ends, else the straight line stretched by 30 %. */
  private async gapDistance(rideId: string, g: { from: { lat: number; lng: number; atMs: number }; to: { lat: number; lng: number; atMs: number }; straightM?: number }): Promise<number> {
    const hav = (p: { lat: number; lng: number }, q: { lat: number; lng: number }) => {
      const rad = (d: number) => (d * Math.PI) / 180;
      const h = Math.sin(rad(q.lat - p.lat) / 2) ** 2 + Math.cos(rad(p.lat)) * Math.cos(rad(q.lat)) * Math.sin(rad(q.lng - p.lng) / 2) ** 2;
      return 2 * 6_371_008.8 * Math.asin(Math.sqrt(h));
    };
    const riders = (await this.pool.query(
      `SELECT ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng FROM rider_location_points
        WHERE ride_id = $1 AND recorded_at BETWEEN $2 AND $3 ORDER BY recorded_at`, [rideId, new Date(g.from.atMs - 30_000), new Date(g.to.atMs + 30_000)])).rows as { lat: number; lng: number }[];
    if (riders.length) {
      const line = [g.from, ...riders, g.to];
      return Math.round(line.slice(1).reduce((n, p, i) => n + hav(line[i], p), 0));
    }
    try {
      if (this.maps) return Math.round((await this.maps.route(g.from, g.to)).distanceM);
    } catch (e) { this.log.warn(`could not route a gap of ${rideId}: ${e}`); }
    return Math.round(hav(g.from, g.to) * 1.3);
  }

  /**
   * The last guard on a fare. A trip nobody reported at all (neither phone, the whole way) is priced at the QUOTED distance and time; so is one whose computed fare is far
   * above what the rider was quoted (more than FARE_HOLD_MULTIPLIER times the top of the quote, default 1.5; 0 turns the second off). Either is put in front of staff,
   * who can approve the difference by an adjustment if it was real. The rider is never charged an outrageous fare automatically.
   */
  private async guardFare(rideId: string, measured: Measured, anyReadings: boolean): Promise<Measured> {
    const q = (await this.pool.query(`SELECT q.distance_m, q.duration_s, q.high_kobo FROM rides r JOIN fare_quotes q ON q.id = r.fare_quote_id WHERE r.id = $1`, [rideId])).rows[0];
    if (!q) return measured;
    const atQuote: Measured = { distanceM: Number(q.distance_m), durationS: Number(q.duration_s), waitingS: 0 };
    const neverReported = !anyReadings && (await this.pool.query(`SELECT 1 FROM trip_reviews WHERE ride_id = $1 AND kind = 'both_silent'`, [rideId])).rowCount;
    if (neverReported) { await this.safety?.raise(rideId, 'fare_held', { reason: 'neither phone reported the trip', quotedDistanceM: atQuote.distanceM, quotedDurationS: atQuote.durationS }); return atQuote; }
    const mult = process.env.FARE_HOLD_MULTIPLIER === undefined || process.env.FARE_HOLD_MULTIPLIER === '' ? 1.5 : Number(process.env.FARE_HOLD_MULTIPLIER);
    if (!(mult > 0)) return measured;
    const deltas = await this.destination.deltas(rideId);
    if (deltas.high !== 0) return measured; // the drop-off was changed: the quote's own distance no longer describes the trip
    const total = await this.fares.running(this.pool, rideId, measured);
    const limit = Math.round(Number(q.high_kobo) * mult);
    if (total != null && total > limit) {
      await this.safety?.raise(rideId, 'fare_held', { computedKobo: total, limitKobo: limit, quotedHighKobo: Number(q.high_kobo), claimedDistanceM: measured.distanceM, claimedDurationS: measured.durationS });
      return atQuote;
    }
    return measured;
  }

  /** What the server knows about this trip apart from what the driver says: when it started, and the readings the phone sent while it lasted. */
  private async tripEvidence(rideId: string, driverId: string, minPoints: number): Promise<TripEvidence> {
    const started = (await this.pool.query(
      `SELECT created_at AS t0, extract(epoch FROM now() - created_at)::float8 AS elapsed_s FROM ride_status_history WHERE ride_id = $1 AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1`, [rideId])).rows[0];
    if (!started) return { elapsedS: null, trail: null }; // the server never recorded the trip starting
    const { rows } = await this.trailStore.query(
      `SELECT $3::float8 AS elapsed_s,
              count(p.driver_id)::int AS n,
              ST_Length(ST_MakeLine(p.location::geometry ORDER BY p.recorded_at)::geography)::float8 AS len,
              extract(epoch FROM min(p.recorded_at) - $2::timestamptz)::float8 AS first_after_start_s,
              extract(epoch FROM now() - max(p.received_at))::float8 AS last_age_s
         FROM driver_location_points p
        WHERE p.driver_id = $1 AND p.recorded_at >= $2::timestamptz - interval '30 seconds' AND p.recorded_at <= now() + interval '60 seconds'
          AND (p.accuracy_m IS NULL OR p.accuracy_m <= 50)`,
      [driverId, started.t0, started.elapsed_s],
    ).catch((e) => {
      // the trail database being down must not take the server's own timing with it: the trip is priced with no trail to compare
      this.log.error(`could not read the trail of ride ${rideId}: ${e}`);
      return { rows: [{ elapsed_s: started.elapsed_s, n: 0, len: null, first_after_start_s: null, last_age_s: null }] };
    });
    const r = rows[0];
    const trail = r.n >= Math.max(2, minPoints) && r.len != null
      ? { points: r.n as number, lengthM: r.len as number, coversStart: r.first_after_start_s <= 180, fresh: r.last_age_s <= 180 }
      : null;
    return { elapsedS: r.elapsed_s as number, trail };
  }

  /** What the driver keeps from a fare and what the platform takes, by the rules in force when the ride was booked. */
  private async driverEarnings(rideId: string, totalKobo: number, taxKobo: number) {
    const { rows } = await this.pool.query(`SELECT r.created_at, COALESCE(r.promo_discount_kobo, 0)::bigint AS discount, COALESCE(f.toll_kobo, 0)::bigint AS toll, COALESCE(f.booking_kobo, 0)::bigint AS booking FROM rides r LEFT JOIN ride_fares f ON f.ride_id = r.id WHERE r.id = $1`, [rideId]);
    const rules = await this.settings.effective('revenue', rows[0].created_at);
    const { commission, booking, driverShare } = splitFare(totalKobo, taxKobo, rules.commissionBps, rules.taxBase === 'included', Number(rows[0].toll), Number(rows[0].booking));
    // what came off for the vehicle (an owner's share, or the driver's own vehicle payment savings), so the app can show what is left
    const owed = (await this.pool.query(
      `SELECT COALESCE((SELECT amount_kobo FROM vehicle_deductions WHERE ride_id = $1), 0) + COALESCE((SELECT amount_kobo FROM vehicle_payment_contributions WHERE ride_id = $1), 0) AS amount_kobo`, [rideId],
    )).rows[0];
    const vehicleKobo = owed ? Number(owed.amount_kobo) : 0;
    // The full breakdown, in the order the money is divided: fare, less tax, less the service charge = what the driver earned (before any vehicle line);
    // then the vehicle line (a share of THAT, never of the fare); then what the driver keeps. Everything comes from the same records the ledger used.
    const vehicle = (await vehicleLines(this.pool, [rideId])).get(rideId) ?? null;
    return {
      serviceRatePercent: rules.commissionBps / 100, commissionKobo: commission, bookingFeeKobo: booking, driverEarnKobo: driverShare, discountKobo: Number(rows[0].discount), vehicleDeductionKobo: vehicleKobo, driverKeepsKobo: driverShare - vehicleKobo,
      serviceChargeKobo: commission, payoutBeforeVehicleKobo: driverShare, vehicle, otherDeductions: [] as { label: string; amountKobo: number }[], netPayoutKobo: driverShare - vehicleKobo,
    };
  }

  // ------------------------------------------------------------------ what the driver app shows

  /** Every held request asks through these, so a thousand of them cost a handful of queries a second, not a thousand. */
  private readonly statusOf = new Batcher<string>(async (ids) => {
    const { rows } = await this.pool.query(`SELECT id, status FROM rides WHERE id = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((r) => [r.id as string, r.status as string]));
  });

  /** Holds until a ride's status is no longer [was], or the time is up. True when it changed. Checks once a second, cheaply. */
  async waitForStatusChange(rideId: string, was: string, seconds: number, destWas?: string): Promise<boolean> {
    const until = Date.now() + Math.min(seconds, 25) * 1000;
    while (Date.now() < until) {
      const [status, dest] = await Promise.all([this.statusOf.get(rideId.toLowerCase()), destWas === undefined ? undefined : this.destination.versionShared(rideId)]);
      if (status !== was || (destWas !== undefined && dest !== destWas)) return true;
      await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(0, until - Date.now()))));
    }
    return false;
  }

  /** The driver's offer, as soon as there is one, or null once [seconds] have passed. Looks at the cache twice a second. */
  async waitForDriverOffer(driverId: string, seconds: number) {
    const until = Date.now() + Math.min(seconds, 25) * 1000;
    for (;;) {
      const offer = await this.driverOffer(driverId);
      if (offer || Date.now() >= until) return offer;
      await new Promise((r) => setTimeout(r, Math.min(500, Math.max(0, until - Date.now()))));
    }
  }

  /** The offer waiting for this driver, if any: where to, how far, what it pays, and how long is left. */
  async driverOffer(driverId: string) {
    const rideId = await this.redis.get(keys.driverOffer(driverId));
    if (!rideId) return null;
    const ttl = await this.redis.ttl(keys.driverOffer(driverId));
    const state = await this.redis.hgetall(keys.driverState(driverId));
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.status, r.category, r.payment_method, r.pickup_address, r.dropoff_address, u.full_name AS rider_name,
              ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng,
              q.expected_kobo, q.low_kobo, q.high_kobo, a.label AS category_label
         FROM rides r JOIN users u ON u.id = r.rider_id LEFT JOIN fare_quotes q ON q.id = r.fare_quote_id LEFT JOIN asset_types a ON a.code = r.category
        WHERE r.id = $1 AND r.status = 'SEARCHING_DRIVER'`, [rideId],
    );
    const r = rows[0];
    if (!r) return null;
    const from = state.lat && state.lng ? { lat: Number(state.lat), lng: Number(state.lng) } : null;
    const km = from ? haversineKm(from, { lat: r.plat, lng: r.plng }) : null;
    return {
      rideId: r.id, code: r.short_code, secondsLeft: Math.max(0, ttl), category: r.category_label ?? r.category, paymentMethod: r.payment_method,
      pickup: { lat: r.plat, lng: r.plng, address: r.pickup_address }, dropoff: { lat: r.dlat, lng: r.dlng, address: r.dropoff_address },
      pickupKm: km == null ? null : Math.round(km * 10) / 10, estimate: r.expected_kobo == null ? null : { expectedKobo: Number(r.expected_kobo), lowKobo: Number(r.low_kobo), highKobo: Number(r.high_kobo) },
      rider: { name: String(r.rider_name).split(' ')[0] },
    };
  }

  /** The ride this driver is on right now (so the app can pick up where it left off), or null. */
  async driverActiveRide(driverId: string) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.status, r.category, r.payment_method, r.pickup_address, r.dropoff_address, u.full_name AS rider_name, u.phone AS rider_phone,
              ST_Y(r.pickup::geometry) AS plat, ST_X(r.pickup::geometry) AS plng, ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng,
              q.expected_kobo, a.label AS category_label
         FROM rides r JOIN users u ON u.id = r.rider_id LEFT JOIN fare_quotes q ON q.id = r.fare_quote_id LEFT JOIN asset_types a ON a.code = r.category
        WHERE r.driver_id = $1 AND r.follows_ride_id IS NULL AND r.status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT') ORDER BY r.updated_at DESC LIMIT 1`, [driverId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      rideId: r.id, code: r.short_code, status: r.status, category: r.category_label ?? r.category, paymentMethod: r.payment_method,
      pickup: { lat: r.plat, lng: r.plng, address: r.pickup_address }, dropoff: { lat: r.dlat, lng: r.dlng, address: r.dropoff_address },
      expectedKobo: r.expected_kobo == null ? null : Number(r.expected_kobo) + (await this.destination.deltas(r.id)).expected, rider: { name: String(r.rider_name).split(' ')[0], phone: r.rider_phone },
      destinationVersion: await this.destination.version(r.id),
      destinationChange: (await this.destination.list(r.id))[0] ?? null,
      tracking: await this.tracking.progress(r.id),
      unreadMessages: await this.chat.unread(driverId, r.id),
      nextTrip: await this.nextTripOf(driverId),
      safetyCheck: (await this.safety?.openCheck(r.id)) ?? null,
      stopover: (await this.stopover?.view(r.id)) ?? { available: false, open: null },
    };
  }

  /**
   * The driver gives up a ride they accepted (before the trip starts). The rider is told it was cancelled by the driver;
   * frequent cancelling counts in the Cancellation Policy.
   */
  async cancelByDriver(driverId: string, rideId: string, reason?: string): Promise<{ cancelled: boolean }> {
    const outcome = await this.ledger.withTransaction(async (client) => {
      const { rows } = await client.query(`SELECT status FROM rides WHERE id = $1 AND driver_id = $2 FOR UPDATE`, [rideId, driverId]);
      const ride = rows[0];
      if (!ride) throw new NotFoundException('ride not found');
      if (ride.status === 'CANCELLED_BY_DRIVER') return false; // a retried tap
      if (!['DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(ride.status)) throw new ConflictException({ code: 'wrong_state', message: `a ride that is ${ride.status} cannot be cancelled` });
      await client.query(`UPDATE rides SET status = 'CANCELLED_BY_DRIVER', cancel_reason = $2, updated_at = now(), payment_status = CASE WHEN payment_status = 'HELD' THEN 'UNPAID' ELSE payment_status END WHERE id = $1`, [rideId, reason ?? null]);
      await client.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, reason) VALUES ($1, $2, 'CANCELLED_BY_DRIVER', $3, $4)`, [rideId, ride.status, driverId, reason ?? null]);
      await this.ledger.releaseHold(client, rideId);
      return true;
    });
    if (outcome) await this.releaseDriver(driverId, rideId);
    return { cancelled: outcome };
  }



  /**
   * Phone clocks are not the server clock, so the window is padded by 30 s before the start and 60 s after the end
   * (a driver waiting at the pickup adds almost no distance).
   * Compare the distance the driver reported with the route their phone actually recorded since the trip started.
   * Only a reported distance well ABOVE the route is suspicious (it raises the fare); GPS jitter makes the route a bit
   * long, never short. A flag does not change the fare: it puts the ride in front of staff. (What the server lowers before pricing, see trip-limits.ts,
   * is also flagged here, with the driver's original claim, so staff can see both numbers.)
   */
  private async checkTripDistance(rideId: string, driverId: string, claimedM: number, loweredByServer = false): Promise<void> {
    const trip = (await this.pool.query(
      `SELECT (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1) AS t0,
              ST_Y(r.dropoff::geometry) AS dlat, ST_X(r.dropoff::geometry) AS dlng FROM rides r WHERE r.id = $1`, [rideId])).rows[0];
    const { rows } = await this.trailStore.query(
      `SELECT count(*)::int AS n,
              ST_Length(ST_MakeLine(p.location::geometry ORDER BY p.recorded_at)::geography)::float8 AS len
         FROM driver_location_points p
        WHERE p.driver_id = $1 AND p.recorded_at >= $2::timestamptz - interval '30 seconds' AND p.recorded_at <= now() + interval '60 seconds'
          AND (p.accuracy_m IS NULL OR p.accuracy_m <= 50)`,
      [driverId, trip?.t0 ?? null], // no recorded start: nothing matches
    );
    const points: number = rows[0].n;
    const trailM: number | null = points >= 2 && rows[0].len != null ? Math.round(rows[0].len) : null;
    // how far from the drop-off the driver's last good reading was when the trip was ended (the drop-off as it stands, so a change made on the way counts)
    const last = (await this.trailStore.query(
      `SELECT ST_Distance(p.location, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography)::float8 AS d FROM driver_location_points p
        WHERE p.driver_id = $1 AND p.recorded_at >= now() - interval '5 minutes' AND (p.accuracy_m IS NULL OR p.accuracy_m <= 50)
        ORDER BY p.recorded_at DESC LIMIT 1`, [driverId, trip?.dlat ?? null, trip?.dlng ?? null])).rows[0] as { d: number } | undefined;
    const endedFarM: number | null = last ? Math.round(last.d) : null;
    // flagged when the claim is well above the route the phone recorded, or when the server itself had to lower the numbers (trip-limits.ts)
    // ...or when the trip was ended well short of the drop-off (not blocked: a driver may have a real reason to stop; staff look at it)
    const flagged = loweredByServer || (endedFarM !== null && endedFarM > END_FAR_M) ||
      (points >= TRAIL_MIN_POINTS && trailM !== null && claimedM > trailM * TRAIL_FLAG_RATIO && claimedM - trailM >= TRAIL_FLAG_MIN_EXCESS_M);
    await this.pool.query(
      `INSERT INTO trip_distance_checks (ride_id, claimed_m, trail_m, trail_points, flagged, ended_far_m) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (ride_id) DO NOTHING`,
      [rideId, claimedM, trailM, points, flagged, endedFarM],
    );
    if (endedFarM !== null && endedFarM > END_FAR_M) this.log.warn(`ride ${rideId}: the trip was ended ${endedFarM} m from the drop-off`);
    if (flagged) this.log.warn(`ride ${rideId}: driver reported ${claimedM} m but the recorded route is ${trailM} m`);
  }

  async flaggedTrips(onlyOpen = true) {
    const { rows } = await this.pool.query(
      `SELECT c.ride_id, c.claimed_m, c.trail_m, c.trail_points, c.ended_far_m, c.flagged, c.reviewed_by, c.reviewed_at, c.created_at, f.total_kobo
         FROM trip_distance_checks c JOIN ride_fares f ON f.ride_id = c.ride_id
        WHERE c.flagged AND ($1::boolean = false OR c.reviewed_at IS NULL) ORDER BY c.created_at DESC LIMIT 200`,
      [onlyOpen],
    );
    return rows.map((r) => ({
      rideId: r.ride_id, claimedM: r.claimed_m, trailM: r.trail_m, trailPoints: r.trail_points, endedFarM: r.ended_far_m, fareKobo: Number(r.total_kobo),
      reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, createdAt: r.created_at,
    }));
  }

  async reviewTrip(rideId: string, staffId: string): Promise<boolean> {
    const res = await this.pool.query(
      `UPDATE trip_distance_checks SET reviewed_by = $2, reviewed_at = now() WHERE ride_id = $1 AND flagged AND reviewed_at IS NULL`,
      [rideId, staffId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  // ------------------------------------------------------------------ owner's tool for a stuck trip (see rides/ops-trips.controller.ts)

  /** A ride by its short code (or id), with what the tool needs to see. Null when there is none. */
  async opsFind(ref: string) {
    const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.status, r.driver_id, r.rider_id, r.payment_method, r.payment_status,
              (SELECT created_at FROM ride_status_history WHERE ride_id = r.id AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1) AS started_at,
              q.distance_m AS quoted_distance_m, q.duration_s AS quoted_duration_s, f.total_kobo AS fare_kobo,
              t.trip_m, t.trip_anchor,
              (SELECT COALESCE(SUM(h.amount_kobo), 0)::bigint FROM wallet_holds h WHERE h.ride_id = r.id AND h.status = 'ACTIVE') AS held_kobo
         FROM rides r LEFT JOIN fare_quotes q ON q.id = r.fare_quote_id LEFT JOIN ride_fares f ON f.ride_id = r.id LEFT JOIN ride_tracking t ON t.ride_id = r.id
        WHERE ${isId ? 'r.id = $1::uuid' : 'r.short_code = upper($1)'}`, [ref]);
    return rows[0] ?? null;
  }

  /**
   * Ends a trip that is stuck in transit (the driver's phone is gone), through the same completion the driver's End trip runs: the fare is worked out,
   * the rider is charged or the cash debt posted, the driver is paid and freed. With `confirm` false it only says what it would do.
   * The end time is the last reading the server recorded, unless the owner names one; the distance is what the server recorded, unless the owner names one.
   */
  async opsEndTrip(ref: string, o: { endedAtMs?: number; distanceM?: number; confirm: boolean }) {
    const r = await this.opsFind(ref);
    if (!r) throw new NotFoundException('no ride with that code');
    if (r.status !== 'IN_TRANSIT' || !r.driver_id) throw new ConflictException({ code: 'wrong_state', message: `this ride is ${r.status}; only a trip that is still in transit can be ended` });
    await this.trail.flush(r.driver_id).catch((e) => this.log.error(`could not save the trail for ${r.id}: ${e}`));
    await this.tracking.sync(r.id).catch((e) => this.log.error(`could not save the tracking for ${r.id}: ${e}`));
    const fresh = await this.opsFind(r.id);
    const startMs = fresh.started_at ? new Date(fresh.started_at).getTime() : null;
    const lastReadingMs = Number(fresh.trip_anchor?.atMs) || null;
    const endedAtMs = o.endedAtMs ?? lastReadingMs;
    if (!startMs) throw new ConflictException({ code: 'no_start', message: 'the start of this trip was never recorded, so its time cannot be worked out' });
    if (!endedAtMs) throw new BadRequestException({ code: 'no_end_time', message: 'no location reading was recorded for this trip: say when it ended (endedAt)' });
    if (endedAtMs <= startMs || endedAtMs > Date.now() + 60_000) throw new BadRequestException({ code: 'bad_end_time', message: 'endedAt must be after the trip started and not in the future' });
    const recordedM = Number(fresh.trip_m) || 0;
    const distanceM = o.distanceM ?? (recordedM > 0 ? recordedM : Number(fresh.quoted_distance_m) || 0);
    const durationS = Math.round((endedAtMs - startMs) / 1000);
    const summary = {
      rideCode: fresh.short_code, rideId: fresh.id, paymentMethod: fresh.payment_method, heldKobo: Number(fresh.held_kobo),
      startedAt: new Date(startMs).toISOString(), endedAt: new Date(endedAtMs).toISOString(), endTimeFrom: o.endedAtMs ? 'you' : 'the last location reading',
      distanceM, distanceFrom: o.distanceM != null ? 'you' : recordedM > 0 ? 'the distance the server recorded' : 'the distance the rider was quoted (nothing was recorded)',
      durationS, quotedDistanceM: Number(fresh.quoted_distance_m) || null, quotedDurationS: Number(fresh.quoted_duration_s) || null,
    };
    if (!o.confirm) return { done: false, wouldDo: 'end the trip, charge the fare and pay the driver (nothing has been changed)', ...summary };
    const fare = await this.complete(fresh.driver_id, fresh.id, { distanceM, durationS, waitingS: 0 }, { endedAtMs });
    return { done: true, ...summary, fare: { totalKobo: fare.totalKobo, taxKobo: fare.taxKobo, driverEarnKobo: (fare as any).driverEarnKobo ?? null, paymentMethod: fare.paymentMethod, paymentStatus: fare.paymentStatus } };
  }

  /** Cancels a ride that has a driver on it, for no charge (the trip did not happen): the hold is let go and the driver is freed. Repeating it changes nothing. */
  async opsCancelTrip(ref: string, o: { reason: string; confirm: boolean }) {
    const r = await this.opsFind(ref);
    if (!r) throw new NotFoundException('no ride with that code');
    if (r.status === 'CANCELLED_BY_SYSTEM') return { done: false, alreadyCancelled: true, rideCode: r.short_code };
    if (!['DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT'].includes(r.status)) throw new ConflictException({ code: 'wrong_state', message: `this ride is ${r.status}; only a ride with a driver on it that has not finished can be cancelled here` });
    const summary = { rideCode: r.short_code, rideId: r.id, status: r.status, paymentMethod: r.payment_method, heldKobo: Number(r.held_kobo) };
    if (!o.confirm) return { done: false, wouldDo: 'cancel the ride for no charge, let go of the rider\'s held money and free the driver (nothing has been changed)', ...summary };
    const moved = await this.ledger.withTransaction(async (client) => {
      const upd = await client.query(
        `UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = $2, updated_at = now(), payment_status = CASE WHEN payment_status = 'HELD' THEN 'UNPAID' ELSE payment_status END
          WHERE id = $1 AND status IN ('DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_TRANSIT')`, [r.id, o.reason]);
      if (!upd.rowCount) return false;
      await client.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, reason) VALUES ($1, $2, 'CANCELLED_BY_SYSTEM', $3)`, [r.id, r.status, o.reason]);
      await this.ledger.releaseHold(client, r.id);
      return true;
    });
    if (moved) {
      await this.tracking.finish(r.id).catch((e) => this.log.error(`could not close tracking for ${r.id}: ${e}`));
      if (r.driver_id) await this.releaseDriver(r.driver_id, r.id);
    }
    return { done: moved, ...summary };
  }

  // ------------------------------------------------------------------ cancellation

  /**
   * Rider cancels before the trip starts: a scheduled, searching, assigned or arrived ride. Releases the wallet hold,
   * withdraws any open offer and frees the driver. Repeating the call is harmless. No cancellation fee yet (a policy
   * decision), so a rider can cancel freely until the trip starts.
   */
  async cancelByRider(riderId: string, rideId: string, reason?: string): Promise<{ cancelled: boolean }> {
    const outcome = await this.ledger.withTransaction(async (client) => {
      const { rows } = await client.query(`SELECT status, driver_id FROM rides WHERE id = $1 AND rider_id = $2 FOR UPDATE`, [rideId, riderId]);
      const ride = rows[0];
      if (!ride) throw new NotFoundException('ride not found');
      if (ride.status === 'CANCELLED_BY_RIDER') return null; // a retried tap
      if (!['SCHEDULED', 'REQUESTED', 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'].includes(ride.status)) {
        throw new ConflictException({ code: 'wrong_state', message: `a ride that is ${ride.status} cannot be cancelled` });
      }
      await client.query(
        `UPDATE rides SET status = 'CANCELLED_BY_RIDER', cancel_reason = $2, updated_at = now(),
                payment_status = CASE WHEN payment_status = 'HELD' THEN 'UNPAID' ELSE payment_status END
          WHERE id = $1`,
        [rideId, reason ?? null],
      );
      await client.query(
        `INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, reason) VALUES ($1, $2, 'CANCELLED_BY_RIDER', $3, $4)`,
        [rideId, ride.status, riderId, reason ?? null],
      );
      await this.ledger.releaseHold(client, rideId);
      const offers = await client.query(
        `UPDATE ride_offers SET status = 'EXPIRED', responded_at = now() WHERE ride_id = $1 AND status = 'OFFERED' RETURNING driver_id`,
        [rideId],
      );
      return { driverId: ride.driver_id as string | null, offeredTo: offers.rows.map((o) => o.driver_id as string) };
    });
    if (!outcome) return { cancelled: false };

    // Redis is cleaned up after the commit: a leftover key only costs a driver a few seconds of not seeing offers.
    await this.redis.del(keys.rideOffer(rideId), ...outcome.offeredTo.map((d) => keys.driverOffer(d)));
    if (outcome.driverId) await this.releaseDriver(outcome.driverId, rideId);
    return { cancelled: true };
  }
}

/** Straight-line distance in km between two points. */
function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
