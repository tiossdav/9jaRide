import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { OTP_SENDER, OtpChannel, OtpSender, TEST_OTP_CODE, otpCodeLength, otpTestMode } from './auth.types';
import { otpSettings } from './otp.config';
import { normalisePhone } from './phone';
import { reviewSignIn } from './review-sign-in';
import { TermiiError } from './termii.sender';

export interface OtpRequested { phone: string; expiresInSeconds: number; codeLength: number; testMode: boolean; resendAfterSeconds: number }

@Injectable()
export class OtpService {
  private readonly log = new Logger(OtpService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Inject(OTP_SENDER) private readonly sender: OtpSender) {
    if (otpTestMode()) {
      // A fixed code lets anyone in. Fine on a test machine; never on a live service unless someone chose it on purpose.
      if (process.env.NODE_ENV === 'production' && process.env.OTP_ALLOW_TEST_IN_PRODUCTION !== 'true') {
        throw new Error('OTP_MODE is "test" (fixed code 0000) in production. Connect an SMS provider and set OTP_MODE=live.');
      }
      this.log.warn(`OTP test mode is ON: every sign-in code is ${TEST_OTP_CODE}. Set OTP_MODE=live once an SMS provider is connected.`);
    } else {
      const review = reviewSignIn(otpCodeLength());
      if (review.codes.size) this.log.warn(`App store reviewer sign-in is ON for ${review.codes.size} number(s). Remove REVIEW_SIGN_IN once the stores have approved the apps.`);
      for (const r of review.rejected) this.log.error(`REVIEW_SIGN_IN: ignored ${r}: use 080XXXXXXXX:CODE with a ${otpCodeLength()}-digit code that is not an easy guess`);
    }
  }

  /** The fixed code for an app store reviewer's number, or null. Never in test mode, where every number already uses the test code. */
  private reviewCode(phone: string): string | null {
    return otpTestMode() ? null : reviewSignIn(otpCodeLength()).codes.get(phone) ?? null;
  }

  private hash(phone: string, code: string): string {
    return createHmac('sha256', process.env.JWT_SECRET ?? '').update(`${phone}:${code}`).digest('hex');
  }

  private async count(db: PoolClient, column: 'phone' | 'ip', value: string, seconds: number): Promise<number> {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM otp_challenges WHERE ${column} = $1 AND created_at > now() - make_interval(secs => $2)`,
      [value, seconds],
    );
    return rows[0].n;
  }

  private tooMany(message: string, code: string, retryAfterSeconds?: number): HttpException {
    return new HttpException({ message, code, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) }, HttpStatus.TOO_MANY_REQUESTS);
  }

  /**
   * Checks the limits and records the new code in ONE step, with the number locked, so two requests at the same moment (a double tap, two devices)
   * cannot both pass: the second one finds the first and is told to wait. Only after this commits is anything sent, so a refused request costs nothing.
   * Every code counts for the number whatever it goes by (text or email), so changing channel does not get round a limit.
   */
  private async reserve(phone: string, hash: string, channel: OtpChannel, ip: string | null, limited: boolean): Promise<string> {
    const s = otpSettings();
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`otp:${phone}`]);
      if (limited) {
        if (s.cooldownSeconds > 0) {
          const last = (await db.query(`SELECT extract(epoch FROM now() - max(created_at))::float AS ago FROM otp_challenges WHERE phone = $1`, [phone])).rows[0].ago as number | null;
          if (last !== null && last < s.cooldownSeconds) {
            const wait = Math.ceil(s.cooldownSeconds - last);
            throw this.tooMany(`wait ${wait} seconds before asking for another code`, 'otp_cooldown', wait);
          }
        }
        if ((await this.count(db, 'phone', phone, 900)) >= s.per15Min || (await this.count(db, 'phone', phone, 3600)) >= s.perHour || (await this.count(db, 'phone', phone, 86400)) >= s.perDay
          || (ip !== null && (await this.count(db, 'ip', ip, 3600)) >= s.ipPerHour)) {
          throw this.tooMany('too many code requests, try again later', 'otp_limit');
        }
      }
      // Only the newest code is valid.
      await db.query(`UPDATE otp_challenges SET consumed_at = now() WHERE phone = $1 AND consumed_at IS NULL`, [phone]);
      const { rows } = await db.query(
        `INSERT INTO otp_challenges (phone, code_hash, channel, ip, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5)) RETURNING id`,
        [phone, hash, channel, ip, s.ttlSeconds],
      );
      await db.query('COMMIT');
      return rows[0].id as string;
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      db.release();
    }
  }

  /**
   * Send a code, by text, or by email to `email` (the address already on the account: the caller looks it up, this never takes an address from the
   * request). The answer to a text request is identical whether or not the number has an account, so it cannot be used to discover who is registered.
   * Returns the normalised phone for the follow-up verify call.
   */
  async request(rawPhone: string, channel: OtpChannel, ip: string | null, email?: string): Promise<OtpRequested> {
    const phone = normalisePhone(rawPhone);
    if (!phone) throw new BadRequestException('enter a valid Nigerian mobile number');
    const s = otpSettings();
    // Never fall back to text when email was chosen: say plainly that email is not available.
    if (channel === 'email' && (!email || (!otpTestMode() && this.sender.emailAvailable?.() === false))) {
      throw new ServiceUnavailableException({ message: 'codes by email are not available right now, ask for a text message instead', code: 'email_code_unavailable' });
    }

    const review = this.reviewCode(phone);
    const code = otpTestMode() ? TEST_OTP_CODE : review ?? String(randomInt(0, 1_000_000)).padStart(6, '0');
    // Testers ask for codes constantly, so the request limits only apply to real codes. Wrong guesses stay limited.
    const id = await this.reserve(phone, this.hash(phone, code), channel, ip, !otpTestMode());
    try {
      // A reviewer's code is fixed and known to them: nothing is sent (the number may not even exist), and no message is paid for.
      if (review) this.log.log(`app store reviewer code issued for ${phone.slice(0, 7)}…`);
      else await this.sender.send(phone, code, channel, email);
    } catch (e) {
      // Not retried here: a timeout may still have delivered (and billed) the message, so a second send could pay twice. The person can ask again
      // after the cooldown. The failed code is dead, and it still counts toward the limits.
      await this.pool.query(`UPDATE otp_challenges SET consumed_at = now() WHERE id = $1`, [id]);
      this.log.error(`sending code failed: ${e instanceof TermiiError ? e.message : String(e).slice(0, 200)}`);
      // Termii says the number itself is wrong: tell the person, so they fix it instead of waiting for a text that will not come.
      if (e instanceof TermiiError && e.failure === 'invalid_number' && channel === 'sms') throw new BadRequestException('that phone number cannot receive a code, check it and try again');
      throw new ServiceUnavailableException('could not send the code, try again');
    }
    return { phone, expiresInSeconds: s.ttlSeconds, codeLength: otpCodeLength(), testMode: otpTestMode(), resendAfterSeconds: otpTestMode() ? 0 : s.cooldownSeconds };
  }

  /** Check a code. A code works once, and only OTP_MAX_ATTEMPTS wrong guesses are allowed per code. Returns the phone. */
  async verify(rawPhone: string, code: string): Promise<string> {
    const phone = normalisePhone(rawPhone);
    const fail = () => new UnauthorizedException('invalid or expired code');
    if (!phone) throw fail();

    const latest = await this.pool.query(
      `SELECT id FROM otp_challenges WHERE phone = $1 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
      [phone],
    );
    if (!latest.rows[0]) throw fail();
    const id = latest.rows[0].id as string;

    // Count the attempt first and atomically, so parallel guesses cannot exceed the limit.
    const attempt = await this.pool.query(
      `UPDATE otp_challenges SET attempts = attempts + 1
        WHERE id = $1 AND consumed_at IS NULL AND attempts < $2 AND expires_at > now() RETURNING code_hash`,
      [id, otpSettings().maxAttempts],
    );
    if (!attempt.rows[0]) throw fail();

    const expected = Buffer.from(attempt.rows[0].code_hash, 'hex');
    const given = Buffer.from(this.hash(phone, code), 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw fail();

    // Single use even if the right code is submitted twice at the same moment.
    const used = await this.pool.query(`UPDATE otp_challenges SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL`, [id]);
    if (!used.rowCount) throw fail();
    return phone;
  }
}
