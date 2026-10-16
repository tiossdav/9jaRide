import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { OTP_SENDER, OtpSender, TEST_OTP_CODE, otpCodeLength, otpTestMode } from './auth.types';
import { otpSettings } from './otp.config';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface EmailCodeSent { email: string; expiresInSeconds: number; codeLength: number; testMode: boolean; resendAfterSeconds: number }

/**
 * Proves a driver owns the email address they typed, with a one-time code sent to it, before their application can be sent.
 *
 *  - A code belongs to ONE account and ONE address (both are part of what is hashed), works once, expires, and allows OTP_MAX_ATTEMPTS wrong guesses.
 *  - Only the newest code for an account works. Asking again kills the older ones.
 *  - Requests are limited per account (a gap between two, and per 15 minutes / hour / day) and per source address, using the same settings as sign-in codes.
 *    The limits are checked and the code recorded in one locked step, so two requests at the same moment cannot both pass.
 *  - Nothing is sent for a refused request, and the code never appears in an answer, a log line or an error message.
 *  - Changing the address leaves the earlier proof behind: `isVerified` only says yes for the exact address that was proved.
 * Phone sign-in codes are not touched by any of this.
 */
@Injectable()
export class EmailVerificationService {
  private readonly log = new Logger(EmailVerificationService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(OTP_SENDER) private readonly sender: OtpSender) {}

  static normalise(raw: string): string {
    const email = (raw ?? '').trim().toLowerCase();
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) throw new BadRequestException({ code: 'invalid_email', message: 'enter a valid email address' });
    return email;
  }

  private hash(userId: string, email: string, code: string): string {
    return createHmac('sha256', process.env.JWT_SECRET ?? '').update(`email:${userId}:${email}:${code}`).digest('hex');
  }

  private tooMany(message: string, code: string, retryAfterSeconds?: number): HttpException {
    return new HttpException({ message, code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) }, HttpStatus.TOO_MANY_REQUESTS);
  }

  private async count(db: PoolClient, column: 'user_id' | 'ip', value: string, seconds: number): Promise<number> {
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM email_verifications WHERE ${column} = $1 AND created_at > now() - make_interval(secs => $2)`, [value, seconds]);
    return rows[0].n;
  }

  /** Whether `email` is the address this account has proved it owns. The one check the application relies on. */
  async isVerified(userId: string, rawEmail: string, db: Pick<Pool, 'query'> = this.pool): Promise<boolean> {
    const email = (rawEmail ?? '').trim().toLowerCase();
    return !!(await db.query(`SELECT 1 FROM verified_emails WHERE user_id = $1 AND email = $2`, [userId, email])).rowCount;
  }

  /** The address this account has verified (null when none), so a form can show it as done when it is unchanged. */
  async status(userId: string): Promise<{ verifiedEmail: string | null; verifiedAt: Date | null }> {
    const r = (await this.pool.query(`SELECT email, verified_at FROM verified_emails WHERE user_id = $1`, [userId])).rows[0];
    return { verifiedEmail: r?.email ?? null, verifiedAt: r?.verified_at ?? null };
  }

  /** Sends a code to `rawEmail`, for this account. */
  async request(userId: string, rawEmail: string, ip: string | null): Promise<EmailCodeSent> {
    const email = EmailVerificationService.normalise(rawEmail);
    const s = otpSettings();
    if (!otpTestMode() && this.sender.emailAvailable?.() === false) {
      throw new ServiceUnavailableException({ message: 'codes by email are not available right now, try again later', code: 'email_code_unavailable' });
    }
    if (await this.isVerified(userId, email)) return { email, expiresInSeconds: 0, codeLength: otpCodeLength(), testMode: otpTestMode(), resendAfterSeconds: 0 };

    const code = otpTestMode() ? TEST_OTP_CODE : String(randomInt(0, 1_000_000)).padStart(6, '0');
    const limited = !otpTestMode(); // testers ask for codes constantly; wrong guesses stay limited either way
    const db = await this.pool.connect();
    let id: string;
    try {
      await db.query('BEGIN');
      await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`emailcode:${userId}`]);
      if (limited) {
        if (s.cooldownSeconds > 0) {
          const ago = (await db.query(`SELECT extract(epoch FROM now() - max(created_at))::float AS ago FROM email_verifications WHERE user_id = $1`, [userId])).rows[0].ago as number | null;
          if (ago !== null && ago < s.cooldownSeconds) {
            const wait = Math.ceil(s.cooldownSeconds - ago);
            throw this.tooMany(`wait ${wait} seconds before asking for another code`, 'email_code_cooldown', wait);
          }
        }
        if ((await this.count(db, 'user_id', userId, 900)) >= s.per15Min || (await this.count(db, 'user_id', userId, 3600)) >= s.perHour || (await this.count(db, 'user_id', userId, 86400)) >= s.perDay
          || (ip !== null && (await this.count(db, 'ip', ip, 3600)) >= s.ipPerHour)) {
          throw this.tooMany('too many code requests, try again later', 'email_code_limit');
        }
      }
      await db.query(`UPDATE email_verifications SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, [userId]);
      id = (await db.query(
        `INSERT INTO email_verifications (user_id, email, code_hash, ip, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5)) RETURNING id`,
        [userId, email, this.hash(userId, email, code), ip, s.ttlSeconds],
      )).rows[0].id;
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      db.release();
    }

    try {
      // the phone is not used for an email code
      await this.sender.send('', code, 'email', email);
    } catch (e) {
      // not retried: a timeout may still have delivered (and billed) the message. The failed code is dead and still counts toward the limits.
      await this.pool.query(`UPDATE email_verifications SET consumed_at = now() WHERE id = $1`, [id]);
      this.log.error(`sending an email code failed: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`);
      throw new ServiceUnavailableException({ message: 'we could not send the code to that address. Check it and try again', code: 'email_code_not_sent' });
    }
    return { email, expiresInSeconds: s.ttlSeconds, codeLength: otpCodeLength(), testMode: otpTestMode(), resendAfterSeconds: otpTestMode() ? 0 : s.cooldownSeconds };
  }

  /** Checks a code for this account and address. On success the address is saved as verified (and on the account), replacing any earlier one. */
  async verify(userId: string, rawEmail: string, code: string): Promise<{ email: string; verifiedAt: Date }> {
    const email = EmailVerificationService.normalise(rawEmail);
    // 400, not 401: the apps read 401 as "your sign-in ended", and a wrong code must not sign anyone out
    const wrong = () => new BadRequestException({ message: 'that code is wrong or has expired. Ask for a new one', code: 'email_code_invalid' });

    const latest = (await this.pool.query(
      `SELECT id, email FROM email_verifications WHERE user_id = $1 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [userId],
    )).rows[0];
    // a code asked for another address is not valid for this one
    if (!latest || latest.email !== email) throw wrong();

    // count the attempt first and atomically, so parallel guesses cannot exceed the limit
    const attempt = await this.pool.query(
      `UPDATE email_verifications SET attempts = attempts + 1 WHERE id = $1 AND consumed_at IS NULL AND attempts < $2 AND expires_at > now() RETURNING code_hash`,
      [latest.id, otpSettings().maxAttempts],
    );
    if (!attempt.rows[0]) throw this.tooMany('too many wrong codes. Ask for a new one', 'email_code_attempts');
    const expected = Buffer.from(attempt.rows[0].code_hash, 'hex');
    const given = Buffer.from(this.hash(userId, email, String(code ?? '').trim()), 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw wrong();

    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      // single use, even if the right code is sent twice at the same moment
      const used = await db.query(`UPDATE email_verifications SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL`, [latest.id]);
      if (!used.rowCount) throw wrong();
      const v = (await db.query(
        `INSERT INTO verified_emails (user_id, email) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, verified_at = now() RETURNING verified_at`, [userId, email],
      )).rows[0];
      // saved against the driver's account
      await db.query(`UPDATE users SET email = $2 WHERE id = $1`, [userId, email]);
      await db.query('COMMIT');
      return { email, verifiedAt: v.verified_at };
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      db.release();
    }
  }
}
