import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { Pool } from 'pg';
import { hashPassword } from '../auth/auth.service';
import { TokensService } from '../auth/tokens.service';
import { PG_POOL } from '../common/infra.module';
import { MessagesService } from '../messages/messages.service';

export type StaffRole = 'support' | 'finance' | 'admin' | 'business' | 'partner';

const ROLE_LABEL: Record<StaffRole, string> = { admin: 'an Admin', support: 'Support', finance: 'Finance', business: 'a Business account', partner: 'a Business partner (view only)' };

/** Eight characters from letters and digits that cannot be mistaken for each other (no 0 or O, 1 or l or I), so it can be read out or typed without doubt. */
const ONE_TIME_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export const ONE_TIME_LENGTH = 8;
export const oneTimePassword = (): string => Array.from({ length: ONE_TIME_LENGTH }, () => ONE_TIME_ALPHABET[randomInt(ONE_TIME_ALPHABET.length)]).join('');

/**
 * Staff accounts, managed by admins. Inviting creates the account with a one-time password that is shown once to
 * the admin (to pass on privately) and must be changed at first sign-in. There is no email sending yet.
 */
@Injectable()
export class TeamService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly tokens: TokensService, private readonly messages: MessagesService) {}

  /** Tells the person what an administrator did to their account (never a password). Best effort: the change has already happened. */
  private async tell(by: string, id: string, what: (adminName: string) => string, subject = 'Your 9jaRide access was changed'): Promise<void> {
    try {
      const { rows } = await this.pool.query(
        `SELECT s.email, s.full_name, (SELECT full_name FROM staff_users WHERE id = $2) AS admin_name FROM staff_users s WHERE s.id = $1`, [id, by],
      );
      if (!rows[0]) return;
      await this.messages.staffNotice({
        email: rows[0].email, fullName: rows[0].full_name, subject,
        message: `${what(rows[0].admin_name ?? 'An administrator')} If you did not expect this, tell your administrator.`,
      });
    } catch { /* never undoes the change */ }
  }

  private present(r: any) {
    return {
      id: r.id, name: r.full_name, email: r.email, phone: r.phone, role: r.role as StaffRole, active: r.active,
      pendingFirstLogin: r.must_change_password, lastLoginAt: r.last_login_at, createdAt: r.created_at, invitedBy: r.invited_by_name ?? null,
    };
  }

  async list(search?: string) {
    const { rows } = await this.pool.query(
      `SELECT s.*, i.full_name AS invited_by_name FROM staff_users s LEFT JOIN staff_users i ON i.id = s.invited_by
        WHERE s.role <> 'business' AND ($1::text IS NULL OR s.full_name ILIKE $1 OR s.email ILIKE $1) ORDER BY s.created_at DESC LIMIT 200`,
      [search?.trim() ? `%${search.trim()}%` : null],
    );
    return rows.map((r) => this.present(r));
  }

  async get(id: string) {
    const { rows } = await this.pool.query(
      `SELECT s.*, i.full_name AS invited_by_name FROM staff_users s LEFT JOIN staff_users i ON i.id = s.invited_by WHERE s.id = $1`, [id],
    );
    if (!rows[0]) throw new NotFoundException('team member not found');
    const recent = await this.pool.query(// A money or role change is written as an attempt and then as a result: show the attempt only when no result followed it.
      `SELECT method, path, status_code, created_at FROM staff_audit_log l WHERE staff_id = $1
          AND NOT (outcome IS NOT DISTINCT FROM 'attempt' AND EXISTS (
            SELECT 1 FROM staff_audit_log r WHERE r.staff_id = l.staff_id AND r.request_id = l.request_id AND r.id > l.id))
        ORDER BY id DESC LIMIT 15`, [id]);
    return { ...this.present(rows[0]), recent: recent.rows.map((l) => ({ method: l.method, path: l.path, status: l.status_code, at: l.created_at })) };
  }

  async invite(by: string, input: { email: string; fullName: string; phone?: string; role: StaffRole; businessId?: string }) {
    if ((input.role === 'business') !== !!input.businessId) throw new BadRequestException('a business account needs a business, and no other role takes one');
    const password = oneTimePassword();
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO staff_users (email, full_name, phone, role, password_hash, must_change_password, invited_by, business_id)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7) RETURNING id`,
        [input.email.trim().toLowerCase(), input.fullName.trim(), input.phone?.trim() || null, input.role, await hashPassword(password), by, input.businessId ?? null],
      );
      const [by_] = (await this.pool.query(`SELECT full_name FROM staff_users WHERE id = $1`, [by])).rows;
      const emailed = await this.messages.teamInvite({ email: input.email.trim().toLowerCase(), fullName: input.fullName, roleLabel: ROLE_LABEL[input.role], invitedBy: by_?.full_name ?? 'An administrator', oneTimePassword: password });
      return { id: rows[0].id, temporaryPassword: password, emailed };
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('a team member with that email already exists');
      throw e;
    }
  }

  /** The last active admin can never be demoted or switched off: that would lock everyone out of this page. */
  private async assertNotLastAdmin(id: string) {
    const { rows } = await this.pool.query(`SELECT count(*)::int AS n FROM staff_users WHERE role = 'admin' AND active AND id <> $1`, [id]);
    if (rows[0].n === 0) throw new ConflictException({ code: 'last_admin', message: 'there must always be at least one active admin' });
  }

  async setRole(by: string, id: string, role: StaffRole) {
    if (by === id) throw new BadRequestException('you cannot change your own role');
    const { rows } = await this.pool.query(`SELECT role FROM staff_users WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('team member not found');
    if (rows[0].role === 'business' || role === 'business') throw new BadRequestException('a business account cannot change role; create a new account instead');
    if (rows[0].role === 'admin' && role !== 'admin') await this.assertNotLastAdmin(id);
    await this.pool.query(`UPDATE staff_users SET role = $2 WHERE id = $1`, [id, role]);
    await this.tokens.revokeAll('staff', id); // the new role applies on the next sign-in
    void this.tell(by, id, (admin) => `${admin} changed your access on the 9jaRide admin portal: you are now ${ROLE_LABEL[role]}. You were signed out; the new access applies when you sign in again.`);
  }

  async setActive(by: string, id: string, active: boolean) {
    if (by === id) throw new BadRequestException('you cannot switch off your own account');
    const { rows } = await this.pool.query(`SELECT role, active FROM staff_users WHERE id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('team member not found');
    if (!active && rows[0].role === 'admin') await this.assertNotLastAdmin(id);
    await this.pool.query(`UPDATE staff_users SET active = $2, failed_logins = 0, locked_until = NULL WHERE id = $1`, [id, active]);
    if (!active) await this.tokens.revokeAll('staff', id);
    void this.tell(by, id, (admin) => (active ? `${admin} switched your 9jaRide admin account back on. You can sign in again.` : `${admin} switched off your 9jaRide admin account. You were signed out and cannot sign in until it is switched on again.`));
  }

  /** A new one-time password, for someone locked out. Shown once; they must change it at next sign-in. */
  async resetPassword(by: string, id: string) {
    const password = oneTimePassword();
    const { rowCount } = await this.pool.query(
      `UPDATE staff_users SET password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = NULL WHERE id = $1`, [id, await hashPassword(password)],
    );
    if (!rowCount) throw new NotFoundException('team member not found');
    await this.tokens.revokeAll('staff', id);
    void this.tell(by, id, (admin) => `${admin} reset your 9jaRide admin password. You were signed out; your administrator will give you a new one-time password, and you will choose your own when you sign in.`, 'Your 9jaRide password was reset');
    return { temporaryPassword: password };
  }
}
