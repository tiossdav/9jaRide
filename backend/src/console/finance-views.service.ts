import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { RevenueRules } from '../settings/settings.types';

const TZ = `'Africa/Lagos'`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v?: string, what = 'date'): string | null => {
  if (v == null || v === '') return null;
  if (!DAY.test(v) || Number.isNaN(Date.parse(v))) throw new BadRequestException(`${what} must look like 2026-12-31`);
  return v;
};

/** What a wallet movement is called on the Wallet screen. */
const WALLET_WORDS: Record<string, string> = {
  topup: 'Fund Wallet', trip_wallet: 'Trip Payment', trip_cash: 'Trip commission', bonus: 'Driver bonus', payout_request: 'Payout requested', payout_paid: 'Payout paid',
  payout_reverse: 'Payout returned', adjustment_credit: 'Adjustment (credit)', adjustment_debit: 'Adjustment (debit)', adjustment_refund: 'Refund', adjustment_topup_correction: 'Top-up correction',
};
const wordsFor = (kind: string, memo: string | null) => WALLET_WORDS[kind] ?? memo ?? kind.replace(/_/g, ' ');

/**
 * Read-only numbers for the Revenue, Wallet and Reconciliation screens. Nothing here changes any money: every figure is read from rides, fares and the ledger.
 *
 * A trip counts once it is completed. "Successful" means the rider's payment was collected (payment status PAID); "failed" means the trip was completed but the
 * payment was not collected. Fares are what the rider was charged before a promo, and the promo discount is shown beside them.
 */
@Injectable()
export class FinanceViewsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private async q(sql: string, params: unknown[] = []) { return (await this.pool.query(sql, params)).rows; }

  // ------------------------------------------------------------------ revenue

  async revenueSummary(yearIn?: number) {
    const [t] = await this.q(
      `SELECT COALESCE(sum(f.total_kobo), 0)::bigint AS trip,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)), 0)::bigint AS paid,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status = 'PAID'), 0)::bigint AS success,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status <> 'PAID'), 0)::bigint AS failed,
              COALESCE(sum(COALESCE(r.promo_discount_kobo, 0)), 0)::bigint AS promo
         FROM rides r JOIN ride_fares f ON f.ride_id = r.id WHERE r.status = 'TRIP_COMPLETED'`,
    );
    const thisYear = Number((await this.q(`SELECT extract(year FROM now() AT TIME ZONE ${TZ})::int AS y`))[0].y);
    const year = yearIn ?? thisYear;
    if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new BadRequestException('year must be a four-digit year');
    const months = await this.q(
      `SELECT extract(month FROM r.created_at AT TIME ZONE ${TZ})::int AS m,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status = 'PAID'), 0)::bigint AS success,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status <> 'PAID'), 0)::bigint AS failed,
              count(*) FILTER (WHERE r.payment_status = 'PAID')::int AS success_trips, count(*) FILTER (WHERE r.payment_status <> 'PAID')::int AS failed_trips
         FROM rides r JOIN ride_fares f ON f.ride_id = r.id
        WHERE r.status = 'TRIP_COMPLETED' AND extract(year FROM r.created_at AT TIME ZONE ${TZ}) = $1 GROUP BY 1`, [year],
    );
    const years = (await this.q(`SELECT DISTINCT extract(year FROM created_at AT TIME ZONE ${TZ})::int AS y FROM rides WHERE status = 'TRIP_COMPLETED'`)).map((r) => Number(r.y));
    if (!years.includes(thisYear)) years.push(thisYear);
    if (!years.includes(year)) years.push(year);
    return {
      tripKobo: Number(t.trip), paidKobo: Number(t.paid), successKobo: Number(t.success), failedKobo: Number(t.failed), promoKobo: Number(t.promo),
      year, years: years.sort((a, b) => b - a),
      months: Array.from({ length: 12 }, (_, i) => {
        const r = months.find((x) => x.m === i + 1);
        return { month: i + 1, successKobo: Number(r?.success ?? 0), failedKobo: Number(r?.failed ?? 0), successTrips: r?.success_trips ?? 0, failedTrips: r?.failed_trips ?? 0 };
      }),
    };
  }

  async revenueDays(q: { from?: string; to?: string; page: number; pageSize: number }) {
    const from = day(q.from, 'start date'); const to = day(q.to, 'end date');
    const where = `r.status = 'TRIP_COMPLETED' AND ($1::date IS NULL OR (r.created_at AT TIME ZONE ${TZ})::date >= $1) AND ($2::date IS NULL OR (r.created_at AT TIME ZONE ${TZ})::date <= $2)`;
    const [count] = await this.q(`SELECT count(DISTINCT (r.created_at AT TIME ZONE ${TZ})::date)::int AS n FROM rides r JOIN ride_fares f ON f.ride_id = r.id WHERE ${where}`, [from, to]);
    const rows = await this.q(
      `SELECT to_char((r.created_at AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD') AS day, count(*)::int AS trips,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status = 'PAID'), 0)::bigint AS success,
              count(*) FILTER (WHERE r.payment_status = 'PAID')::int AS success_trips,
              COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)) FILTER (WHERE r.payment_status <> 'PAID'), 0)::bigint AS failed,
              count(*) FILTER (WHERE r.payment_status <> 'PAID')::int AS failed_trips,
              COALESCE(sum(COALESCE(r.promo_discount_kobo, 0)), 0)::bigint AS promo
         FROM rides r JOIN ride_fares f ON f.ride_id = r.id WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT $3 OFFSET $4`,
      [from, to, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return {
      total: count.n, page: q.page, pageSize: q.pageSize,
      items: rows.map((r) => ({ day: r.day, trips: r.trips, successKobo: Number(r.success), successTrips: r.success_trips, failedKobo: Number(r.failed), failedTrips: r.failed_trips, promoKobo: Number(r.promo) })),
    };
  }

  // ------------------------------------------------------------------ wallet

  /** Totals across every wallet (or one person's), and the movements in them, newest first. */
  async walletTransactions(q: { page: number; pageSize: number; userType?: string; type?: string; from?: string; to?: string; userId?: string }) {
    const from = day(q.from, 'start date'); const to = day(q.to, 'end date');
    if (q.userType && !['customer', 'driver'].includes(q.userType)) throw new BadRequestException('user type must be customer or driver');
    if (q.type && !['credit', 'debit'].includes(q.type)) throw new BadRequestException('type must be credit or debit');
    const base = `FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id AND a.kind = 'wallet' JOIN ledger_transactions t ON t.id = e.transaction_id JOIN users u ON u.id = a.owner_id`;
    const scope = `($1::uuid IS NULL OR u.id = $1)`;
    const [tot] = await this.q(
      `SELECT COALESCE(sum(e.amount_kobo) FILTER (WHERE e.amount_kobo > 0), 0)::bigint AS credit,
              COALESCE(sum(e.amount_kobo) FILTER (WHERE e.amount_kobo > 0 AND t.kind IN ('topup', 'adjustment_topup_correction')), 0)::bigint AS funding,
              COALESCE(sum(e.amount_kobo) FILTER (WHERE e.amount_kobo > 0 AND t.kind = 'bonus'), 0)::bigint AS bonus,
              COALESCE(-sum(e.amount_kobo) FILTER (WHERE e.amount_kobo < 0), 0)::bigint AS debit,
              COALESCE(sum(e.amount_kobo), 0)::bigint AS unused
         ${base} WHERE ${scope}`, [q.userId ?? null],
    );
    const where = `${scope} AND ($2::text IS NULL OR u.role = $2) AND ($3::text IS NULL OR (CASE WHEN e.amount_kobo > 0 THEN 'credit' ELSE 'debit' END) = $3)
                   AND ($4::date IS NULL OR (e.created_at AT TIME ZONE ${TZ})::date >= $4) AND ($5::date IS NULL OR (e.created_at AT TIME ZONE ${TZ})::date <= $5)`;
    const params = [q.userId ?? null, q.userType === 'customer' ? 'rider' : q.userType ?? null, q.type ?? null, from, to];
    const [count] = await this.q(`SELECT count(*)::int AS n ${base} WHERE ${where}`, params);
    const rows = await this.q(
      `SELECT e.id, e.created_at, e.amount_kobo, t.kind, t.memo, u.id AS user_id, u.full_name, u.role ${base} WHERE ${where} ORDER BY e.created_at DESC, e.id DESC LIMIT $6 OFFSET $7`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return {
      creditKobo: Number(tot.credit), fundingKobo: Number(tot.funding), bonusKobo: Number(tot.bonus), debitKobo: Number(tot.debit), unusedKobo: Number(tot.unused),
      total: count.n, page: q.page, pageSize: q.pageSize,
      items: rows.map((r) => ({
        id: String(r.id), at: r.created_at, userId: r.user_id, name: r.full_name, userType: r.role === 'rider' ? 'customer' : 'driver',
        type: Number(r.amount_kobo) > 0 ? 'credit' : 'debit', amountKobo: Number(r.amount_kobo), description: wordsFor(r.kind, r.memo), status: 'Successful',
      })),
    };
  }

  // ------------------------------------------------------------------ payouts

  /** The four totals on the Payout screen, for drivers or for stakeholders. A rejected request is not counted; "approved, unpaid" is approved and still on its way. */
  async payoutsSummary(kind: 'driver' | 'stakeholder') {
    const [r] = await this.q(kind === 'driver'
      ? `SELECT count(*) FILTER (WHERE status <> 'REJECTED')::int AS total_n, COALESCE(sum(amount_kobo) FILTER (WHERE status <> 'REJECTED'), 0)::bigint AS total,
                count(*) FILTER (WHERE status = 'PENDING_APPROVAL')::int AS wait_n, COALESCE(sum(amount_kobo) FILTER (WHERE status = 'PENDING_APPROVAL'), 0)::bigint AS wait,
                count(*) FILTER (WHERE status IN ('APPROVED', 'PROCESSING'))::int AS appr_n, COALESCE(sum(amount_kobo) FILTER (WHERE status IN ('APPROVED', 'PROCESSING')), 0)::bigint AS appr,
                count(*) FILTER (WHERE status = 'PAID')::int AS paid_n, COALESCE(sum(amount_kobo) FILTER (WHERE status = 'PAID'), 0)::bigint AS paid FROM payout_requests`
      : `SELECT count(*) FILTER (WHERE status <> 'REJECTED')::int AS total_n, COALESCE(sum(amount_kobo) FILTER (WHERE status <> 'REJECTED'), 0)::bigint AS total,
                count(*) FILTER (WHERE status = 'PENDING_APPROVAL')::int AS wait_n, COALESCE(sum(amount_kobo) FILTER (WHERE status = 'PENDING_APPROVAL'), 0)::bigint AS wait,
                0::int AS appr_n, 0::bigint AS appr,
                count(*) FILTER (WHERE status = 'PAID')::int AS paid_n, COALESCE(sum(amount_kobo) FILTER (WHERE status = 'PAID'), 0)::bigint AS paid FROM stakeholder_payouts`);
    return {
      totalKobo: Number(r.total), totalCount: r.total_n, awaitingKobo: Number(r.wait), awaitingCount: r.wait_n,
      approvedUnpaidKobo: Number(r.appr), approvedUnpaidCount: r.appr_n, paidKobo: Number(r.paid), paidCount: r.paid_n,
    };
  }

  // ------------------------------------------------------------------ reconciliation by day

  /**
   * One row per day: what completed trips charged, how many there were, the 9jaRide service charge, the tax, and how that service charge is shared between the
   * parties in the Revenue Setup that applied to each trip. With no Revenue Setup the platform keeps all of it.
   */
  async reconciliationDays(q: { from?: string; to?: string; page: number; pageSize: number }) {
    const from = day(q.from, 'start date'); const to = day(q.to, 'end date');
    const where = `r.status = 'TRIP_COMPLETED' AND ($1::date IS NULL OR (r.created_at AT TIME ZONE ${TZ})::date >= $1) AND ($2::date IS NULL OR (r.created_at AT TIME ZONE ${TZ})::date <= $2)`;
    const [count] = await this.q(`SELECT count(DISTINCT (r.created_at AT TIME ZONE ${TZ})::date)::int AS n FROM rides r WHERE ${where}`, [from, to]);
    const days = await this.q(
      `SELECT to_char((r.created_at AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD') AS day, count(*)::int AS trips, COALESCE(sum(f.total_kobo - COALESCE(r.promo_discount_kobo, 0)), 0)::bigint AS charged
         FROM rides r LEFT JOIN ride_fares f ON f.ride_id = r.id WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT $3 OFFSET $4`,
      [from, to, q.pageSize, (q.page - 1) * q.pageSize],
    );
    const dayList = days.map((d) => d.day);
    const { rows: versions } = await this.pool.query(`SELECT value, effective_from FROM setting_versions WHERE key = 'revenue' AND approved_at IS NOT NULL ORDER BY effective_from`);
    const rules: { from: Date | null; to: Date | null; shares: { name: string; bps: number }[] }[] = versions.length
      ? versions.map((v, i) => ({ from: v.effective_from, to: versions[i + 1]?.effective_from ?? null, shares: (v.value as RevenueRules).shares }))
      : [{ from: null, to: null, shares: [{ name: 'Platform', bps: 10_000 }] }];
    // The trips of these days first (a few), then only their ledger entries: matching every ledger row to every trip by text would read the whole ledger.
    const rides = dayList.length ? await this.q(
      `SELECT r.id::text AS id, r.created_at, to_char((r.created_at AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD') AS day
         FROM rides r WHERE r.status = 'TRIP_COMPLETED' AND (r.created_at AT TIME ZONE ${TZ})::date = ANY($1::date[])`, [dayList],
    ) : [];
    const rideOf = new Map(rides.map((r) => [r.id as string, r]));
    const ids = rides.map((r) => r.id as string);
    const entries = async (code: string) => (ids.length ? await this.q(
      `SELECT t.reference, e.amount_kobo
         FROM ledger_accounts a JOIN ledger_entries e ON e.account_id = a.id AND e.amount_kobo > 0
         JOIN ledger_transactions t ON t.id = e.transaction_id AND t.kind IN ('trip_wallet', 'trip_cash') AND t.reference = ANY($2::text[])
        WHERE a.code = $1`, [code, ids],
    ) : []).map((r) => ({ day: rideOf.get(r.reference)!.day as string, created_at: rideOf.get(r.reference)!.created_at as Date, amount_kobo: r.amount_kobo as string }));
    const commission = await entries('platform:commission');
    const taxEntries = await entries('platform:tax');
    const tax = dayList.map((d) => ({ day: d, kobo: taxEntries.filter((t) => t.day === d).reduce((n, t) => n + Number(t.amount_kobo), 0) }));

    const names: string[] = [];
    const remember = (n: string) => { if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n); };
    const current = rules[rules.length - 1];
    current.shares.forEach((s) => remember(s.name));
    const perDay = new Map<string, Map<string, number>>();
    // each trip's commission is shared by the rules in force when it was booked; the last party takes the remainder so no kobo is lost
    const buckets = new Map<string, number>();
    for (const c of commission) {
      const idx = Math.max(rules.findIndex((r) => (!r.from || c.created_at >= r.from) && (!r.to || c.created_at < r.to)), 0);
      buckets.set(`${c.day}|${idx}`, (buckets.get(`${c.day}|${idx}`) ?? 0) + Number(c.amount_kobo));
    }
    for (const [key, sum] of buckets) {
      const [dayKey, idx] = key.split('|');
      const rule = rules[Number(idx)];
      const mine = perDay.get(dayKey) ?? new Map<string, number>();
      let given = 0;
      rule.shares.forEach((s, n) => {
        const part = n === rule.shares.length - 1 ? sum - given : Math.floor((sum * s.bps) / 10_000);
        given += part; remember(s.name);
        const name = names.find((x) => x.toLowerCase() === s.name.toLowerCase())!;
        mine.set(name, (mine.get(name) ?? 0) + part);
      });
      perDay.set(dayKey, mine);
    }
    return {
      total: count.n, page: q.page, pageSize: q.pageSize, shareNames: names,
      items: days.map((d) => ({
        day: d.day, trips: d.trips, chargedKobo: Number(d.charged),
        serviceChargeKobo: commission.filter((c) => c.day === d.day).reduce((s, c) => s + Number(c.amount_kobo), 0),
        taxKobo: Number(tax.find((t) => t.day === d.day)?.kobo ?? 0),
        shares: Object.fromEntries(names.map((n) => [n, perDay.get(d.day)?.get(n) ?? 0])),
      })),
    };
  }
}
