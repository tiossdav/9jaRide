import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { SecurityEventsService } from '../security/security-events.service';
import { DUMMY_HASH, checkPassword, hashPassword } from './auth.service';
import { Principal, Role, SessionDevice, TokenPair } from './auth.types';
import { OtpService } from './otp.service';
import { passwordProblem } from './password-policy';
import { normalisePhone } from './phone';
import { TokensService } from './tokens.service';

const LOCK = { failures: 5, minutes: 15 };
const SAME_FAILURE = 'wrong phone number or password';

/**
 * A rider's or driver's own password, added AFTER a first successful sign-in with a code.
 *
 *  - The code is still how an account is recovered (reset) and how a phone the account has not used before is confirmed. A password alone signs in only on a
 *    phone that has already passed a code check for this account (device "trust"); anywhere else it answers "otp_required" and the app asks for a code.
 *  - The phone's id is only used to recognise such a phone. It is never what proves who is calling: the password always has to be right too.
 *  - Failures all read the same, an account with no password included, and five wrong passwords lock the account for fifteen minutes (a code still works).
 */
@Injectable()
export class UserPasswordService {
  private readonly log = new Logger(UserPasswordService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly tokens: TokensService, private readonly otp: OtpService, @Optional() private readonly security?: SecurityEventsService) {}

  /** The first password, chosen while signed in. After that it is changed with the current one (see change). */
  async set(me: Principal, password: string): Promise<void> {
    const row = (await this.pool.query(`SELECT phone, password_hash FROM users WHERE id = $1`, [me.id])).rows[0];
    if (!row) throw new UnauthorizedException('invalid or expired token');
    if (row.password_hash) throw new ConflictException({ code: 'password_exists', message: 'You already have a password. Change it with your current one.' });
    this.check(password, row.phone);
    await this.pool.query(`UPDATE users SET password_hash = $2, password_set_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1`, [me.id, await hashPassword(password)]);
  }

  /** Change the password with the current one. Every other phone is signed out and must confirm itself with a code again. */
  async change(me: Principal, current: string, next: string): Promise<void> {
    const row = (await this.pool.query(`SELECT phone, password_hash FROM users WHERE id = $1`, [me.id])).rows[0];
    if (!row?.password_hash) throw new BadRequestException({ code: 'no_password', message: 'You have no password yet. Choose one first.' });
    if (!(await checkPassword(current, row.password_hash))) throw new UnauthorizedException('the current password is wrong');
    if (next === current) throw new BadRequestException('the new password must be different from the current one');
    this.check(next, row.phone);
    await this.pool.query(`UPDATE users SET password_hash = $2, password_set_at = now() WHERE id = $1`, [me.id, await hashPassword(next)]);
    await this.tokens.revokeOthers('user', me.id, me.familyId);
  }

  /** Sign in with the phone number and password. See the class note for the rules. */
  async login(rawPhone: string, password: string, device: SessionDevice): Promise<{ tokens: TokenPair; role: Role }> {
    const phone = normalisePhone(rawPhone);
    const row = phone ? (await this.pool.query(`SELECT id, role, status, password_hash, locked_until > now() AS locked FROM users WHERE phone = $1`, [phone])).rows[0] : undefined;
    const ok = await checkPassword(password, row?.password_hash ?? DUMMY_HASH); // always one comparison, so timing does not show which numbers have a password
    if (!row?.password_hash) throw new UnauthorizedException(SAME_FAILURE);
    if (row.locked) throw new HttpException({ message: 'too many wrong attempts. Try again later, or sign in with a code.', code: 'password_locked' }, HttpStatus.TOO_MANY_REQUESTS);
    if (!ok) {
      await this.pool.query(
        `UPDATE users
            SET failed_logins = (CASE WHEN locked_until <= now() THEN 0 ELSE failed_logins END) + 1,
                locked_until = CASE WHEN (CASE WHEN locked_until <= now() THEN 0 ELSE failed_logins END) + 1 >= $2 THEN now() + make_interval(mins => $3)
                                    WHEN locked_until <= now() THEN NULL ELSE locked_until END
          WHERE id = $1`,
        [row.id, LOCK.failures, LOCK.minutes],
      );
      void this.security?.countRepeats(`pw-fail:${row.id}`, LOCK.minutes * 60, LOCK.failures, { kind: 'password_locked', severity: 'warn', response: 'throttle', subjectKind: 'user', subjectId: row.id, ip: device.ip ?? null });
      throw new UnauthorizedException(SAME_FAILURE);
    }
    if (row.status !== 'active') throw new ForbiddenException('this account is suspended');
    if (!(await this.tokens.isTrustedDevice(row.id, device.deviceId))) {
      // right password, but not from a phone this account has confirmed with a code: the code is needed once on this phone
      void this.security?.recordOnce(`pw-newdev:${row.id}:${device.deviceId ?? 'none'}`, 3600, { kind: 'password_on_new_phone', severity: 'info', response: 'challenge', subjectKind: 'user', subjectId: row.id, ip: device.ip ?? null });
      throw new ForbiddenException({ code: 'otp_required', message: 'For your security, confirm this phone with a code first.' });
    }
    await this.pool.query(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [row.id]);
    void this.security?.afterUserSignIn(row.id, device.ip ?? null);
    return { tokens: await this.tokens.startSession({ id: row.id, kind: 'user', role: row.role }, undefined, { ...device, trusted: true }), role: row.role };
  }

  /** Forgotten password: a fresh code proves the phone, the new password replaces the old, and every other phone is signed out. */
  async reset(rawPhone: string, code: string, next: string, device: SessionDevice): Promise<{ tokens: TokenPair; role: Role }> {
    const phone = await this.otp.verify(rawPhone, code);
    const row = (await this.pool.query(`SELECT id, role, status FROM users WHERE phone = $1`, [phone])).rows[0];
    if (!row) throw new BadRequestException({ code: 'no_account', message: 'There is no account for that number.' });
    if (row.status !== 'active') throw new ForbiddenException('this account is suspended');
    this.check(next, phone);
    await this.pool.query(`UPDATE users SET password_hash = $2, password_set_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1`, [row.id, await hashPassword(next)]);
    await this.tokens.revokeAll('user', row.id);
    return { tokens: await this.tokens.startSession({ id: row.id, kind: 'user', role: row.role }, undefined, { ...device, trusted: true }), role: row.role };
  }

  private check(password: string, phone: string | null): void {
    const problem = passwordProblem(password, phone);
    if (problem) throw new BadRequestException({ code: 'weak_password', message: problem });
  }
}
