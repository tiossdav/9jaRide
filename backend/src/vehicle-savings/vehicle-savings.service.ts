import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { MessagesService } from '../messages/messages.service';
import { SettingsService } from '../settings/settings.service';
import { MIN_SAVINGS_BPS, contributionKobo, planFigures } from './savings.calc';

export type PlanStatus = 'awaiting_agreement' | 'active' | 'suspended' | 'completed' | 'cancelled';
const LIVE: PlanStatus[] = ['awaiting_agreement', 'active', 'suspended'];

/** The ledger account holding one driver's vehicle-payment savings. Separate from wallet:<id>, which is what the driver can spend and withdraw. */
export const savingsAccount = (driverId: string) => `vehicle_savings:${driverId}`;

/** What the settlement step needs to know about a deduction taken from one trip. */
export interface SavingsDeduction {
  planId: string;
  account: string;
  amountKobo: number;
  bps: number;
  outstandingKobo: number;
  savedBeforeKobo: number;
}

/** What the driver is told, in plain words, next to the figures. Kept here so every app and the website say the same thing. */
export const SAVINGS_EXPLANATION =
  'This is money set aside from your trip earnings toward the balance you still owe on your vehicle. It is kept separately from your wallet: ' +
  'you cannot spend or withdraw it, and it does not count as available balance. Each trip adds the share you agreed, and it stops by itself ' +
  'when the balance is paid.';

interface PlanRow {
  id: string; driver_id: string; vehicle_id: string; application_id: string | null; outstanding_kobo: string; bps: number; status: PlanStatus;
  agreement_accepted_at: Date | null; approved_by: string; approved_at: Date; completed_at: Date | null; created_at: Date; saved: string;
}

@Injectable()
export class VehicleSavingsService {
  private readonly log = new Logger(VehicleSavingsService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
    @Optional() private readonly messages?: MessagesService,
  ) {}

  // ------------------------------------------------------------------ the rules that bound a plan

  /** The approved bounds. A share outside them is refused wherever it is set. */
  async bounds(client?: Pool | PoolClient) {
    const rules = await this.settings.effective('vehicle_savings', undefined, client);
    return { defaultBps: rules.defaultBps, minBps: MIN_SAVINGS_BPS, maxBps: rules.maxBps };
  }

  private async checkShare(bps: unknown, client?: Pool | PoolClient): Promise<number> {
    const b = await this.bounds(client);
    if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < b.minBps || bps > b.maxBps) {
      throw new BadRequestException(`the share must be a whole number of basis points from ${b.minBps} (${b.minBps / 100}%) to ${b.maxBps} (${b.maxBps / 100}%)`);
    }
    return bps;
  }

  private checkAmount(kobo: unknown): number {
    if (typeof kobo !== 'number' || !Number.isSafeInteger(kobo) || kobo < 100 || kobo > 100_000_000_000) {
      throw new BadRequestException('the amount still owed must be from N1 to N1,000,000,000');
    }
    return kobo;
  }

  // ------------------------------------------------------------------ approval (called inside the application approval transaction)

  /**
   * Creates the plan when an administrator approves a "payment in progress" application. The plan starts as awaiting_agreement:
   * NOTHING is taken from any trip until the driver has accepted it (the database also refuses an active plan without an acceptance).
   */
  async createInTx(client: PoolClient, input: { driverId: string; vehicleId: string; applicationId: string; outstandingKobo: number; bps: number }, staffId: string): Promise<string> {
    const outstanding = this.checkAmount(input.outstandingKobo);
    const bps = await this.checkShare(input.bps, client);
    let id: string;
    try {
      id = (await client.query(
        `INSERT INTO vehicle_payment_plans (driver_id, vehicle_id, application_id, outstanding_kobo, bps, approved_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [input.driverId, input.vehicleId, input.applicationId, outstanding, bps, staffId],
      )).rows[0].id;
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException({ code: 'plan_exists', message: 'this driver already has a vehicle payment plan in progress' });
      throw e;
    }
    await client.query(`INSERT INTO ledger_accounts (code, kind, owner_id) VALUES ($1, 'vehicle_savings', $2) ON CONFLICT (code) DO NOTHING`, [savingsAccount(input.driverId), input.driverId]);
    await this.event(client, id, 'approved', 'staff', staffId, null, { outstandingKobo: outstanding, bps });
    return id;
  }

  /**
   * A vehicle payment plan and any other vehicle arrangement (a business vehicle, a different car) cannot run together: the plan belongs to one
   * car and takes its share only while that is the driver's car. Whoever is about to change the driver's vehicle must first cancel or complete the plan.
   */
  async assertNoLivePlan(client: PoolClient, driverId: string): Promise<void> {
    if ((await client.query(`SELECT 1 FROM vehicle_payment_plans WHERE driver_id = $1 AND status IN ('awaiting_agreement', 'active', 'suspended')`, [driverId])).rowCount) {
      throw new ConflictException({ code: 'payment_plan_in_progress', message: 'this driver has a vehicle payment plan in progress. Cancel or complete it first: it cannot run beside another vehicle arrangement' });
    }
  }

  // ------------------------------------------------------------------ taking the share from a trip

  /**
   * What goes to this driver's vehicle savings out of the trip being settled, if they have an ACTIVE plan. The plan row is locked so
   * two trips finishing together cannot together pass the balance, and the cap uses what is already recorded, so a plan can never be
   * over-filled. Suspended, unaccepted, completed or cancelled plans take nothing.
   */
  async deductionFor(client: PoolClient, driverId: string, driverShareKobo: number): Promise<SavingsDeduction | null> {
    if (driverShareKobo <= 0) return null;
    const p = (await client.query(
      `SELECT id, outstanding_kobo, bps FROM vehicle_payment_plans WHERE driver_id = $1 AND status = 'active' AND agreement_accepted_at IS NOT NULL FOR UPDATE`, [driverId],
    )).rows[0];
    if (!p) return null;
    const saved = Number((await client.query(`SELECT COALESCE(sum(amount_kobo), 0)::bigint AS n FROM vehicle_payment_contributions WHERE plan_id = $1`, [p.id])).rows[0].n);
    const outstanding = Number(p.outstanding_kobo);
    const amount = contributionKobo(driverShareKobo, p.bps, outstanding - saved);
    if (amount <= 0) return null;
    await client.query(`INSERT INTO ledger_accounts (code, kind, owner_id) VALUES ($1, 'vehicle_savings', $2) ON CONFLICT (code) DO NOTHING`, [savingsAccount(driverId), driverId]);
    return { planId: p.id, account: savingsAccount(driverId), amountKobo: amount, bps: p.bps, outstandingKobo: outstanding, savedBeforeKobo: saved };
  }

  /**
   * Writes the contribution after the ledger posted the trip. ride_id is unique, so a retry cannot add a second row; and the caller only
   * gets here when the ledger transaction was NEW (the trip posts under one idempotency key), so the money and the record move together.
   * When the balance reaches zero the plan is completed in the same transaction. Returns the plan id when that happened.
   */
  async recordContribution(client: PoolClient, rideId: string, driverId: string, driverShareKobo: number, d: SavingsDeduction): Promise<{ completedPlanId: string | null }> {
    const tx = (await client.query(`SELECT id FROM ledger_transactions WHERE idempotency_key = $1`, [`trip:${rideId}`])).rows[0];
    if (!tx) throw new Error(`no ledger transaction for ride ${rideId}: refusing to record a contribution that moved no money`);
    const saved = d.savedBeforeKobo + d.amountKobo;
    const remaining = d.outstandingKobo - saved;
    const inserted = await client.query(
      `INSERT INTO vehicle_payment_contributions (plan_id, driver_id, ride_id, ledger_transaction_id, bps, driver_share_kobo, amount_kobo, saved_after_kobo, remaining_after_kobo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (ride_id) DO NOTHING RETURNING id`,
      [d.planId, driverId, rideId, tx.id, d.bps, driverShareKobo, d.amountKobo, saved, remaining],
    );
    if (!inserted.rowCount) return { completedPlanId: null };
    if (remaining === 0) {
      await client.query(`UPDATE vehicle_payment_plans SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = $1 AND status = 'active'`, [d.planId]);
      await this.event(client, d.planId, 'completed', 'system', null, 'the balance was paid in full', { savedKobo: saved });
      return { completedPlanId: d.planId };
    }
    return { completedPlanId: null };
  }

  /** Tells the driver their plan is finished. Called after the trip's transaction committed; never throws. */
  async notifyCompleted(driverId: string, planId: string): Promise<void> {
    try { await this.messages?.vehiclePlanCompleted(driverId, planId); } catch (e) { this.log.warn(`completion notice for plan ${planId} not sent: ${e}`); }
  }

  // ------------------------------------------------------------------ the driver

  /** Is there a plan waiting for this driver to accept it? (Also the case after an administrator changed the terms of a running plan.) */
  async agreementPending(driverId: string): Promise<boolean> {
    return !!(await this.pool.query(`SELECT 1 FROM vehicle_payment_plans WHERE driver_id = $1 AND status = 'awaiting_agreement'`, [driverId])).rowCount;
  }

  /** The driver accepts the terms an administrator approved. Safe to repeat. Deductions begin with the next trip. */
  async accept(driverId: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const p = (await client.query(`SELECT id, status FROM vehicle_payment_plans WHERE driver_id = $1 AND status IN ('awaiting_agreement', 'active', 'suspended') FOR UPDATE`, [driverId])).rows[0];
      if (!p) throw new NotFoundException('you do not have a vehicle payment plan to accept');
      if (p.status === 'awaiting_agreement') {
        await client.query(`UPDATE vehicle_payment_plans SET status = 'active', agreement_accepted_at = now(), updated_at = now() WHERE id = $1`, [p.id]);
        await this.event(client, p.id, 'agreement_accepted', 'driver', driverId, null, {});
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    return this.forDriver(driverId);
  }

  /** The driver's own view: where the plan stands, and every contribution. Figures are worked out here, never taken from the app. */
  async forDriver(driverId: string) {
    const plan = await this.latestPlan(driverId);
    if (!plan) return { plan: null, contributions: [], explanation: SAVINGS_EXPLANATION };
    const { rows } = await this.pool.query(
      `SELECT c.id, c.amount_kobo, c.bps, c.saved_after_kobo, c.remaining_after_kobo, c.created_at, r.short_code
         FROM vehicle_payment_contributions c JOIN rides r ON r.id = c.ride_id WHERE c.plan_id = $1 ORDER BY c.id DESC LIMIT 100`, [plan.id],
    );
    return {
      plan: await this.present(plan),
      contributions: rows.map((r) => ({ id: Number(r.id), at: r.created_at as Date, amountKobo: Number(r.amount_kobo), percent: r.bps / 100, savedAfterKobo: Number(r.saved_after_kobo), remainingAfterKobo: Number(r.remaining_after_kobo), tripCode: r.short_code as string })),
      explanation: SAVINGS_EXPLANATION,
    };
  }

  /** A short summary for the driver's profile and vehicle page. */
  async summaryFor(driverId: string) {
    const plan = await this.latestPlan(driverId);
    return plan ? this.present(plan) : null;
  }

  private async latestPlan(driverId: string): Promise<PlanRow | null> {
    const { rows } = await this.pool.query(
      `SELECT p.*, COALESCE((SELECT sum(c.amount_kobo) FROM vehicle_payment_contributions c WHERE c.plan_id = p.id), 0)::bigint AS saved
         FROM vehicle_payment_plans p WHERE p.driver_id = $1
        ORDER BY (p.status IN ('awaiting_agreement', 'active', 'suspended')) DESC, p.created_at DESC LIMIT 1`, [driverId],
    );
    return rows[0] ?? null;
  }

  private async present(p: PlanRow) {
    const f = planFigures(Number(p.outstanding_kobo), Number(p.saved));
    const v = (await this.pool.query(`SELECT plate, make, colour FROM vehicles WHERE id = $1`, [p.vehicle_id])).rows[0];
    return {
      id: p.id, status: p.status, outstandingKobo: f.outstandingKobo, savedKobo: f.savedKobo, remainingKobo: f.remainingKobo, percentPaid: f.percentPaid,
      bps: p.bps, percent: p.bps / 100, agreementAccepted: p.agreement_accepted_at != null,
      /** The driver has to accept (first time, or after the terms of a running plan were changed) before anything is taken. */
      needsAgreement: p.status === 'awaiting_agreement',
      approvedAt: p.approved_at, completedAt: p.completed_at,
      vehicle: v ? { plate: v.plate as string, make: v.make as string, colour: v.colour as string } : null,
    };
  }

  // ------------------------------------------------------------------ staff

  async list(q: { status?: string; search?: string; page?: number }) {
    const page = Math.max(1, q.page ?? 1);
    const params: unknown[] = [];
    const where: string[] = [];
    if (q.status && q.status !== 'all') { params.push(q.status); where.push(`p.status = $${params.length}`); }
    if (q.search?.trim()) { params.push(`%${q.search.trim()}%`); where.push(`(u.full_name ILIKE $${params.length} OR u.phone ILIKE $${params.length} OR v.plate ILIKE $${params.length})`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await this.pool.query(`SELECT count(*)::int AS n FROM vehicle_payment_plans p JOIN users u ON u.id = p.driver_id JOIN vehicles v ON v.id = p.vehicle_id ${w}`, params)).rows[0].n;
    params.push(25, (page - 1) * 25);
    const { rows } = await this.pool.query(
      `SELECT p.id, p.status, p.outstanding_kobo, p.bps, p.created_at, p.completed_at, u.id AS driver_id, u.full_name, u.phone, v.plate,
              COALESCE((SELECT sum(c.amount_kobo) FROM vehicle_payment_contributions c WHERE c.plan_id = p.id), 0)::bigint AS saved
         FROM vehicle_payment_plans p JOIN users u ON u.id = p.driver_id JOIN vehicles v ON v.id = p.vehicle_id ${w}
        ORDER BY p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params,
    );
    const totals = (await this.pool.query(
      `SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*) FILTER (WHERE status = 'awaiting_agreement')::int AS awaiting,
              count(*) FILTER (WHERE status = 'suspended')::int AS suspended, count(*) FILTER (WHERE status = 'completed')::int AS completed,
              COALESCE((SELECT sum(amount_kobo) FROM vehicle_payment_contributions), 0)::bigint AS saved_all
         FROM vehicle_payment_plans`,
    )).rows[0];
    return {
      total, page, pageSize: 25,
      counts: { active: totals.active, awaiting: totals.awaiting, suspended: totals.suspended, completed: totals.completed, savedKobo: Number(totals.saved_all) },
      items: rows.map((r) => {
        const f = planFigures(Number(r.outstanding_kobo), Number(r.saved));
        return { id: r.id, status: r.status as PlanStatus, driverId: r.driver_id, driverName: r.full_name, phone: r.phone, plate: r.plate, bps: r.bps, percent: r.bps / 100, ...f, createdAt: r.created_at, completedAt: r.completed_at };
      }),
    };
  }

  async detail(id: string) {
    const p = (await this.pool.query(
      `SELECT p.*, COALESCE((SELECT sum(c.amount_kobo) FROM vehicle_payment_contributions c WHERE c.plan_id = p.id), 0)::bigint AS saved,
              u.full_name AS driver_name, u.phone AS driver_phone FROM vehicle_payment_plans p JOIN users u ON u.id = p.driver_id WHERE p.id = $1`, [id],
    )).rows[0];
    if (!p) throw new NotFoundException('payment plan not found');
    const contributions = (await this.pool.query(
      `SELECT c.id, c.amount_kobo, c.bps, c.driver_share_kobo, c.saved_after_kobo, c.remaining_after_kobo, c.created_at, c.ride_id, r.short_code
         FROM vehicle_payment_contributions c JOIN rides r ON r.id = c.ride_id WHERE c.plan_id = $1 ORDER BY c.id DESC LIMIT 200`, [id],
    )).rows;
    const events = (await this.pool.query(
      `SELECT e.id, e.kind, e.actor_kind, e.actor_id, e.reason, e.detail, e.created_at, s.full_name AS staff_name
         FROM vehicle_payment_events e LEFT JOIN staff_users s ON s.id = e.actor_id AND e.actor_kind = 'staff' WHERE e.plan_id = $1 ORDER BY e.id`, [id],
    )).rows;
    // the money itself, straight from the ledger: it must equal what the contributions add up to
    const ledger = (await this.pool.query(
      `SELECT COALESCE(sum(e.amount_kobo), 0)::bigint AS n FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id WHERE a.code = $1`, [savingsAccount(p.driver_id)],
    )).rows[0].n;
    return {
      plan: { ...(await this.present(p)), driverId: p.driver_id, driverName: p.driver_name, phone: p.driver_phone, applicationId: p.application_id },
      heldInLedgerKobo: Number(ledger),
      contributions: contributions.map((c) => ({
        id: Number(c.id), at: c.created_at as Date, rideId: c.ride_id as string, tripCode: c.short_code as string, percent: c.bps / 100, driverShareKobo: Number(c.driver_share_kobo),
        amountKobo: Number(c.amount_kobo), savedAfterKobo: Number(c.saved_after_kobo), remainingAfterKobo: Number(c.remaining_after_kobo),
      })),
      events: events.map((e) => ({ id: Number(e.id), kind: e.kind as string, by: e.actor_kind === 'staff' ? (e.staff_name ?? 'staff') : e.actor_kind === 'driver' ? 'the driver' : 'the system', at: e.created_at as Date, reason: e.reason as string | null, detail: e.detail })),
      bounds: await this.bounds(),
    };
  }

  /**
   * Changes the share or the amount still owed. Recorded with the old and new values and a reason. Taken from FUTURE trips only (past
   * contributions are history). Because it changes what the driver agreed to, a running plan goes back to "awaiting agreement" and takes
   * nothing until the driver accepts the new terms.
   */
  /**
   * The driver sets their own share, any time, from 0% to 50% of net earnings. They must agree to the change each time (agree: true), and
   * the agreement is recorded with it. It applies to the next trip; what was already set aside stays.
   */
  async changeShare(driverId: string, bps: number, agree: boolean) {
    if (agree !== true) throw new BadRequestException({ code: 'agreement_required', message: 'tick the agreement to confirm the new share' });
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const p = (await client.query(`SELECT id, bps, status FROM vehicle_payment_plans WHERE driver_id = $1 AND status IN ('active', 'suspended', 'awaiting_agreement') FOR UPDATE`, [driverId])).rows[0];
      if (!p) throw new NotFoundException('you do not have a vehicle payment plan');
      const checked = await this.checkShare(bps, client);
      if (checked === p.bps) throw new BadRequestException('that is already your share');
      // changing it and agreeing to it is one act, so an awaiting plan becomes active at the new share
      await client.query(`UPDATE vehicle_payment_plans SET bps = $2, status = CASE WHEN status = 'awaiting_agreement' THEN 'active' ELSE status END, agreement_accepted_at = now(), updated_at = now() WHERE id = $1`, [p.id, checked]);
      await this.event(client, p.id, 'share_changed', 'driver', driverId, null, { before: { bps: p.bps }, after: { bps: checked }, agreedAt: new Date().toISOString() });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    return this.forDriver(driverId);
  }

  /**
   * The driver's existing "change my share" call (the same one the apps use for other arrangements): the share changes now, and the driver has
   * to agree to it before anything more is set aside, through the agreement step the apps already show. Returns false when there is no plan.
   */
  async proposeShare(driverId: string, bps: number): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const p = (await client.query(`SELECT id, bps, status FROM vehicle_payment_plans WHERE driver_id = $1 AND status IN ('active', 'suspended', 'awaiting_agreement') FOR UPDATE`, [driverId])).rows[0];
      if (!p) { await client.query('ROLLBACK'); return false; }
      const checked = await this.checkShare(bps, client);
      if (checked !== p.bps) {
        await client.query(`UPDATE vehicle_payment_plans SET bps = $2, status = CASE WHEN status = 'active' THEN 'awaiting_agreement' ELSE status END, agreement_accepted_at = CASE WHEN status = 'active' THEN NULL ELSE agreement_accepted_at END, updated_at = now() WHERE id = $1`, [p.id, checked]);
        await this.event(client, p.id, 'share_changed', 'driver', driverId, null, { before: { bps: p.bps }, after: { bps: checked }, driverMustAcceptAgain: p.status === 'active' });
      }
      await client.query('COMMIT');
      return true;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async changeTerms(id: string, staffId: string, input: { outstandingKobo?: number; reason: string }) {
    if (input.outstandingKobo === undefined) throw new BadRequestException('say what to change: the amount still owed. The share is the driver\'s own choice');
    const out = await this.mutate(id, ['awaiting_agreement', 'active'], async (client, p) => {
      const bps = p.bps;
      const outstanding = input.outstandingKobo === undefined ? Number(p.outstanding_kobo) : this.checkAmount(input.outstandingKobo);
      if (outstanding <= Number(p.saved)) throw new BadRequestException('the amount still owed cannot be less than what is already set aside: complete the plan instead');
      if (bps === p.bps && outstanding === Number(p.outstanding_kobo)) throw new BadRequestException('nothing would change');
      await client.query(`UPDATE vehicle_payment_plans SET bps = $2, outstanding_kobo = $3, status = 'awaiting_agreement', agreement_accepted_at = NULL, updated_at = now() WHERE id = $1`, [id, bps, outstanding]);
      await this.event(client, id, 'terms_changed', 'staff', staffId, input.reason, { before: { bps: p.bps, outstandingKobo: Number(p.outstanding_kobo) }, after: { bps, outstandingKobo: outstanding }, driverMustAcceptAgain: p.status === 'active' });
    }, input.reason);
    return out.view;
  }

  async suspend(id: string, staffId: string, reason: string) {
    return (await this.mutate(id, ['active'], async (client) => {
      await client.query(`UPDATE vehicle_payment_plans SET status = 'suspended', updated_at = now() WHERE id = $1`, [id]);
      await this.event(client, id, 'suspended', 'staff', staffId, reason, {});
    }, reason)).view;
  }

  async resume(id: string, staffId: string, reason: string) {
    return (await this.mutate(id, ['suspended'], async (client) => {
      await client.query(`UPDATE vehicle_payment_plans SET status = 'active', updated_at = now() WHERE id = $1`, [id]);
      await this.event(client, id, 'resumed', 'staff', staffId, reason, {});
    }, reason)).view;
  }

  /** The balance was settled some other way (or an administrator decides it is done). Nothing more is taken; the history stays. */
  async complete(id: string, staffId: string, reason: string) {
    const out = await this.mutate(id, ['active', 'suspended', 'awaiting_agreement'], async (client, p) => {
      await client.query(`UPDATE vehicle_payment_plans SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = $1`, [id]);
      await this.event(client, id, 'completed', 'staff', staffId, reason, { savedKobo: Number(p.saved), manual: true });
    }, reason);
    await this.notifyCompleted(out.driverId, id);
    return out.view;
  }

  /** Rejects or stops a plan for good (for example the figures were wrong). The driver can be given a new plan afterwards. */
  async cancel(id: string, staffId: string, reason: string) {
    return (await this.mutate(id, ['awaiting_agreement', 'active', 'suspended'], async (client) => {
      await client.query(`UPDATE vehicle_payment_plans SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
      await this.event(client, id, 'cancelled', 'staff', staffId, reason, {});
    }, reason)).view;
  }

  // ------------------------------------------------------------------ helpers

  /** One transaction: lock the plan, check it is in a state this change is allowed from, change it, write the event. */
  private async mutate(id: string, from: PlanStatus[], work: (client: PoolClient, plan: PlanRow) => Promise<void>, reason: string): Promise<{ driverId: string; view: Awaited<ReturnType<VehicleSavingsService['detail']>> }> {
    if (typeof reason !== 'string' || reason.trim().length < 3) throw new BadRequestException('give a reason of at least a few words: it is kept in the record');
    const client = await this.pool.connect();
    let driverId = '';
    try {
      await client.query('BEGIN');
      const p = (await client.query(
        `SELECT p.*, COALESCE((SELECT sum(c.amount_kobo) FROM vehicle_payment_contributions c WHERE c.plan_id = p.id), 0)::bigint AS saved FROM vehicle_payment_plans p WHERE p.id = $1 FOR UPDATE OF p`, [id],
      )).rows[0] as PlanRow | undefined;
      if (!p) throw new NotFoundException('payment plan not found');
      if (!from.includes(p.status)) throw new ConflictException({ code: 'wrong_state', message: `this plan is ${p.status.replace('_', ' ')}, so that cannot be done now` });
      driverId = p.driver_id;
      await work(client, p);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    return { driverId, view: await this.detail(id) };
  }

  private event(client: PoolClient, planId: string, kind: string, actorKind: 'staff' | 'driver' | 'system', actorId: string | null, reason: string | null, detail: object) {
    return client.query(`INSERT INTO vehicle_payment_events (plan_id, kind, actor_kind, actor_id, reason, detail) VALUES ($1, $2, $3, $4, $5, $6)`, [planId, kind, actorKind, actorId, reason?.trim() || null, JSON.stringify(detail)]);
  }
}
