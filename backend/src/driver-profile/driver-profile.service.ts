import { withStandardLines } from '../fare/fare-lines';
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type Redis from 'ioredis';
import { Pool } from 'pg';
import { operatingAs } from '../catalog/passenger-types';
import { PG_POOL, REDIS } from '../common/infra.module';
import { FilesService } from '../files/files.service';
import { FleetService } from '../fleet/fleet.service';
import { vehicleLines } from '../fare/vehicle-line';
import { CashIssuesService } from '../cash-issues/cash-issues.service';
import { splitFare } from '../ledger/postings';
import { DayTrip, summariseDay } from './day-earnings';
import { SettingsService } from '../settings/settings.service';
import { VehiclePlansService } from '../vehicle-plans/vehicle-plans.service';
import { VehicleSavingsService } from '../vehicle-savings/vehicle-savings.service';

/** What the driver app shows about the driver: what they gave at sign-up and onboarding, as the platform now holds it. */
@Injectable()
export class DriverProfileService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly files: FilesService,
    private readonly plans: VehiclePlansService,
    private readonly settings: SettingsService,
    private readonly cashIssues: CashIssuesService,
    private readonly fleet: FleetService,
    private readonly savings: VehicleSavingsService,
  ) {}

  async profile(driverId: string) {
    const u = (await this.pool.query(`SELECT id, full_name, phone, status, avatar_file_id, created_at FROM users WHERE id = $1 AND role = 'driver'`, [driverId])).rows[0];
    if (!u) throw new NotFoundException('driver not found');
    // the approved application if there is one, otherwise the latest
    const a = (await this.pool.query(
      `SELECT * FROM driver_applications WHERE driver_id = $1 ORDER BY (status = 'APPROVED') DESC, created_at DESC LIMIT 1`, [driverId],
    )).rows[0];
    const v = (await this.pool.query(
      `SELECT v.id, v.category, v.make, v.colour, v.plate, v.arrangement, v.owner_name, v.owner_phone, t.label AS category_label
         FROM vehicles v LEFT JOIN asset_types t ON t.code = v.category WHERE v.driver_id = $1 AND v.active`, [driverId],
    )).rows[0];
    // the type their requests come from today, which is not the one on the vehicle's record if that has been switched off
    const type = v ? await operatingAs(this.pool, this.redis, v.category) : null;
    const typeLabel = v && type !== v.category ? (await this.pool.query(`SELECT label FROM asset_types WHERE code = $1`, [type])).rows[0]?.label : v?.category_label;
    const r = (await this.pool.query(
      `SELECT round(avg(x.stars)::numeric, 1)::float8 AS avg, count(*)::int AS n FROM ride_ratings x JOIN rides r ON r.id = x.ride_id WHERE x.direction = 'rider_to_driver' AND r.driver_id = $1`, [driverId],
    )).rows[0];
    const plan = await this.plans.forDriver(driverId);
    return {
      id: u.id, name: u.full_name, phone: u.phone, status: u.status, joinedAt: u.created_at, photoFileId: u.avatar_file_id,
      rating: r.avg ?? 5, ratings: r.n, // full marks until riders say otherwise
      personal: a ? {
        email: a.email, contactPreference: a.contact_preference, dateOfBirth: a.date_of_birth, nin: a.nin, lassdri: a.lassdri_number, address: a.address,
        nextOfKin: { name: a.next_of_kin_name, phone: a.next_of_kin_phone, relationship: a.next_of_kin_relationship, address: a.next_of_kin_address },
      } : null,
      // a car still being paid for: where the payment plan stands (null for every other arrangement)
      vehiclePayment: await this.savings.summaryFor(driverId),
      application: a ? { id: a.id, status: a.status, arrangement: a.arrangement } : null,
      vehicle: v ? {
        id: v.id, category: v.category, categoryLabel: typeLabel ?? v.category, make: v.make, colour: v.colour, plate: v.plate,
        arrangement: v.arrangement, owner: v.owner_name ? { name: v.owner_name, phone: v.owner_phone } : null,
      } : null,
      plan: plan ? { id: plan.id, status: plan.status, paidKobo: plan.paidKobo, outstandingKobo: plan.outstandingKobo, overdueKobo: plan.overdueKobo, nextDueOn: plan.nextDueOn, totalKobo: plan.terms.totalKobo } : null,
    };
  }

  async setPhoto(driverId: string, fileId: string): Promise<void> {
    if (!(await this.files.ownedBy(driverId, [fileId]))) throw new BadRequestException('that file is not yours or does not exist');
    await this.pool.query(`UPDATE users SET avatar_file_id = $2 WHERE id = $1`, [driverId, fileId]);
  }

  /** Finished trips, newest first, with what the driver kept from each, and today's totals (Nigeria time). */
  async trips(driverId: string, limit = 30) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.short_code, r.payment_method, r.pickup_address, r.dropoff_address, r.created_at, COALESCE(r.promo_discount_kobo, 0)::bigint AS discount,
              f.total_kobo, f.tax_kobo, f.toll_kobo, f.booking_kobo, f.distance_m, f.duration_s, f.waiting_s, f.stopover_s, COALESCE(tr.pickup_leg_m, 0) AS pickup_m, f.created_at AS finished_at, u.full_name AS rider,
              (COALESCE((SELECT x.amount_kobo FROM vehicle_deductions x WHERE x.ride_id = r.id), 0) + COALESCE((SELECT x.amount_kobo FROM vehicle_payment_contributions x WHERE x.ride_id = r.id), 0))::bigint AS vehicle_kobo,
              (f.created_at AT TIME ZONE 'Africa/Lagos')::date = (now() AT TIME ZONE 'Africa/Lagos')::date AS today
         FROM rides r JOIN ride_fares f ON f.ride_id = r.id JOIN users u ON u.id = r.rider_id LEFT JOIN ride_tracking tr ON tr.ride_id = r.id
        WHERE r.driver_id = $1 AND r.status = 'TRIP_COMPLETED' ORDER BY f.created_at DESC LIMIT $2`,
      [driverId, Math.min(limit, 100)],
    );
    const lines = await vehicleLines(this.pool, rows.map((r) => r.id));
    // the fare as the rider was charged it, line by line, so the driver's log shows every part (distance, time, waiting, stopover, tax...)
    const fareLines = rows.length ? (await this.pool.query(`SELECT ride_id, kind, label, amount_kobo FROM ride_fare_lines WHERE ride_id = ANY($1) ORDER BY ride_id, position`, [rows.map((r) => r.id)])).rows : [];
    // trips whose cash the driver said was not received: shown, but their money is out of the totals until support settles them
    const waiting = await this.cashIssues.statusFor(driverId, rows.map((r) => r.id));
    const items: any[] = [];
    for (const t of rows) {
      const rules = await this.settings.effective('revenue', t.created_at);
      const { commission, booking, driverShare } = splitFare(Number(t.total_kobo), Number(t.tax_kobo), rules.commissionBps, rules.taxBase === 'included', Number(t.toll_kobo), Number(t.booking_kobo));
      items.push({
        waitingS: t.waiting_s, stopoverS: t.stopover_s, pickupDistanceM: Number(t.pickup_m),
        fareLines: withStandardLines(fareLines.filter((l) => l.ride_id === t.id).map((l) => ({ kind: l.kind as string, label: l.label as string, amountKobo: Number(l.amount_kobo) }))).map((l) => ({ label: l.label, amountKobo: l.amountKobo })),
        serviceRatePercent: rules.commissionBps / 100,
        paymentNotReceived: ['OPEN', 'BILL_PENDING'].includes(waiting.get(t.id) ?? ''), cashIssue: waiting.get(t.id) ?? null,
        id: t.id, code: t.short_code, at: t.finished_at, paymentMethod: t.payment_method, pickup: t.pickup_address, dropoff: t.dropoff_address, rider: t.rider.split(' ')[0],
        totalKobo: Number(t.total_kobo), taxKobo: Number(t.tax_kobo), commissionKobo: commission, bookingFeeKobo: booking, earnedKobo: driverShare, vehicleDeductionKobo: Number(t.vehicle_kobo), keptKobo: driverShare - Number(t.vehicle_kobo), serviceChargeKobo: commission, payoutBeforeVehicleKobo: driverShare, vehicle: lines.get(t.id) ?? null, otherDeductions: [], netPayoutKobo: driverShare - Number(t.vehicle_kobo), distanceM: t.distance_m, durationS: t.duration_s, today: t.today,
      });
    }
    const today = items.filter((i) => i.today && !i.paymentNotReceived);
    return {
      items,
      today: {
        trips: today.length, earnedKobo: today.reduce((n, i) => n + i.earnedKobo, 0), vehicleDeductionKobo: today.reduce((n, i) => n + i.vehicleDeductionKobo, 0), keptKobo: today.reduce((n, i) => n + i.keptKobo, 0), distanceM: today.reduce((n, i) => n + i.distanceM, 0), durationS: today.reduce((n, i) => n + i.durationS, 0),
      },
    };
  }

  /** One calendar day (Nigeria time) of the driver's money, worked out here so the apps only show it. Defaults to today; a future day is refused. */
  async dayEarnings(driverId: string, date?: string) {
    const today: string = (await this.pool.query(`SELECT to_char((now() AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS d`)).rows[0].d;
    const day = date ?? today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) throw new BadRequestException('date must be a real day written YYYY-MM-DD');
    if (day > today) throw new BadRequestException('that day has not happened yet');
    const { rows } = await this.pool.query(
      `SELECT r.created_at, r.payment_method, COALESCE(r.promo_discount_kobo, 0)::bigint AS discount,
              f.total_kobo, f.tax_kobo, f.toll_kobo, f.booking_kobo,
              (COALESCE((SELECT x.amount_kobo FROM vehicle_deductions x WHERE x.ride_id = r.id), 0) + COALESCE((SELECT x.amount_kobo FROM vehicle_payment_contributions x WHERE x.ride_id = r.id), 0))::bigint AS vehicle_kobo
         FROM rides r JOIN ride_fares f ON f.ride_id = r.id
        WHERE r.driver_id = $1 AND r.status = 'TRIP_COMPLETED' AND (f.created_at AT TIME ZONE 'Africa/Lagos')::date = $2::date
          AND NOT EXISTS (SELECT 1 FROM ride_cash_issues i WHERE i.ride_id = r.id AND i.status IN ('OPEN', 'BILL_PENDING'))
        ORDER BY f.created_at`,
      [driverId, day],
    );
    const trips: DayTrip[] = [];
    for (const t of rows) {
      const rules = await this.settings.effective('revenue', t.created_at);
      const { commission, booking, driverShare } = splitFare(Number(t.total_kobo), Number(t.tax_kobo), rules.commissionBps, rules.taxBase === 'included', Number(t.toll_kobo), Number(t.booking_kobo));
      trips.push({
        cash: t.payment_method === 'cash', totalKobo: Number(t.total_kobo), taxKobo: Number(t.tax_kobo), tollKobo: Number(t.toll_kobo), bookingKobo: booking,
        commissionKobo: commission, driverShareKobo: driverShare, vehicleKobo: Number(t.vehicle_kobo), discountKobo: Number(t.discount), ratePercent: rules.commissionBps / 100,
      });
    }
    const bonus = Number((await this.pool.query(
      `SELECT COALESCE(sum(amount_kobo), 0)::bigint AS n FROM bonus_awards WHERE user_id = $1 AND status = 'PAID' AND (decided_at AT TIME ZONE 'Africa/Lagos')::date = $2::date`,
      [driverId, day])).rows[0].n);
    return summariseDay(day, trips, bonus);
  }

  // ------------------------------------------------------------------ settlement (the step after approval)

  /**
   * The vehicle payment and earnings agreement. A driver with their own vehicle has nothing to agree to and goes straight on.
   * For someone else's car the driver sees the vehicle, the owner and the share (and may set the share); for a business's
   * vehicle they see what the business decided and can only accept it.
   */
  async settlement(driverId: string) {
    const done = (await this.pool.query(`SELECT settlement_done_at FROM users WHERE id = $1`, [driverId])).rows[0]?.settlement_done_at;
    const me = await this.profile(driverId);
    const t = await this.fleet.driverTerms(driverId);
    const savings = me.application?.arrangement === 'own_payment_plan' ? await this.savings.summaryFor(driverId) : null;
    return {
      done: done != null,
      vehicle: me.vehicle,
      terms: savings ? this.savingsTerms(savings) : await this.vehicleTerms(me.application?.arrangement ?? null, !!me.vehicle, t),
      needsAgreement: !!t?.agreementPending || !!savings?.needsAgreement,
    };
  }

  /** A car the driver is still paying for: the same fields the other agreements use, so the apps can show the amount and the share. */
  private savingsTerms(p: NonNullable<Awaited<ReturnType<VehicleSavingsService['summaryFor']>>>) {
    return {
      kind: 'savings', percent: p.percent, owner: null, targetKobo: p.outstandingKobo, paidKobo: p.savedKobo, accepted: !p.needsAgreement,
      canChange: true, setBy: 'driver', minPercent: 0, maxPercent: 50, status: p.status, remainingKobo: p.remainingKobo, // the driver chooses 0% to 50% and agrees after every change
    };
  }

  /** The share of earnings that goes toward the vehicle, and who controls it. */
  private async vehicleTerms(arrangement: string | null, hasVehicle: boolean, t: Awaited<ReturnType<FleetService['driverTerms']>>) {
    const common = t ? { percent: t.percent, owner: t.owner, targetKobo: t.targetKobo, paidKobo: t.paidKobo, accepted: t.accepted, canChange: t.canChange, setBy: t.setBy } : null;
    if (arrangement === 'business_vehicle') return common ? { kind: 'business', ...common, canChange: false } : { kind: 'business', setBy: 'owner', canChange: false, percent: null, owner: null, waiting: !hasVehicle };
    if (arrangement === 'third_party' && common) return { kind: 'owner', ...common };
    return { kind: 'own', setBy: 'driver', canChange: false, percent: 0, accepted: true };
  }

  /** Finishes the step. Needs an approved profile, and the agreement accepted if there is one to accept. */
  async completeSettlement(driverId: string): Promise<void> {
    const ok = await this.pool.query(`SELECT 1 FROM driver_applications WHERE driver_id = $1 AND status = 'APPROVED'`, [driverId]);
    if (!ok.rowCount) throw new BadRequestException('your profile has not been approved yet');
    const t = await this.fleet.driverTerms(driverId);
    if (t?.agreementPending || (await this.savings.agreementPending(driverId))) throw new ConflictException({ code: 'agreement_needed', message: 'accept the vehicle payment arrangement to continue' });
    await this.pool.query(`UPDATE users SET settlement_done_at = COALESCE(settlement_done_at, now()) WHERE id = $1`, [driverId]);
  }
}
