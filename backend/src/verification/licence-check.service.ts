import { createHmac } from 'crypto';
import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { normaliseIdentifier } from '../common/identifiers';
import { LICENCE_VERIFIER, LicenceLookup, LicenceVerifier } from './licence.verifier';
import { matchNames, NameMatch } from './name-match';
import type { NinInspection } from './qoreid.verifier';

export type CheckStatus = 'off' | 'invalid_format' | 'pending' | 'verified' | 'not_found' | 'error';

export interface CheckView {
  status: CheckStatus;
  last4: string | null;
  /** Staff only. */
  nameMatch: NameMatch | null;
  expiry: string | null;
  birthdate: string | null;
  checkedAt: string | null;
  attempts: number;
}

/** Minutes to wait before asking again after "unavailable". After the last one the check gives up and staff can ask again. */
const RETRY_MINUTES = [1, 5, 30, 120, 360];
const LEASE_SECONDS = 120; // a lookup in flight holds its row this long, so two requests never both ask (and both pay)

const GONE: CheckView = { status: 'off', last4: null, nameMatch: null, expiry: null, birthdate: null, checkedAt: null, attempts: 0 };
const setting = (name: string, fallback: number) => { const n = Number(process.env[name]); return Number.isFinite(n) && n >= 0 && process.env[name] !== undefined && process.env[name] !== '' ? n : fallback; };

/** A licence number is 6 to 20 letters and digits once spaces, dashes and slashes are removed. Looser than any one format, tight enough to catch a typo before it costs money. */
export const licenceFormatOk = (normalised: string) => /^[A-Z0-9]{6,20}$/.test(normalised);

/** First and last word of the account name. A single word is sent as both, because the provider needs the two. */
export function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.length > 1 ? parts[parts.length - 1] : (parts[0] ?? '') };
}

/**
 * Checks a driver's licence number against the official record, once per driver and number, and remembers the answer.
 *  - Every answer of 200 or 404 is billed, so a number is looked up only if it is shaped like a licence number, only once, and never again for the same
 *    driver: closing the browser, opening another device, sending the application or a reviewer opening it does not ask again.
 *  - Nothing blocks the driver while the provider is slow or down: the check stays "pending" and is asked again in the background.
 *  - Limits: a few new numbers per driver per day, and a monthly cap on billed lookups (LICENCE_DAILY_PER_DRIVER, LICENCE_MONTHLY_BUDGET).
 * LICENCE_PROVIDER = off (the default: nothing is checked, nothing blocks) | stub | qoreid.
 */
@Injectable()
export class LicenceCheckService {
  private readonly log = new Logger(LicenceCheckService.name);
  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(LICENCE_VERIFIER) private readonly verifier: LicenceVerifier | null) {}

  get enabled(): boolean { return this.verifier !== null; }

  /** A keyed hash, so the table never holds the number itself once a check has settled. */
  private hash(normalised: string): string {
    return createHmac('sha256', process.env.IDENTITY_HASH_KEY || process.env.JWT_SECRET || 'development-only').update(`drivers_licence:${normalised}`).digest('hex');
  }

  /**
   * The answer for this driver and number, asking the provider if it has never been asked.
   * `waitMs`: how long to wait for the provider before answering "pending" (the lookup carries on in the background).
   * `staff`: a person pressed "check again": the daily limit does not apply, and an earlier answer is asked again (and billed again).
   */
  async check(driverId: string, rawNumber: string, opts: { waitMs?: number; staff?: boolean } = {}): Promise<CheckView> {
    if (!this.verifier) return GONE;
    const number = normaliseIdentifier('drivers_licence', rawNumber);
    if (!licenceFormatOk(number)) return { ...GONE, status: 'invalid_format' };
    const hash = this.hash(number);

    let row = await this.find(driverId, hash);
    if (!row) {
      if (!opts.staff) await this.enforceDailyLimit(driverId);
      await this.pool.query(
        `INSERT INTO identity_checks (driver_id, kind, number_hash, number_last4, pending_number, provider) VALUES ($1, 'drivers_licence', $2, $3, $4, $5)
         ON CONFLICT (driver_id, kind, number_hash) DO NOTHING`,
        [driverId, hash, number.slice(-4), number, this.verifier.name],
      );
      row = await this.find(driverId, hash);
    } else if (opts.staff && row.status !== 'pending') {
      await this.pool.query(
        `UPDATE identity_checks SET status = 'pending', pending_number = $2, attempts = 0, next_attempt_at = NULL, last_note = 'asked again by staff', updated_at = now() WHERE id = $1`,
        [row.id, number],
      );
      row = await this.find(driverId, hash);
    }
    if (!row) return GONE;
    if (row.status !== 'pending') return this.view(row);

    const work = this.attempt(row.id, driverId, number).catch((e) => { this.log.error(`licence check failed to run: ${e instanceof Error ? e.name : 'error'}`); });
    if (!opts.waitMs) { await work; return this.view((await this.find(driverId, hash)) ?? row); }
    await Promise.race([work, new Promise((r) => setTimeout(r, opts.waitMs))]);
    return this.view((await this.find(driverId, hash)) ?? row);
  }

  /** What is already known about this number for this driver. Never asks the provider. */
  async known(driverId: string, rawNumber: string): Promise<CheckView | null> {
    if (!this.verifier) return null;
    const number = normaliseIdentifier('drivers_licence', rawNumber);
    if (!licenceFormatOk(number)) return null;
    const row = await this.find(driverId, this.hash(number));
    return row ? this.view(row) : null;
  }

  /** Everything known for a driver (for the form to show ticks without asking anyone). Never asks the provider. */
  async forDriver(driverId: string): Promise<CheckView[]> {
    const { rows } = await this.pool.query(`SELECT * FROM identity_checks WHERE driver_id = $1 AND kind = 'drivers_licence' ORDER BY updated_at DESC LIMIT 10`, [driverId]);
    return rows.map((r) => this.view(r));
  }

  /**
   * For the admin inspection page only (21 Oct 2026). Asks the provider now and hands back its answer as it came, including the record's name, so an
   * administrator can see what QoreID really returns. Stores nothing, and changes no driver's application. Billed like any lookup.
   */
  async inspect(rawNumber: string, fullName: string): Promise<{ status: 'off' | 'invalid_format' | 'answered'; lookup: LicenceLookup | null; httpStatus: number | null; body: string | null; photo?: string | null; provider: string | null; checkedAt: string }> {
    const checkedAt = new Date().toISOString();
    if (!this.verifier) return { status: 'off', lookup: null, httpStatus: null, body: null, provider: null, checkedAt };
    const number = normaliseIdentifier('drivers_licence', rawNumber);
    if (!licenceFormatOk(number)) return { status: 'invalid_format', lookup: null, httpStatus: null, body: null, provider: this.verifier.name, checkedAt };
    const input = { number, ...splitName(fullName) };
    try {
      if (this.verifier.lookupDetailed) return { status: 'answered', ...(await this.verifier.lookupDetailed(input)), provider: this.verifier.name, checkedAt };
      return { status: 'answered', lookup: await this.verifier.lookup(input), httpStatus: null, body: null, provider: this.verifier.name, checkedAt };
    } catch {
      return { status: 'answered', lookup: { outcome: 'unavailable', note: 'the lookup threw an error' }, httpStatus: null, body: null, provider: this.verifier.name, checkedAt };
    }
  }

  /** For the admin inspection page only: asks the provider about a NIN now, answered as it came. Stores nothing, changes nothing. Billed. */
  async inspectNin(nin: string, fullName: string): Promise<{ status: 'off' | 'unsupported' | 'invalid_format' | 'answered'; result: NinInspection | null; provider: string | null; checkedAt: string }> {
    const checkedAt = new Date().toISOString();
    if (!this.verifier) return { status: 'off', result: null, provider: null, checkedAt };
    if (!this.verifier.inspectNin) return { status: 'unsupported', result: null, provider: this.verifier.name, checkedAt };
    const digits = nin.replace(/\D/g, '');
    if (!/^\d{11}$/.test(digits)) return { status: 'invalid_format', result: null, provider: this.verifier.name, checkedAt };
    return { status: 'answered', result: await this.verifier.inspectNin({ nin: digits, ...splitName(fullName) }), provider: this.verifier.name, checkedAt };
  }

  /**
   * Keeps the answer of an inspection-page run, so the application page shows the licence as verified (or not found). Only a real answer is kept (found or
   * not found): a provider that was down is not, and nothing here schedules another look-up. Never asks the provider.
   */
  async recordInspection(driverId: string, rawNumber: string, fullName: string, lookup: LicenceLookup): Promise<void> {
    if (!this.verifier || (lookup.outcome !== 'found' && lookup.outcome !== 'not_found')) return;
    const number = normaliseIdentifier('drivers_licence', rawNumber);
    if (!licenceFormatOk(number)) return;
    const hash = this.hash(number);
    await this.pool.query(
      `INSERT INTO identity_checks (driver_id, kind, number_hash, number_last4, pending_number, provider, attempts) VALUES ($1, 'drivers_licence', $2, $3, NULL, $4, 1)
       ON CONFLICT (driver_id, kind, number_hash) DO NOTHING`,
      [driverId, hash, number.slice(-4), this.verifier.name],
    );
    const row = await this.find(driverId, hash);
    if (row) await this.settle(row.id, Number(row.attempts) || 1, lookup, fullName);
  }

  /** What was kept from earlier checks of this number, for the inspection page. Never asks the provider. */
  async stored(driverId: string, rawNumber: string) {
    if (!this.verifier) return null;
    const number = normaliseIdentifier('drivers_licence', rawNumber);
    if (!licenceFormatOk(number)) return null;
    const row = await this.find(driverId, this.hash(number));
    if (!row) return null;
    return { ...this.view(row), provider: row.provider as string, providerReference: (row.provider_reference as string | null) ?? null, lastNote: (row.last_note as string | null) ?? null };
  }

  // ------------------------------------------------------------------ the lookup itself

  private async attempt(id: string, driverId: string, number: string): Promise<void> {
    // Only one caller wins the right to ask: the winner holds the row for a while, and everyone else just reads the answer.
    const claim = await this.pool.query(
      `UPDATE identity_checks SET attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => $2), updated_at = now()
        WHERE id = $1 AND status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= now()) RETURNING attempts`,
      [id, LEASE_SECONDS],
    );
    if (!claim.rowCount) return;
    const attempts = claim.rows[0].attempts as number;

    const budget = setting('LICENCE_MONTHLY_BUDGET', 5000);
    const spent = (await this.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE billed AND created_at >= date_trunc('month', now())`)).rows[0].n as number;
    if (budget > 0 && spent >= budget) {
      this.log.error(`monthly limit of ${budget} licence lookups reached: checks wait until next month or until the limit is raised`);
      await this.pool.query(`UPDATE identity_checks SET next_attempt_at = now() + interval '1 hour', attempts = attempts - 1, last_note = 'monthly limit reached', updated_at = now() WHERE id = $1`, [id]);
      return;
    }

    const full = ((await this.pool.query(`SELECT full_name FROM users WHERE id = $1`, [driverId])).rows[0]?.full_name as string | undefined) ?? '';
    const name = splitName(full);
    let result: LicenceLookup;
    try { result = await this.verifier!.lookup({ number, ...name }); }
    catch { result = { outcome: 'unavailable', note: 'lookup threw' }; }
    await this.settle(id, attempts, result, full);
  }

  private async settle(id: string, attempts: number, r: LicenceLookup, typedName: string): Promise<void> {
    if (r.outcome === 'found') {
      await this.pool.query(
        `UPDATE identity_checks SET status = 'verified', name_match = $2, record_expiry = $3, record_dob = $4, provider_reference = $5, billed = true, checked_at = now(),
                next_attempt_at = NULL, pending_number = NULL, last_note = NULL, updated_at = now() WHERE id = $1`,
        [id, matchNames(typedName, r.record), r.record.expiryDate, r.record.birthdate, r.reference],
      );
    } else if (r.outcome === 'not_found') {
      await this.pool.query(
        `UPDATE identity_checks SET status = 'not_found', provider_reference = $2, billed = true, checked_at = now(), next_attempt_at = NULL, pending_number = NULL, last_note = NULL, updated_at = now() WHERE id = $1`,
        [id, r.reference],
      );
    } else if (r.outcome === 'rejected') {
      await this.pool.query(
        `UPDATE identity_checks SET status = 'error', checked_at = now(), next_attempt_at = NULL, pending_number = NULL, last_note = $2, updated_at = now() WHERE id = $1`, [id, r.note.slice(0, 200)]);
    } else if (attempts > RETRY_MINUTES.length) {
      await this.pool.query(
        `UPDATE identity_checks SET status = 'error', checked_at = now(), next_attempt_at = NULL, pending_number = NULL, last_note = $2, updated_at = now() WHERE id = $1`,
        [id, `gave up after ${attempts} tries: ${r.note}`.slice(0, 200)]);
    } else {
      await this.pool.query(
        `UPDATE identity_checks SET next_attempt_at = now() + make_interval(mins => $2), last_note = $3, updated_at = now() WHERE id = $1`,
        [id, RETRY_MINUTES[attempts - 1] ?? RETRY_MINUTES[RETRY_MINUTES.length - 1], r.note.slice(0, 200)]);
    }
  }

  /** Asks again for every check that was left waiting, so a provider that was down settles by itself. Failures here are free; answers are billed once. */
  @Interval(60_000)
  async retryDue(): Promise<number> {
    if (!this.verifier) return 0;
    const lock = await this.pool.connect();
    try {
      if (!(await lock.query(`SELECT pg_try_advisory_lock(727003) AS ok`)).rows[0].ok) return 0;
      try {
        const { rows } = await this.pool.query(
          `SELECT id, driver_id, pending_number FROM identity_checks WHERE status = 'pending' AND pending_number IS NOT NULL AND (next_attempt_at IS NULL OR next_attempt_at <= now())
            ORDER BY next_attempt_at NULLS FIRST LIMIT 20`,
        );
        for (const r of rows) await this.attempt(r.id, r.driver_id, r.pending_number).catch(() => undefined);
        return rows.length;
      } finally { await lock.query(`SELECT pg_advisory_unlock(727003)`); }
    } finally { lock.release(); }
  }

  // ------------------------------------------------------------------ helpers

  private async enforceDailyLimit(driverId: string): Promise<void> {
    const cap = setting('LICENCE_DAILY_PER_DRIVER', 5);
    if (cap <= 0) return;
    const n = (await this.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE driver_id = $1 AND created_at > now() - interval '1 day'`, [driverId])).rows[0].n as number;
    if (n >= cap) throw new HttpException({ code: 'licence_check_limit', message: 'You have checked several licence numbers today. Please try again tomorrow, or contact support.' }, HttpStatus.TOO_MANY_REQUESTS);
  }

  private async find(driverId: string, hash: string) {
    return (await this.pool.query(`SELECT * FROM identity_checks WHERE driver_id = $1 AND kind = 'drivers_licence' AND number_hash = $2`, [driverId, hash])).rows[0] as Record<string, any> | undefined;
  }

  private view(r: Record<string, any>): CheckView {
    const d = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
    return {
      status: r.status, last4: r.number_last4, nameMatch: r.name_match ?? null, expiry: d(r.record_expiry), birthdate: d(r.record_dob),
      checkedAt: r.checked_at ? new Date(r.checked_at).toISOString() : null, attempts: r.attempts,
    };
  }
}
