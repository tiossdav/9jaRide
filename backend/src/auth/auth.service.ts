import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import { Pool } from 'pg';
import { outcomeOf, writeAudit } from '../common/audit';
import { PG_POOL } from '../common/infra.module';
import { MessagesService } from '../messages/messages.service';
import { SecurityEventsService } from '../security/security-events.service';
import { OtpService } from './otp.service';
import { normalisePhone } from './phone';
import { OtpChannel, Principal, Role, SessionDevice, TokenPair } from './auth.types';
import { TokensService } from './tokens.service';
import { STAFF_PASSWORD_MIN, staffPasswordProblem } from './staff-password';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const LOGIN_LOCK = { failures: 5, minutes: 15 };

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [alg, saltHex, hashHex] = stored.split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}
// A real-looking hash to compare against when the email is unknown, so timing does not reveal which emails exist.
export const DUMMY_HASH = `scrypt$${'00'.repeat(16)}$${'00'.repeat(64)}`;

/** What the sign-in routes pass along about the request, for the audit trail only. */
export interface RequestMeta { userAgent?: string | null; requestId?: string | null }

export interface Registration {
  role: 'rider' | 'driver';
  fullName: string;
  email?: string;
}

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly otp: OtpService,
    private readonly tokens: TokensService,
    private readonly messages: MessagesService,
    @Optional() private readonly security?: SecurityEventsService,
  ) {}

  private readonly signupChecks = new Map<string, number[]>();

  /**
   * Ask for a code. For a sign-up the number is checked FIRST: one that already has an account is refused with a plain message and no
   * text is sent (so nobody is charged for, or confused by, a code they cannot use). The check is limited per source address so it
   * cannot be used to list who is registered.
   */
  async requestOtp(phone: string, channel: OtpChannel, ip: string | null, purpose: 'signin' | 'signup' = 'signin') {
    const normal = normalisePhone(phone);
    if (purpose === 'signup') {
      if (!normal) throw new BadRequestException('enter a valid Nigerian mobile number');
      this.limitSignupChecks(ip ?? 'unknown');
      const taken = await this.pool.query(`SELECT 1 FROM users WHERE phone = $1`, [normal]);
      if (taken.rowCount) {
        throw new ConflictException({ message: 'This number already has an account. Please sign in instead.', code: 'phone_registered' });
      }
    }
    if (channel !== 'email') return { ...(await this.askOtp(() => this.otp.request(phone, channel, ip), normal, ip)), sentTo: 'sms' as const, maskedEmail: null };

    // A code by email goes ONLY to the address already saved on that number's account, never to one typed into this request: otherwise anyone could
    // "confirm" a phone number they do not own by giving their own email. So it is for signing in, and a new number has to use a text.
    if (purpose === 'signup') {
      throw new BadRequestException({ message: 'To create an account, the code must be sent to your phone by text.', code: 'email_code_signup' });
    }
    if (!normal) throw new BadRequestException('enter a valid Nigerian mobile number');
    this.limitSignupChecks(ip ?? 'unknown'); // this lookup is limited per source address too, so it cannot list who has an email
    const email = (await this.pool.query(`SELECT email FROM users WHERE phone = $1`, [normal])).rows[0]?.email as string | null | undefined;
    // The same answer whether the number has no account or just no email, so this does not reveal which numbers are registered.
    if (!email) throw new BadRequestException({ message: 'No email address is saved for this number. Ask for a text message instead.', code: 'email_code_unavailable' });
    return { ...(await this.askOtp(() => this.otp.request(phone, 'email', ip, email), normal, ip)), sentTo: 'email' as const, maskedEmail: maskEmail(email) };
  }

  /** Asks for a code. A refusal for asking too often is noted as a security signal (the number is kept only as its last four digits). */
  private async askOtp<T>(ask: () => Promise<T>, phone: string | null, ip: string | null): Promise<T> {
    try {
      return await ask();
    } catch (e) {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.TOO_MANY_REQUESTS) {
        const code = (e.getResponse() as { code?: string })?.code;
        void this.security?.recordOnce(`otp:${ip ?? phone}`, 600, { kind: 'otp_abuse', severity: 'warn', response: 'throttle', subjectKind: ip ? 'ip' : 'phone', subjectId: ip ?? `…${(phone ?? '').slice(-4)}`, ip, details: { limit: code ?? 'too_many', phoneEnds: (phone ?? '').slice(-4) } });
      }
      throw e;
    }
  }

  private limitSignupChecks(who: string): void {
    const now = Date.now();
    const recent = (this.signupChecks.get(who) ?? []).filter((t) => now - t < 600_000);
    if (recent.length >= 20) throw new HttpException('too many attempts, try again later', HttpStatus.TOO_MANY_REQUESTS);
    recent.push(now);
    this.signupChecks.set(who, recent);
    if (this.signupChecks.size > 5000) for (const [k, v] of this.signupChecks) if (!v.some((t) => now - t < 600_000)) this.signupChecks.delete(k);
  }

  /**
   * Sign in with a code. A number with no account gets a 422 carrying a short-lived registration ticket: the code is
   * already spent, so the app finishes sign-up with POST /auth/register instead of asking for a second SMS.
   */
  async verifyOtp(rawPhone: string, code: string, device: SessionDevice = {}): Promise<{ tokens: TokenPair; isNewUser: boolean; role: Role }> {
    const phone = await this.otp.verify(rawPhone, code);
    const found = await this.pool.query(`SELECT id, role, status FROM users WHERE phone = $1`, [phone]);
    if (!found.rows[0]) {
      throw new HttpException(
        { message: 'registration required', code: 'registration_required', registrationTicket: this.tokens.signRegistrationTicket(phone) },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return this.signIn(found.rows[0], false, device);
  }

  /** Finish sign-up for a number that passed the code check. The role is fixed from then on. */
  async register(ticket: string, registration: Registration, device: SessionDevice = {}): Promise<{ tokens: TokenPair; isNewUser: boolean; role: Role }> {
    const phone = this.tokens.verifyRegistrationTicket(ticket);
    let isNewUser = true;
    let user: any;
    try {
      const created = await this.pool.query(
        `INSERT INTO users (phone, full_name, role, email) VALUES ($1, $2, $3, $4) RETURNING id, role, status`,
        [phone, registration.fullName.trim(), registration.role, registration.email?.trim().toLowerCase() || null],
      );
      user = created.rows[0];
      // The sign-up worked: send the welcome message (once, for ever: a retry that reaches the catch below sends nothing).
      await this.messages.welcome({ id: user.id, role: registration.role, fullName: registration.fullName });
    } catch (e: any) {
      if (e?.code !== '23505') throw e;
      // Registered a moment ago (a double tap, or two devices): sign in to the existing account, never change its role.
      user = (await this.pool.query(`SELECT id, role, status FROM users WHERE phone = $1`, [phone])).rows[0];
      isNewUser = false;
    }
    return this.signIn(user, isNewUser, device);
  }

  /** A sign-in that started with a code: the phone it came from is remembered, so a password alone is enough there from now on. */
  private async signIn(user: { id: string; role: Role; status: string }, isNewUser: boolean, device: SessionDevice = {}) {
    if (user.status !== 'active') throw new ForbiddenException('this account is suspended');
    const tokens = await this.tokens.startSession({ id: user.id, kind: 'user', role: user.role }, undefined, { ...device, trusted: true });
    void this.security?.afterUserSignIn(user.id, device.ip ?? null);
    return { tokens, isNewUser, role: user.role };
  }

  /** The principal as it is right now, or null if the account is gone or suspended. Used on refresh. */
  private async currentPrincipal(kind: 'user' | 'staff', id: string): Promise<Principal | null> {
    if (kind === 'user') {
      const { rows } = await this.pool.query(`SELECT role FROM users WHERE id = $1 AND status = 'active'`, [id]);
      return rows[0] ? { id, kind, role: rows[0].role } : null;
    }
    const { rows } = await this.pool.query(`SELECT role, must_change_password FROM staff_users WHERE id = $1 AND active`, [id]);
    return rows[0] ? { id, kind, role: rows[0].role, mustChangePassword: rows[0].must_change_password === true } : null;
  }

  /** One line in the audit trail for a team member's own sign-in events. Never holds up or fails the sign-in; never records a password. */
  private audit(staffId: string, path: string, status: number, ip: string | null, meta: RequestMeta = {}, role: string | null = null): void {
    void writeAudit(this.pool, { staffId, method: 'POST', path, statusCode: status, ip, role, userAgent: meta.userAgent, requestId: meta.requestId, outcome: outcomeOf(status) })
      .catch((e) => this.log.error(`audit write failed: ${e}`));
  }

  /** Who is signed in: the token's identity plus the name and phone the apps show. */
  async profile(p: Principal) {
    const { rows } =
      p.kind === 'user'
        ? await this.pool.query(`SELECT full_name AS name, phone, avatar_file_id, password_hash IS NOT NULL AS has_password FROM users WHERE id = $1`, [p.id])
        : await this.pool.query(`SELECT full_name AS name, email, must_change_password FROM staff_users WHERE id = $1`, [p.id]);
    return { id: p.id, kind: p.kind, role: p.role, name: rows[0]?.name ?? null, phone: rows[0]?.phone ?? null, email: rows[0]?.email ?? null, photoFileId: rows[0]?.avatar_file_id ?? null, mustChangePassword: rows[0]?.must_change_password ?? false, hasPassword: rows[0]?.has_password ?? null };
  }

  /** The rider's profile photo: a picture they already sent to POST /files. */
  async setPhoto(userId: string, fileId: string): Promise<void> {
    const { rowCount } = await this.pool.query(`SELECT 1 FROM uploaded_files WHERE id = $1 AND owner_id = $2 AND mime_type LIKE 'image/%'`, [fileId, userId]);
    if (!rowCount) throw new BadRequestException('that picture is not yours, does not exist, or is not a photo');
    await this.pool.query(`UPDATE users SET avatar_file_id = $2 WHERE id = $1`, [userId, fileId]);
  }

  refresh(refreshToken: string): Promise<TokenPair> {
    return this.tokens.rotate(refreshToken, (k, id) => this.currentPrincipal(k, id));
  }

  logout(refreshToken: string) {
    return this.tokens.revokeFamilyOf(refreshToken);
  }

  logoutEverywhere(p: Principal) {
    return this.tokens.revokeAll(p.kind, p.id);
  }

  // ------------------------------------------------------------------ staff

  async staffLogin(rawEmail: string, password: string, ip: string | null = null, meta: RequestMeta = {}): Promise<{ tokens: TokenPair; role: Role; mustChangePassword: boolean }> {
    const email = rawEmail.trim().toLowerCase();
    const { rows } = await this.pool.query(
      `SELECT id, role, password_hash, active, must_change_password, locked_until > now() AS locked FROM staff_users WHERE email = $1`,
      [email],
    );
    const staff = rows[0];
    const ok = await checkPassword(password, staff?.password_hash ?? DUMMY_HASH);
    const bad = () => new UnauthorizedException('wrong email or password');

    if (!staff) throw bad();
    if (staff.locked) { this.audit(staff.id, '/auth/staff/login', 429, ip, meta, staff.role); void this.security?.recordOnce(`staff-locked:${staff.id}`, 600, { kind: 'staff_login_while_locked', severity: 'warn', response: 'throttle', subjectKind: 'staff', subjectId: staff.id, ip }); throw new HttpException('too many failed attempts, try again later', HttpStatus.TOO_MANY_REQUESTS); }
    if (!ok || !staff.active) {
      await this.pool.query(
        `UPDATE staff_users
            SET failed_logins = (CASE WHEN locked_until <= now() THEN 0 ELSE failed_logins END) + 1,
                locked_until = CASE WHEN (CASE WHEN locked_until <= now() THEN 0 ELSE failed_logins END) + 1 >= $2 THEN now() + make_interval(mins => $3)
                                    WHEN locked_until <= now() THEN NULL ELSE locked_until END
          WHERE id = $1`,
        [staff.id, LOGIN_LOCK.failures, LOGIN_LOCK.minutes],
      );
      this.audit(staff.id, '/auth/staff/login', 401, ip, meta, staff.role);
      void this.security?.countRepeats(`staff-fail:${staff.id}`, 900, LOGIN_LOCK.failures, { kind: 'staff_locked_out', severity: 'high', response: 'throttle', subjectKind: 'staff', subjectId: staff.id, ip });
      throw bad();
    }
    await this.security?.staffNewIp(staff.id, ip); // before this sign-in is written down, so "not seen before" can be told
    await this.pool.query(`UPDATE staff_users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`, [staff.id]);
    // a new team member's token says so, and the API then lets them do nothing but choose their own password (AuthGuard)
    const tokens = await this.tokens.startSession({ id: staff.id, kind: 'staff', role: staff.role, mustChangePassword: staff.must_change_password === true });
    this.audit(staff.id, '/auth/staff/login', 200, ip, meta, staff.role);
    return { tokens, role: staff.role, mustChangePassword: staff.must_change_password };
  }

  /** Staff change their own password. Every session is ended, so the caller signs in again with the new one. */
  async changeStaffPassword(staffId: string, current: string, next: string, ip: string | null = null, meta: RequestMeta = {}): Promise<void> {
    const problem = staffPasswordProblem(next, current);
    if (problem) throw new BadRequestException(problem);
    const { rows } = await this.pool.query(`SELECT password_hash FROM staff_users WHERE id = $1 AND active`, [staffId]);
    if (!rows[0] || !(await checkPassword(current, rows[0].password_hash))) { this.audit(staffId, '/auth/staff/change-password', 401, ip, meta); throw new UnauthorizedException('the current password is wrong'); }
    await this.pool.query(`UPDATE staff_users SET password_hash = $2, must_change_password = false WHERE id = $1`, [staffId, await hashPassword(next)]);
    await this.tokens.revokeAll('staff', staffId);
    this.audit(staffId, '/auth/staff/change-password', 204, ip, meta);
    void this.notifyPasswordChanged(staffId, ip);
  }

  /** Tells the person their password was changed, when and from where, so they can tell at once if it was not them. Best effort; the change has already happened. */
  private async notifyPasswordChanged(staffId: string, ip: string | null): Promise<void> {
    try {
      const { rows } = await this.pool.query(`SELECT email, full_name FROM staff_users WHERE id = $1`, [staffId]);
      if (!rows[0]) return;
      const when = new Date().toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      await this.messages.staffNotice({
        email: rows[0].email, fullName: rows[0].full_name, subject: 'Your 9jaRide password was changed',
        message: `The password for your 9jaRide admin account was changed on ${when} (Lagos time)${ip ? ` from the address ${ip}` : ''}. If this was you, nothing more is needed. `
          + 'If it was not you, tell your administrator straight away.',
      });
    } catch { /* a notice that cannot be sent never undoes a password change */ }
  }

  /**
   * "I forgot my password": emails an active team member a one-time link (30 minutes, works once). The answer never tells whether the address belongs to
   * anyone, and a second request within a minute sends nothing, so this cannot be used to list the team or to flood someone's inbox.
   */
  async requestStaffReset(rawEmail: string, ip: string | null = null, meta: RequestMeta = {}): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const { rows } = await this.pool.query(`SELECT id, full_name, role FROM staff_users WHERE email = $1 AND active`, [email]);
    const staff = rows[0];
    if (!staff) return;
    const recent = await this.pool.query(`SELECT 1 FROM staff_password_resets WHERE staff_id = $1 AND created_at > now() - interval '1 minute'`, [staff.id]);
    if (recent.rowCount) return;
    const secret = randomBytes(32).toString('hex');
    await this.pool.query(`UPDATE staff_password_resets SET used_at = now() WHERE staff_id = $1 AND used_at IS NULL`, [staff.id]); // an older link stops working
    await this.pool.query(
      `INSERT INTO staff_password_resets (staff_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '30 minutes')`,
      [staff.id, createHash('sha256').update(secret).digest('hex')],
    );
    this.audit(staff.id, '/auth/staff/forgot-password', 204, ip, meta, staff.role);
    const site = process.env.ADMIN_ORIGIN?.trim().replace(/\/+$/, '');
    const link = `${site ?? ''}/reset-password?token=${secret}`;
    await this.messages.staffNotice({
      email, fullName: staff.full_name, subject: 'Reset your 9jaRide password',
      message: `We received a request to reset the password for your 9jaRide admin account. Open this link to choose a new one: ${link} . It works once and expires in 30 minutes. `
        + 'If you did not ask for this, ignore this email; your password has not changed.',
    });
  }

  /** Chooses a new password with the emailed link. Ends every session, lifts any lock, and tells the person by email. */
  async resetStaffPassword(secret: string, next: string, ip: string | null = null, meta: RequestMeta = {}): Promise<void> {
    const problem = staffPasswordProblem(next);
    if (problem) throw new BadRequestException(problem);
    const hash = createHash('sha256').update(secret).digest('hex');
    const { rows } = await this.pool.query(
      `UPDATE staff_password_resets SET used_at = now()
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
          AND staff_id IN (SELECT id FROM staff_users WHERE active)
        RETURNING staff_id`,
      [hash],
    );
    if (!rows[0]) throw new BadRequestException('this reset link is not valid any more. Ask for a new one.');
    const staffId = rows[0].staff_id as string;
    await this.pool.query(`UPDATE staff_users SET password_hash = $2, must_change_password = false, failed_logins = 0, locked_until = NULL WHERE id = $1`, [staffId, await hashPassword(next)]);
    await this.tokens.revokeAll('staff', staffId);
    this.audit(staffId, '/auth/staff/reset-password', 204, ip, meta);
    void this.notifyPasswordChanged(staffId, ip);
  }

  async createStaff(email: string, fullName: string, role: 'support' | 'finance' | 'admin', password: string): Promise<string> {
    if (password.length < STAFF_PASSWORD_MIN) throw new RangeError(`staff password must be at least ${STAFF_PASSWORD_MIN} characters`);
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO staff_users (email, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id`,
        [email.trim().toLowerCase(), fullName, role, await hashPassword(password)],
      );
      return rows[0].id;
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('a staff member with that email already exists');
      throw e;
    }
  }
}

/** ada.obi@example.com -> a***@example.com (what the app shows, so the person knows which inbox to open). */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 1)}***@${domain ?? ''}`;
}
