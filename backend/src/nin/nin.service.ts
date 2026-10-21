import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { createHash } from 'crypto';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { PG_POOL, REDIS } from '../common/infra.module';
import { VERIFY_MESSAGES } from '../common/verification-messages';
import { NIN_VERIFIER, NinResult, NinVerifier } from './nin.verifier';

/** How long a settled answer (verified, or failed) is reused, so a repeated send does not ask the provider again. */
const REUSE_SECONDS = 15 * 60;

/** Runs NIN checks and keeps their outcome on the application. */
@Injectable()
export class NinService {
  private readonly log = new Logger(NinService.name);
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(NIN_VERIFIER) private readonly verifier: NinVerifier,
    @Optional() @Inject(REDIS) private readonly redis?: Redis,
  ) {}

  /** Check a NIN now. Does not save anything. A provider that is down counts as pending, never as a pass. */
  async check(input: { nin: string; fullName: string; dateOfBirth?: string | null }): Promise<NinResult> {
    try {
      return await this.verifier.verify(input);
    } catch (e) {
      this.log.error(`NIN check failed to run (${this.verifier.name}): ${e}`);
      return { status: 'pending', reason: VERIFY_MESSAGES.unavailable };
    }
  }

  /**
   * The same as check(), but a settled answer for exactly the same person and details is reused for a few minutes: a provider may charge for every
   * look-up, and a driver who sends twice (a double tap, a lost answer, a fix to another field) must not pay for the same question twice.
   * Never reused for "pending" (it is meant to be asked again), and never needed if the cache is down.
   */
  async checkOnce(driverId: string, input: { nin: string; fullName: string; dateOfBirth?: string | null }): Promise<NinResult> {
    const key = 'nin:check:' + createHash('sha256').update([driverId, input.nin, input.dateOfBirth ?? '', input.fullName.trim().toLowerCase()].join('|')).digest('hex');
    try {
      const hit = await this.redis?.get(key);
      if (hit) return JSON.parse(hit) as NinResult;
    } catch { /* the cache being down only means asking again */ }
    const result = await this.check(input);
    if (result.status !== 'pending') await this.redis?.set(key, JSON.stringify(result), 'EX', REUSE_SECONDS).catch(() => undefined);
    return result;
  }

  async record(applicationId: string, r: NinResult): Promise<void> {
    await this.pool.query(
      `UPDATE driver_applications SET nin_status = $2, nin_reason = $3, nin_reference = COALESCE($4, nin_reference), nin_checked_at = now() WHERE id = $1`,
      [applicationId, r.status, r.reason ?? null, r.reference ?? null],
    );
  }

  /** Asks again for every check that was left pending, so a slow provider settles without anyone doing anything. */
  @Interval(60_000)
  async recheckPending(): Promise<number> {
    if (this.verifier.name === 'not-connected') return 0; // nothing to ask: staff confirm these by hand
    // one instance at a time: skip this round if another is already asking the provider
    const lock = await this.pool.connect();
    try {
      if (!(await lock.query(`SELECT pg_try_advisory_lock(727002) AS ok`)).rows[0].ok) return 0;
      try { return await this.recheckLocked(); } finally { await lock.query(`SELECT pg_advisory_unlock(727002)`); }
    } finally { lock.release(); }
  }

  private async recheckLocked(): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT a.id, a.nin, a.date_of_birth, u.full_name FROM driver_applications a JOIN users u ON u.id = a.driver_id
        WHERE a.nin_status = 'pending' AND a.status IN ('SUBMITTED', 'CHANGES_REQUESTED') ORDER BY a.nin_checked_at LIMIT 20`,
    );
    for (const a of rows) await this.record(a.id, await this.check({ nin: a.nin, fullName: a.full_name, dateOfBirth: a.date_of_birth }));
    return rows.length;
  }
}
