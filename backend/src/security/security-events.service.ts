import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { redact } from '../common/audit';
import { PG_POOL, REDIS } from '../common/infra.module';

export type Severity = 'info' | 'warn' | 'high';
export type Response = 'allow' | 'challenge' | 'throttle' | 'flag';
export interface SecurityEvent {
  kind: string;
  severity: Severity;
  response: Response;
  subjectKind: 'user' | 'staff' | 'ip' | 'phone';
  subjectId: string;
  ip?: string | null;
  details?: Record<string, unknown>;
}

/** The thresholds, in one place so a reviewer can read every rule. */
export const RULES = {
  /** One account on this many different phones within a day is worth a look. */
  deviceSwitchCount: 4,
  deviceSwitchWindowHours: 24,
  /** A team member refused this many times within the window is probably probing, not mistyping. */
  staffDeniedCount: 5,
  staffDeniedWindowSeconds: 600,
  /** The same rate-limit event for the same caller is written once in this window, not on every request. */
  dedupeSeconds: 600,
  retentionDays: 180,
};

/**
 * Writes down security signals and lets a person review them. Every rule is explainable (a name, a threshold above, the facts in details) and the
 * response is graduated: the system itself only ever asks for a code, slows a caller down, or flags; a human decides anything permanent.
 * Recording never blocks or fails the request it is about.
 */
@Injectable()
export class SecurityEventsService {
  private readonly log = new Logger(SecurityEventsService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool, @Optional() @Inject(REDIS) private readonly redis?: Redis) {}

  /** Write one event. Never throws. */
  async record(e: SecurityEvent): Promise<void> {
    try {
      await this.pool.query(
        `INSERT INTO security_events (kind, severity, response, subject_kind, subject_id, ip, details) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [e.kind, e.severity, e.response, e.subjectKind, e.subjectId, e.ip ?? null, JSON.stringify(redact(e.details ?? {}))],
      );
      if (e.severity === 'high') this.log.warn(`SECURITY ${e.kind} (${e.subjectKind} ${e.subjectId})`);
      if (e.severity === 'high') void this.alert(e);
    } catch (err) {
      this.log.error(`security event not written: ${err}`);
    }
  }

  /** Records the event only the first time within `seconds` for this key (the cache says so; with no cache it is recorded every time). */
  async recordOnce(key: string, seconds: number, e: SecurityEvent): Promise<void> {
    try {
      if (this.redis && (await this.redis.set(`sec:once:${key}`, '1', 'EX', seconds, 'NX')) === null) return;
    } catch { /* no cache: record anyway */ }
    await this.record(e);
  }

  /** Counts this occurrence; when it is the Nth within the window, records `high` once. Returns whether the threshold was reached. */
  async countRepeats(key: string, windowSeconds: number, threshold: number, e: SecurityEvent): Promise<boolean> {
    if (!this.redis) return false;
    try {
      const n = await this.redis.incr(`sec:count:${key}`);
      if (n === 1) await this.redis.expire(`sec:count:${key}`, windowSeconds);
      if (n === threshold) { await this.record({ ...e, details: { ...e.details, times: n, withinSeconds: windowSeconds } }); return true; }
    } catch { /* the cache is down: the other signals still work */ }
    return false;
  }

  /** After a rider or driver signs in: one account on many phones in a day is flagged (not blocked), once a day. */
  async afterUserSignIn(userId: string, ip: string | null): Promise<void> {
    try {
      const { rows } = await this.pool.query(
        `SELECT count(DISTINCT device_id)::int AS n FROM auth_sessions WHERE subject_kind = 'user' AND subject_id = $1 AND device_id IS NOT NULL AND created_at > now() - make_interval(hours => $2)`,
        [userId, RULES.deviceSwitchWindowHours],
      );
      if (rows[0].n >= RULES.deviceSwitchCount) {
        await this.recordOnce(`devices:${userId}`, 86_400, { kind: 'rapid_device_switching', severity: 'warn', response: 'flag', subjectKind: 'user', subjectId: userId, ip, details: { phones: rows[0].n, withinHours: RULES.deviceSwitchWindowHours } });
      }
    } catch (err) {
      this.log.error(`device check failed: ${err}`);
    }
  }

  /** A team member signing in from an address they have not used in the last 30 days. Info only: people travel. */
  async staffNewIp(staffId: string, ip: string | null): Promise<void> {
    if (!ip) return;
    try {
      const seen = await this.pool.query(`SELECT 1 FROM staff_audit_log WHERE staff_id = $1 AND ip = $2 AND created_at > now() - interval '30 days' LIMIT 1`, [staffId, ip]);
      const any = await this.pool.query(`SELECT 1 FROM staff_audit_log WHERE staff_id = $1 LIMIT 1`, [staffId]);
      if (!seen.rowCount && any.rowCount) await this.record({ kind: 'staff_new_ip', severity: 'info', response: 'flag', subjectKind: 'staff', subjectId: staffId, ip, details: {} });
    } catch (err) {
      this.log.error(`new-address check failed: ${err}`);
    }
  }

  async list(opts: { reviewed?: boolean; kind?: string; severity?: string; limit?: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.reviewed === false) where.push('reviewed_at IS NULL');
    if (opts.reviewed === true) where.push('reviewed_at IS NOT NULL');
    if (opts.kind) { params.push(opts.kind); where.push(`kind = $${params.length}`); }
    if (opts.severity) { params.push(opts.severity); where.push(`severity = $${params.length}`); }
    params.push(Math.min(Math.max(opts.limit ?? 100, 1), 500));
    const { rows } = await this.pool.query(
      `SELECT id, kind, severity, response, subject_kind, subject_id, ip, details, created_at, reviewed_by, reviewed_at, review_note
         FROM security_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((r) => ({ id: Number(r.id), kind: r.kind, severity: r.severity, response: r.response, subjectKind: r.subject_kind, subjectId: r.subject_id, ip: r.ip, details: r.details, createdAt: r.created_at, reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, reviewNote: r.review_note }));
  }

  /** A person marks an event as looked at, with a note. Returns false when there is no such event or it was already reviewed. */
  async review(id: number, staffId: string, note: string): Promise<boolean> {
    const r = await this.pool.query(`UPDATE security_events SET reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1 AND reviewed_at IS NULL`, [id, staffId, note.slice(0, 500)]);
    return (r.rowCount ?? 0) > 0;
  }

  /** Events older than the retention period are deleted: they are signals for a human, not a record to keep for ever. */
  @Cron('0 3 * * *')
  async purgeOld(): Promise<number> {
    const r = await this.pool.query(`DELETE FROM security_events WHERE created_at < now() - make_interval(days => $1)`, [RULES.retentionDays]);
    return r.rowCount ?? 0;
  }

  /** An optional message to a chat or paging service for the serious ones. It carries the rule's name only: no person, no address, no number. */
  private async alert(e: SecurityEvent): Promise<void> {
    const url = process.env.SECURITY_ALERT_WEBHOOK_URL;
    if (!url) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    try {
      await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `9jaRide security alert: ${e.kind} (${e.severity}). Open the Security page in the admin portal.` }), signal: abort.signal });
    } catch (err) {
      this.log.error(`alert not sent: ${err}`);
    } finally { clearTimeout(timer); }
  }
}
