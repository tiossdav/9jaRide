import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { Role } from '../auth/auth.types';
import { ADJUSTMENT_ADMIN_THRESHOLD_KOBO } from '../admin/adjustments.service';
import { PG_POOL } from '../common/infra.module';
import { LedgerService } from '../ledger/ledger.service';
import { Posting, walletCode } from '../ledger/postings';
import { MessagesService } from '../messages/messages.service';
import { SelfApprovalError } from '../payments/payouts.service';
import { SupportService } from '../support/support.service';

export type CashIssueStatus = 'OPEN' | 'BILL_PENDING' | 'RECEIVED' | 'BILLED';
/** A driver can have this many trips waiting on support at once, so "not received" cannot be used to dodge fees in bulk. */
export const MAX_OPEN_PER_DRIVER = 5;
/** How long after a trip ended the driver can still say its cash was not received. */
export const REPORT_WINDOW_DAYS = 7;

const naira = (kobo: number) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

/**
 * The cash for a finished trip was not handed over.
 *
 * When a cash trip ends, the driver is charged the commission, booking fee and tax (and any vehicle share) straight away. If the driver then says the rider did not pay,
 * those entries are reversed, exactly, and the trip is kept out of their earnings. Support then settles it one of two ways:
 *  - the driver was paid after all: the very same entries are posted again (the trip counts as it always would have);
 *  - the rider is billed: the trip is posted as if the rider had paid from their wallet (the rider goes negative if they must, and cannot book until they clear it),
 *    the driver receives their share and the platform its commission. A second person approves that, like any manual money movement.
 */
@Injectable()
export class CashIssuesService {
  private readonly log = new Logger(CashIssuesService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly ledger: LedgerService,
    private readonly support: SupportService,
    private readonly messages: MessagesService,
  ) {}

  // ------------------------------------------------------------------ the trip's original money

  /** What the trip posted when it ended: the exact entries, so reversing and re-posting them is exact. */
  private async originalEntries(client: PoolClient, rideId: string): Promise<{ account: string; amountKobo: number }[]> {
    const { rows } = await client.query(
      `SELECT a.code, e.amount_kobo FROM ledger_transactions t JOIN ledger_entries e ON e.transaction_id = t.id JOIN ledger_accounts a ON a.id = e.account_id
        WHERE t.idempotency_key = $1 ORDER BY a.code`, [`trip:${rideId}`],
    );
    if (!rows.length) throw new ConflictException({ code: 'no_trip_money', message: 'no money was moved for that trip, so there is nothing to take back' });
    return rows.map((r) => ({ account: r.code as string, amountKobo: Number(r.amount_kobo) }));
  }

  /** The trip as a wallet trip: what the rider owes and where it goes. Worked out from the cash entries, so it uses the very rules the trip ended with. */
  private billPostings(entries: { account: string; amountKobo: number }[], riderId: string, driverId: string, fareKobo: number): { postings: Posting[]; riderOwesKobo: number } {
    const amountOf = (code: string) => entries.filter((e) => e.account === code).reduce((n, e) => n + e.amountKobo, 0);
    const commission = amountOf('platform:commission'), booking = amountOf('platform:booking_fee'), tax = amountOf('platform:tax');
    const discount = Math.max(0, -amountOf('platform:promo'));
    const driverWallet = walletCode(driverId);
    // anything else that was credited is the vehicle owner's (or savings) share, taken from the driver's earnings
    const owner = entries.filter((e) => e.account !== driverWallet && !e.account.startsWith('platform:') && e.amountKobo > 0);
    const toOwner = owner.reduce((n, e) => n + e.amountKobo, 0);
    const driverShare = fareKobo - tax - booking - commission;
    const postings: Posting[] = [];
    const riderOwes = fareKobo - discount;
    if (riderOwes > 0) postings.push({ account: walletCode(riderId), amountKobo: -riderOwes });
    if (discount > 0) postings.push({ account: 'platform:promo', amountKobo: -discount });
    if (driverShare - toOwner > 0) postings.push({ account: driverWallet, amountKobo: driverShare - toOwner });
    for (const o of owner) postings.push({ account: o.account, amountKobo: o.amountKobo });
    if (commission > 0) postings.push({ account: 'platform:commission', amountKobo: commission });
    if (booking > 0) postings.push({ account: 'platform:booking_fee', amountKobo: booking });
    if (tax > 0) postings.push({ account: 'platform:tax', amountKobo: tax });
    return { postings, riderOwesKobo: Math.max(0, riderOwes) };
  }

  private async fareOf(client: PoolClient, rideId: string): Promise<number> {
    const { rows } = await client.query(`SELECT total_kobo FROM ride_fares WHERE ride_id = $1`, [rideId]);
    if (!rows[0]) throw new ConflictException({ code: 'no_fare', message: 'that trip has no fare' });
    return Number(rows[0].total_kobo);
  }

  // ------------------------------------------------------------------ the driver

  /**
   * "No, I was not paid", with the report. Takes the trip's money back and opens the support ticket, in one step. Saying it twice changes nothing.
   */
  async report(driverId: string, rideId: string, key: string, message: string): Promise<{ status: CashIssueStatus; ticketCode: string | null }> {
    const ride = (await this.pool.query(
      `SELECT r.rider_id, r.driver_id, r.status, r.payment_method, r.payment_status, f.created_at AS finished_at
         FROM rides r LEFT JOIN ride_fares f ON f.ride_id = r.id WHERE r.id = $1`, [rideId],
    )).rows[0];
    if (!ride || ride.driver_id !== driverId) throw new NotFoundException('that trip is not yours');
    const existing = (await this.pool.query(`SELECT i.status, t.short_code FROM ride_cash_issues i LEFT JOIN support_tickets t ON t.id = i.ticket_id WHERE i.ride_id = $1`, [rideId])).rows[0];
    if (existing) return { status: existing.status, ticketCode: existing.short_code ?? null };
    if (ride.status !== 'TRIP_COMPLETED' || ride.payment_method !== 'cash') throw new ConflictException({ code: 'wrong_state', message: 'only a finished cash trip can be reported as not paid' });
    if (ride.finished_at && Date.now() - new Date(ride.finished_at).getTime() > REPORT_WINDOW_DAYS * 86_400_000) {
      throw new ConflictException({ code: 'too_late', message: `a cash payment can only be reported within ${REPORT_WINDOW_DAYS} days of the trip. Please contact support.` });
    }
    const open = Number((await this.pool.query(`SELECT count(*) AS n FROM ride_cash_issues WHERE driver_id = $1 AND status IN ('OPEN', 'BILL_PENDING')`, [driverId])).rows[0].n);
    if (open >= MAX_OPEN_PER_DRIVER) throw new ConflictException({ code: 'too_many_open', message: 'Support is still looking at some of your earlier reports. Please wait for them to be settled first.' });

    const ticket = await this.support.raise(driverId, 'driver', key, { topic: 'payment', message, rideId, source: 'report' });
    await this.ledger.withTransaction(async (client) => {
      const locked = (await client.query(`SELECT status, payment_status FROM rides WHERE id = $1 FOR UPDATE`, [rideId])).rows[0];
      if (!locked || locked.status !== 'TRIP_COMPLETED') throw new ConflictException({ code: 'wrong_state', message: 'that trip is not finished' });
      const made = await client.query(
        `INSERT INTO ride_cash_issues (ride_id, driver_id, rider_id, ticket_id) VALUES ($1, $2, $3, $4) ON CONFLICT (ride_id) DO NOTHING`,
        [rideId, driverId, ride.rider_id, ticket.id],
      );
      if (!made.rowCount) return; // a second tap or a retry: the first one did it
      const entries = await this.originalEntries(client, rideId);
      await this.ledger.post(
        client,
        { kind: 'trip_cash_reversal', reference: rideId, idempotencyKey: `trip_reversal:${rideId}`, postings: entries.map((e) => ({ account: e.account, amountKobo: -e.amountKobo })), memo: 'the driver reported the cash as not received' },
        { allowNegative: entries.map((e) => e.account) },
      );
      await client.query(`UPDATE rides SET payment_status = 'UNPAID', updated_at = now() WHERE id = $1`, [rideId]);
    });
    const owed = (await this.owedBy(ride.rider_id)).items.find((i) => i.rideId === rideId);
    await this.messages.notice(ride.rider_id, 'rider', 'trip_payment', 'You have an unpaid trip',
      `Your driver says they were not paid ${naira(owed?.amountKobo ?? 0)} in cash for a trip. You cannot request another trip until it is paid. Open the app and tap Pay now, or, if you already paid the driver, ask them to confirm it or use Report a problem.`, `cash-owed:${rideId}`);
    return { status: 'OPEN', ticketCode: ticket.code };
  }

  /** "Yes, payment received", later, from the Trips tab. The trip counts again, exactly as it would have. */
  async driverReceived(driverId: string, rideId: string): Promise<{ status: CashIssueStatus }> {
    const issue = (await this.pool.query(`SELECT status, driver_id, settled_via FROM ride_cash_issues WHERE ride_id = $1`, [rideId])).rows[0];
    if (!issue || issue.driver_id !== driverId) throw new NotFoundException('that trip is not waiting for a payment');
    if (issue.status === 'RECEIVED') return { status: 'RECEIVED' };
    if (issue.status === 'BILLED' || issue.status === 'BILL_PENDING') {
      throw new ConflictException({ code: 'already_with_support', message: issue.status === 'BILLED' ? (issue.settled_via === 'rider_online' ? 'The rider has already paid this trip in the app and you have been paid.' : 'Support has already settled this trip and paid you.') : 'Support is already settling this trip with the rider.' });
    }
    await this.reapply(rideId, 'driver', null, null);
    return { status: 'RECEIVED' };
  }

  // ------------------------------------------------------------------ support and finance

  /** Support confirms the rider did pay the driver: same as the driver confirming. */
  async supportReceived(staffId: string, rideId: string, note: string): Promise<void> {
    await this.reapply(rideId, 'support', staffId, note);
  }

  private async reapply(rideId: string, by: 'driver' | 'support', staffId: string | null, note: string | null): Promise<void> {
    let ticketId: string | null = null;
    await this.ledger.withTransaction(async (client) => {
      const issue = (await client.query(`SELECT status, ticket_id FROM ride_cash_issues WHERE ride_id = $1 FOR UPDATE`, [rideId])).rows[0];
      if (!issue) throw new NotFoundException('that trip is not waiting for a payment');
      if (issue.status === 'RECEIVED') return;
      if (issue.status === 'BILLED') throw new ConflictException({ code: 'wrong_state', message: 'the rider has already been billed for this trip' });
      if (issue.status === 'BILL_PENDING') throw new ConflictException({ code: 'wrong_state', message: 'a bill for this trip is waiting for approval: reject it first' });
      ticketId = issue.ticket_id;
      const driver = (await client.query(`SELECT driver_id FROM rides WHERE id = $1`, [rideId])).rows[0].driver_id as string;
      const entries = await this.originalEntries(client, rideId);
      await this.ledger.post(
        client,
        { kind: 'trip_cash_reapply', reference: rideId, idempotencyKey: `trip_reapply:${rideId}`, postings: entries.map((e) => ({ account: e.account, amountKobo: e.amountKobo })), memo: 'the cash was received after all' },
        { allowNegative: [walletCode(driver), ...entries.map((e) => e.account)] },
      );
      await client.query(`UPDATE rides SET payment_status = 'PAID', updated_at = now() WHERE id = $1`, [rideId]);
      await client.query(
        `UPDATE ride_cash_issues SET status = 'RECEIVED', resolved_at = now(), resolved_by = $2, decided_by = $3, decided_at = CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END, decision_note = $4 WHERE ride_id = $1`,
        [rideId, by, staffId, note],
      );
    });
    if (ticketId) await this.closeTicket(ticketId, by === 'driver' ? 'The driver confirmed the payment was received.' : `Confirmed: the driver was paid. ${note ?? ''}`.trim());
  }

  /** Support has confirmed the rider did not pay: ask for the rider to be billed. Nothing moves until a different person approves. */
  async requestBill(staffId: string, rideId: string, reason: string): Promise<void> {
    if (reason.trim().length < 5) throw new BadRequestException('say why the rider is being billed');
    const done = await this.pool.query(
      `UPDATE ride_cash_issues SET status = 'BILL_PENDING', bill_requested_by = $2, bill_requested_at = now(), bill_reason = $3 WHERE ride_id = $1 AND status = 'OPEN'`,
      [rideId, staffId, reason.trim()],
    );
    if (!done.rowCount) throw new ConflictException({ code: 'wrong_state', message: 'that trip is not waiting on a decision' });
  }

  async rejectBill(staffId: string, rideId: string, reason: string): Promise<void> {
    if (reason.trim().length < 3) throw new BadRequestException('say why the bill was rejected');
    const done = await this.pool.query(
      `UPDATE ride_cash_issues SET status = 'OPEN', decided_by = $2, decided_at = now(), decision_note = $3 WHERE ride_id = $1 AND status = 'BILL_PENDING'`,
      [rideId, staffId, reason.trim()],
    );
    if (!done.rowCount) throw new ConflictException({ code: 'wrong_state', message: 'there is no bill waiting for approval on that trip' });
  }

  /** A different person approves: the rider is billed and the driver is paid their share, together or not at all. */
  async approveBill(staffId: string, role: Role, rideId: string): Promise<{ riderOwesKobo: number }> {
    const peek = (await this.pool.query(`SELECT i.status, i.bill_requested_by, i.ticket_id, i.rider_id, i.driver_id, f.total_kobo, r.short_code FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id JOIN ride_fares f ON f.ride_id = i.ride_id WHERE i.ride_id = $1`, [rideId])).rows[0];
    if (!peek) throw new NotFoundException('that trip is not waiting for a payment');
    if (peek.status === 'BILLED') return { riderOwesKobo: 0 };
    if (peek.status !== 'BILL_PENDING') throw new ConflictException({ code: 'wrong_state', message: 'there is no bill waiting for approval on that trip' });
    if (peek.bill_requested_by === staffId) throw new SelfApprovalError('rider bill');
    if (Number(peek.total_kobo) > ADJUSTMENT_ADMIN_THRESHOLD_KOBO && role !== 'admin') throw new ForbiddenException({ code: 'admin_required', message: 'an admin must approve amounts this large' });

    let owes = 0;
    await this.ledger.withTransaction(async (client) => {
      const issue = (await client.query(`SELECT status FROM ride_cash_issues WHERE ride_id = $1 FOR UPDATE`, [rideId])).rows[0];
      if (issue.status !== 'BILL_PENDING') return;
      owes = await this.postBill(client, rideId, peek.rider_id, peek.driver_id);
      await client.query(`UPDATE ride_cash_issues SET status = 'BILLED', decided_by = $2, decided_at = now(), resolved_at = now(), resolved_by = 'billing', settled_via = 'support_bill' WHERE ride_id = $1`, [rideId, staffId]);
    });
    if (peek.ticket_id) await this.closeTicket(peek.ticket_id, 'We confirmed the rider did not pay. The rider has been billed and your share of the trip has been added to your wallet.');
    const code = peek.short_code as string;
    await this.messages.notice(peek.rider_id, 'rider', 'trip_payment', 'You owe for a trip',
      `The driver did not receive your cash payment for trip ${code}, so ${naira(owes)} has been taken from your wallet. If your balance is now below zero, top up to clear it before you book again. If you think this is wrong, use Report a problem.`, `cash-billed:${rideId}`);
    await this.messages.notice(peek.driver_id, 'driver', 'trip_payment', 'Your trip has been paid',
      `We confirmed the rider did not pay you for trip ${code}. Your share of the trip has been added to your wallet.`, `cash-paid:${rideId}`);
    return { riderOwesKobo: owes };
  }

  /** Posts the trip as a wallet trip. The rider may go negative (and cannot book until they clear it); everyone else is credited or is a platform account. */
  private async postBill(client: PoolClient, rideId: string, riderId: string, driverId: string): Promise<number> {
    const entries = await this.originalEntries(client, rideId);
    const fare = await this.fareOf(client, rideId);
    const plan = this.billPostings(entries, riderId, driverId, fare);
    await this.ledger.ensureWallet(client, riderId); // a rider who never topped up has no wallet yet
    await this.ledger.post(
      client,
      { kind: 'trip_cash_billed', reference: rideId, idempotencyKey: `trip_billed:${rideId}`, postings: plan.postings, memo: 'the rider did not pay the driver in cash and was billed' },
      { allowNegative: plan.postings.map((p) => p.account) },
    );
    await client.query(`UPDATE rides SET payment_status = 'PAID', updated_at = now() WHERE id = $1`, [rideId]);
    return plan.riderOwesKobo;
  }

  // ------------------------------------------------------------------ the rider

  /** What the rider owes for trips reported as not paid, each with what it comes to. */
  async owedBy(riderId: string): Promise<{ totalKobo: number; items: { rideId: string; rideCode: string; amountKobo: number; since: Date; status: CashIssueStatus }[] }> {
    const { rows } = await this.pool.query(
      `SELECT i.ride_id, i.status, i.opened_at, r.short_code, f.total_kobo FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id JOIN ride_fares f ON f.ride_id = i.ride_id
        WHERE i.rider_id = $1 AND i.status IN ('OPEN', 'BILL_PENDING') ORDER BY i.opened_at`, [riderId],
    );
    const items: { rideId: string; rideCode: string; amountKobo: number; since: Date; status: CashIssueStatus }[] = [];
    for (const r of rows) {
      const entries = await this.originalEntries(this.pool as unknown as PoolClient, r.ride_id).catch(() => []);
      const discount = Math.max(0, -entries.filter((e) => e.account === 'platform:promo').reduce((n, e) => n + e.amountKobo, 0));
      items.push({ rideId: r.ride_id, rideCode: r.short_code, amountKobo: Math.max(0, Number(r.total_kobo) - discount), since: r.opened_at, status: r.status });
    }
    return { totalKobo: items.reduce((n, i) => n + i.amountKobo, 0), items };
  }

  /** Checks the rider can pay this one now and says how much: what they owe for it. */
  async amountToPay(riderId: string, rideId: string): Promise<number> {
    const found = (await this.owedBy(riderId)).items.find((i) => i.rideId === rideId);
    if (!found) throw new ConflictException({ code: 'nothing_owed', message: 'There is nothing to pay for that trip. It may already be settled.' });
    return found.amountKobo;
  }

  /** Remembers which payment is for this trip, so that when it succeeds the trip is settled with it. */
  async attachPayment(rideId: string, reference: string): Promise<void> {
    await this.pool.query(`UPDATE ride_cash_issues SET pay_reference = $2 WHERE ride_id = $1 AND status IN ('OPEN', 'BILL_PENDING')`, [rideId, reference]);
  }

  /**
   * A payment has just been credited to the rider's wallet (inside the same database transaction). If it was for an unpaid cash trip, the trip is settled now:
   * posted as a wallet trip, so the driver gets their share, the platform its commission, and the rider's wallet is back where it was. Settling twice does nothing,
   * and a trip already settled some other way is left alone (the money stays in the rider's wallet).
   */
  async settleOnlinePayment(client: PoolClient, reference: string): Promise<string | null> {
    const issue = (await client.query(
      `SELECT i.ride_id, i.status, i.rider_id, i.driver_id, i.ticket_id, r.short_code FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id WHERE i.pay_reference = $1 FOR UPDATE OF i`, [reference],
    )).rows[0];
    if (!issue || (issue.status !== 'OPEN' && issue.status !== 'BILL_PENDING')) return null;
    await this.postBill(client, issue.ride_id, issue.rider_id, issue.driver_id);
    await client.query(
      `UPDATE ride_cash_issues SET status = 'BILLED', resolved_at = now(), paid_online_at = now(), settled_via = 'rider_online', settled_method = 'paystack' WHERE ride_id = $1`, [issue.ride_id],
    );
    if (issue.ticket_id) {
      await client.query(`UPDATE support_tickets SET status = 'RESOLVED', resolution = $2, resolved_at = now(), updated_at = now() WHERE id = $1 AND status <> 'RESOLVED'`,
        [issue.ticket_id, 'The rider paid for this trip in the app. Your share has been added to your wallet.']);
    }
    return issue.ride_id as string;
  }

  /** After the payment is safely saved: tell the driver they are paid and the rider they can book again. Said once. */
  async announceOnlinePayment(rideId: string): Promise<void> {
    const r = (await this.pool.query(`SELECT i.rider_id, i.driver_id, r.short_code FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id WHERE i.ride_id = $1`, [rideId])).rows[0];
    if (!r) return;
    await this.messages.notice(r.driver_id, 'driver', 'trip_payment', 'Your trip has been paid', `The rider has now paid for trip ${r.short_code} in the app. Your share of the trip has been added to your wallet.`, `cash-paid:${rideId}`);
    await this.messages.notice(r.rider_id, 'rider', 'trip_payment', 'Thank you, trip paid', `Your payment for trip ${r.short_code} was received. You can request trips again.`, `cash-paid-rider:${rideId}`);
  }

  private async closeTicket(ticketId: string, resolution: string): Promise<void> {
    try {
      await this.pool.query(`UPDATE support_tickets SET status = 'RESOLVED', resolution = $2, resolved_at = now(), updated_at = now() WHERE id = $1 AND status <> 'RESOLVED'`, [ticketId, resolution]);
    } catch (e) {
      this.log.warn(`could not close ticket ${ticketId}: ${e}`);
    }
  }

  // ------------------------------------------------------------------ reading

  /** For the staff list. */
  async list(status?: string) {
    const where = status === 'resolved' ? `i.status IN ('RECEIVED', 'BILLED')` : `i.status IN ('OPEN', 'BILL_PENDING')`;
    const { rows } = await this.pool.query(
      `SELECT i.ride_id, i.status, i.opened_at, i.resolved_at, i.bill_reason, i.bill_requested_by, i.bill_requested_at, i.decided_at, i.decision_note, i.settled_via, i.settled_method, i.paid_online_at, i.pay_reference, r.payment_method, r.payment_status, r.short_code AS ride_code, f.total_kobo,
              d.full_name AS driver, d.phone AS driver_phone, u.full_name AS rider, u.phone AS rider_phone, t.short_code AS ticket_code, t.id AS ticket_id, t.message
         FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id LEFT JOIN ride_fares f ON f.ride_id = i.ride_id JOIN users d ON d.id = i.driver_id JOIN users u ON u.id = i.rider_id
         LEFT JOIN support_tickets t ON t.id = i.ticket_id
        WHERE ${where} ORDER BY i.opened_at DESC LIMIT 200`,
    );
    return {
      items: rows.map((r) => ({
        rideId: r.ride_id, rideCode: r.ride_code, status: r.status as CashIssueStatus, openedAt: r.opened_at, resolvedAt: r.resolved_at, fareKobo: Number(r.total_kobo ?? 0),
        driver: r.driver, driverPhone: r.driver_phone, rider: r.rider, riderPhone: r.rider_phone, ticketId: r.ticket_id, ticketCode: r.ticket_code, message: r.message,
        billReason: r.bill_reason, billRequestedBy: r.bill_requested_by, billRequestedAt: r.bill_requested_at, decidedAt: r.decided_at, decisionNote: r.decision_note,
        paymentMethod: r.payment_method, paymentStatus: r.payment_status, settledVia: r.settled_via, settledMethod: r.settled_method, paidOnlineAt: r.paid_online_at, payReference: r.pay_reference,
      })),
    };
  }

  /** The state of each of a driver's trips that has one, for their Trips tab. */
  async statusFor(driverId: string, rideIds: string[]): Promise<Map<string, CashIssueStatus>> {
    if (!rideIds.length) return new Map();
    const { rows } = await this.pool.query(`SELECT ride_id, status FROM ride_cash_issues WHERE driver_id = $1 AND ride_id = ANY($2::uuid[])`, [driverId, rideIds]);
    return new Map(rows.map((r) => [r.ride_id as string, r.status as CashIssueStatus]));
  }
}
