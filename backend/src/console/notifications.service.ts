import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { Role } from '../auth/auth.types';
import { PG_POOL } from '../common/infra.module';
import { REVIEW_TEXT, ReviewKind } from '../rides/trip-safety.service';

export type NoticeType = 'sos' | 'booking' | 'driver' | 'rider' | 'verification' | 'payment' | 'vehicle' | 'support' | 'bonus' | 'trip';
/** Events that are only worth a pop-up that slides in and out: they need no follow-up, so they are never kept in the bell. */
export const SLIDE_ONLY: NoticeType[] = ['booking', 'driver', 'rider'];
export interface Notice {
  id: string; // stable, so the portal never shows the same event twice
  type: NoticeType;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  text: string;
  at: string;
  link: string; // the portal page that deals with it
  kept?: boolean; // true: it also stays in the bell until it is resolved; false: it only slides in and out
}

/** Which kinds of event each team sees. Money events go to finance and admin; the operational ones to support and admin. */
const MONEY: NoticeType[] = ['payment', 'bonus'];
const OPERATIONS: NoticeType[] = ['sos', 'booking', 'driver', 'rider', 'verification', 'vehicle', 'support', 'trip'];
const sees = (role: Role): NoticeType[] => (role === 'admin' ? [...OPERATIONS, ...MONEY] : role === 'finance' ? MONEY : OPERATIONS);

export interface KeptNotice extends Notice { state: 'open' | 'resolved'; resolvedAt: string | null }
/** How long a resolved item stays in the list. Open items stay however old they are. */
export const RESOLVED_KEEP_DAYS = 90;

/**
 * What happened lately, for the pop-ups at the top right of the admin portal. Built from the records themselves, so
 * nothing extra has to be written when something happens and nothing can be missed. The portal asks every few seconds.
 */
@Injectable()
export class NotificationsService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private async q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, params)).rows;
  }

  async feed(role: Role, since: Date) {
    const allowed = new Set(sees(role));
    const items: Notice[] = [];
    const add = (n: Notice) => { if (allowed.has(n.type)) items.push({ ...n, kept: !SLIDE_ONLY.includes(n.type) && !n.id.startsWith('ride-nodriver:') }); };
    const naira = (kobo: unknown) => '₦' + (Number(kobo) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

    if (allowed.has('sos')) {
      for (const s of await this.q(
        `SELECT s.id, s.raised_by_role, s.created_at, u.full_name, u.phone, r.short_code FROM sos_events s JOIN users u ON u.id = s.raised_by LEFT JOIN rides r ON r.id = s.ride_id
          WHERE s.created_at > $1 ORDER BY s.created_at DESC LIMIT 20`, [since],
      )) {
        add({ id: `sos:${s.id}`, type: 'sos', severity: 'critical', title: 'SOS emergency alert', text: `${s.full_name} (${s.raised_by_role}) pressed SOS${s.short_code ? ` on trip ${s.short_code}` : ''}. ${s.phone}`, at: s.created_at, link: `/safety/${s.id}` });
      }
    }
    if (allowed.has('verification')) {
      for (const a of await this.q(
        `SELECT a.id, a.submitted_at, a.arrangement, u.full_name FROM driver_applications a JOIN users u ON u.id = a.driver_id WHERE a.status = 'SUBMITTED' AND a.submitted_at > $1 ORDER BY a.submitted_at DESC LIMIT 20`, [since],
      )) add({ id: `app:${a.id}:${new Date(a.submitted_at).getTime()}`, type: 'verification', severity: 'info', title: 'Driver waiting for verification', text: `${a.full_name} submitted an application.`, at: a.submitted_at, link: `/onboarding/${a.id}` });
    }
    if (allowed.has('driver') || allowed.has('rider')) {
      for (const u of await this.q(`SELECT id, role, full_name, created_at FROM users WHERE created_at > $1 ORDER BY created_at DESC LIMIT 30`, [since])) {
        add(u.role === 'driver'
          ? { id: `user:${u.id}`, type: 'driver', severity: 'info', title: 'New driver signed up', text: `${u.full_name} created a driver account.`, at: u.created_at, link: `/people/${u.id}` }
          : { id: `user:${u.id}`, type: 'rider', severity: 'info', title: 'New rider joined', text: `${u.full_name} created an account.`, at: u.created_at, link: `/people/${u.id}` });
      }
    }
    if (allowed.has('booking')) {
      for (const r of await this.q(
        `SELECT r.id, r.short_code, r.category, r.status, r.created_at, r.updated_at, u.full_name FROM rides r JOIN users u ON u.id = r.rider_id
          WHERE r.created_at > $1 OR (r.status = 'NO_DRIVER_FOUND' AND r.updated_at > $1) ORDER BY r.updated_at DESC LIMIT 30`, [since],
      )) {
        if (r.status === 'NO_DRIVER_FOUND') add({ id: `ride-nodriver:${r.id}`, type: 'booking', severity: 'warning', title: 'No driver found', text: `Booking ${r.short_code} from ${r.full_name} found no driver.`, at: r.updated_at, link: `/trips/${r.id}` });
        if (new Date(r.created_at) > since) add({ id: `ride:${r.id}`, type: 'booking', severity: 'info', title: 'New booking', text: `${r.full_name} requested a ${r.category} ride (${r.short_code}).`, at: r.created_at, link: `/trips/${r.id}` });
      }
    }
    if (allowed.has('support')) {
      for (const t of await this.q(`SELECT t.id, t.short_code, t.topic, t.created_at, t.urgent, u.full_name FROM support_tickets t JOIN users u ON u.id = t.raised_by WHERE t.created_at > $1 AND (t.urgent OR t.sentiment = 'negative') ORDER BY t.created_at DESC LIMIT 20`, [since])) {
        add({ id: `ticket:${t.id}`, type: 'support', severity: t.urgent ? 'critical' : 'warning', title: t.urgent ? 'Urgent report: someone may be in danger' : 'Unhappy feedback to answer', text: `${t.full_name}: ${t.topic} (${t.short_code}).`, at: t.created_at, link: `/support/${t.id}` });
      }
    }
    if (allowed.has('vehicle')) {
      for (const v of await this.q(
        `SELECT e.id, e.status, e.reason, e.created_at, v.id AS vehicle_id, v.plate FROM vehicle_status_events e JOIN vehicles v ON v.id = e.vehicle_id WHERE e.created_at > $1 ORDER BY e.id DESC LIMIT 20`, [since],
      )) add({ id: `vehicle:${v.id}`, type: 'vehicle', severity: v.status === 'suspended' ? 'warning' : 'info', title: `Vehicle ${v.status}`, text: `${v.plate}: ${v.reason}`, at: v.created_at, link: `/vehicles/${v.vehicle_id}` });
    }
    if (allowed.has('payment')) {
      for (const p of await this.q(
        `SELECT p.id, p.amount_kobo, p.created_at, u.full_name FROM payout_requests p JOIN users u ON u.id = p.driver_id WHERE p.status = 'PENDING_APPROVAL' AND p.created_at > $1 ORDER BY p.created_at DESC LIMIT 20`, [since],
      )) add({ id: `payout:${p.id}`, type: 'payment', severity: 'info', title: 'Payout waiting for approval', text: `${p.full_name} asked for ${naira(p.amount_kobo)}.`, at: p.created_at, link: '/finances/payouts' });
      for (const a of await this.q(
        `SELECT a.id, a.kind, a.amount_kobo, a.created_at, u.full_name FROM ledger_adjustments a JOIN users u ON u.id = a.user_id WHERE a.status = 'PENDING_APPROVAL' AND a.created_at > $1 ORDER BY a.created_at DESC LIMIT 20`, [since],
      )) add({ id: `adjust:${a.id}`, type: 'payment', severity: 'info', title: 'Adjustment waiting for approval', text: `${a.kind} of ${naira(a.amount_kobo)} for ${a.full_name}.`, at: a.created_at, link: '/finances/adjustments' });
    }
    if (allowed.has('trip')) {
      for (const v of await this.q(
        `SELECT v.id, v.kind, v.created_at, r.short_code FROM trip_reviews v JOIN rides r ON r.id = v.ride_id WHERE v.resolved_at IS NULL AND v.kind = ANY($2) AND v.created_at > $1 ORDER BY v.created_at DESC LIMIT 20`, [since, (Object.keys(REVIEW_TEXT) as ReviewKind[]).filter((k) => REVIEW_TEXT[k].level === 'alert')],
      )) {
        const t = REVIEW_TEXT[v.kind as ReviewKind];
        add({ id: `review:${v.id}`, type: 'trip', severity: t.severity, title: t.title, text: `Trip ${v.short_code}.`, at: v.created_at, link: '/trip-reviews' });
      }
    }
    if (allowed.has('bonus')) {
      for (const b of await this.q(
        `SELECT b.id, b.kind, b.amount_kobo, b.created_at, u.full_name FROM bonus_awards b JOIN users u ON u.id = b.user_id WHERE b.status = 'PENDING' AND b.created_at > $1 ORDER BY b.created_at DESC LIMIT 20`, [since],
      )) add({ id: `bonus:${b.id}`, type: 'bonus', severity: 'info', title: 'Bonus waiting for approval', text: `${b.kind === 'maintenance' ? 'Maintenance bonus' : 'Referral bonus'} of ${naira(b.amount_kobo)} for ${b.full_name}.`, at: b.created_at, link: '/setup/bonus-awards' });
    }

    items.sort((a, b) => +new Date(b.at) - +new Date(a.at));

    // Emergencies that nobody has taken yet stay on the list however old they are, so an alert is never lost by reloading.
    const open = allowed.has('sos')
      ? (await this.q(
          `SELECT s.id, s.raised_by_role, s.created_at, s.escalated_at, u.full_name, u.phone, r.id AS ride_id, r.short_code, ST_Y(s.location::geometry) AS lat, ST_X(s.location::geometry) AS lng
             FROM sos_events s JOIN users u ON u.id = s.raised_by LEFT JOIN rides r ON r.id = s.ride_id WHERE s.status = 'OPEN' ORDER BY s.created_at`,
        )).map((s) => ({
          id: s.id, at: s.created_at, role: s.raised_by_role, person: s.full_name, phone: s.phone, trip: s.short_code, tripId: s.ride_id,
          location: s.lat == null ? null : { lat: s.lat, lng: s.lng }, escalated: s.escalated_at != null,
        }))
      : [];
    // The counter in the corner of the portal: every alert not yet resolved (open or being handled), however old. It never resets by day.
    const unresolvedSos = allowed.has('sos') ? (await this.q<{ n: number }>(`SELECT count(*)::int AS n FROM sos_events WHERE status <> 'RESOLVED'`))[0].n : 0;
    const [{ now }] = await this.q<{ now: Date }>(`SELECT now() AS now`);
    return { now, items: items.slice(0, 40), openSos: open, unresolvedSos };
  }

  /**
   * The notification list: everything that needs or needed somebody, for the role of whoever asks. Open items first, however old; then what was
   * resolved in the last RESOLVED_KEEP_DAYS days. Read from the records themselves, so an item resolves the moment its record does, and a person who was
   * offline (or has just been given access) sees exactly what everybody else sees. New bookings and sign-ups are not here: they only slide in.
   */
  async center(role: Role, staffId: string): Promise<{ now: Date; unread: number; open: KeptNotice[]; resolved: KeptNotice[] }> {
    const allowed = new Set(sees(role).filter((t) => !SLIDE_ONLY.includes(t)));
    const days = RESOLVED_KEEP_DAYS;
    const naira = (kobo: unknown) => '₦' + (Number(kobo) / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });
    const open: KeptNotice[] = [];
    const resolved: KeptNotice[] = [];
    const put = (n: Notice, isOpen: boolean, resolvedAt: Date | string | null) =>
      (isOpen ? open : resolved).push({ ...n, state: isOpen ? 'open' : 'resolved', resolvedAt: resolvedAt ? new Date(resolvedAt).toISOString() : null });
    const window = `interval '${days} days'`;

    if (allowed.has('sos')) {
      for (const s of await this.q(
        `SELECT s.id, s.status, s.raised_by_role, s.created_at, s.resolved_at, u.full_name, u.phone, r.short_code FROM sos_events s JOIN users u ON u.id = s.raised_by LEFT JOIN rides r ON r.id = s.ride_id
          WHERE s.status <> 'RESOLVED' OR s.resolved_at > now() - ${window} ORDER BY s.created_at DESC LIMIT 300`,
      )) put({ id: `sos:${s.id}`, type: 'sos', severity: 'critical', title: 'SOS emergency alert', text: `${s.full_name} (${s.raised_by_role}) pressed SOS${s.short_code ? ` on trip ${s.short_code}` : ''}. ${s.phone}`, at: s.created_at, link: `/safety/${s.id}` }, s.status !== 'RESOLVED', s.resolved_at);
    }
    if (allowed.has('verification')) {
      for (const a of await this.q(
        `SELECT a.id, a.status, a.submitted_at, a.reviewed_at, u.full_name FROM driver_applications a JOIN users u ON u.id = a.driver_id
          WHERE a.status = 'SUBMITTED' OR (a.status <> 'CHANGES_REQUESTED' AND a.reviewed_at > now() - ${window}) ORDER BY a.submitted_at DESC LIMIT 300`,
      )) put({ id: `app:${a.id}:${new Date(a.submitted_at).getTime()}`, type: 'verification', severity: 'info', title: 'Driver waiting for verification', text: `${a.full_name} submitted an application.`, at: a.submitted_at, link: `/onboarding/${a.id}` }, a.status === 'SUBMITTED', a.reviewed_at);
    }
    if (allowed.has('support')) {
      for (const t of await this.q(
        `SELECT t.id, t.short_code, t.topic, t.created_at, t.urgent, t.status, t.resolved_at, u.full_name FROM support_tickets t JOIN users u ON u.id = t.raised_by
          WHERE (t.urgent OR t.sentiment = 'negative') AND (t.status <> 'RESOLVED' OR t.resolved_at > now() - ${window}) ORDER BY t.created_at DESC LIMIT 300`,
      )) put({ id: `ticket:${t.id}`, type: 'support', severity: t.urgent ? 'critical' : 'warning', title: t.urgent ? 'Urgent report: someone may be in danger' : 'Unhappy feedback to answer', text: `${t.full_name}: ${t.topic} (${t.short_code}).`, at: t.created_at, link: `/support/${t.id}` }, t.status !== 'RESOLVED', t.resolved_at);
    }
    if (allowed.has('trip')) {
      const alerts = (Object.keys(REVIEW_TEXT) as ReviewKind[]).filter((k) => REVIEW_TEXT[k].level === 'alert');
      for (const v of await this.q(
        `SELECT v.id, v.kind, v.created_at, v.resolved_at, r.short_code FROM trip_reviews v JOIN rides r ON r.id = v.ride_id
          WHERE v.kind = ANY($1) AND (v.resolved_at IS NULL OR v.resolved_at > now() - ${window}) ORDER BY v.created_at DESC LIMIT 300`, [alerts],
      )) {
        const t = REVIEW_TEXT[v.kind as ReviewKind];
        put({ id: `review:${v.id}`, type: 'trip', severity: t.severity, title: t.title, text: `Trip ${v.short_code}.`, at: v.created_at, link: '/trip-reviews' }, v.resolved_at == null, v.resolved_at);
      }
    }
    if (allowed.has('vehicle')) {
      for (const v of await this.q(
        `SELECT e.id, e.status, e.reason, e.created_at, v.id AS vehicle_id, v.plate,
                (e.id = (SELECT max(l.id) FROM vehicle_status_events l WHERE l.vehicle_id = e.vehicle_id)) AS is_latest
           FROM vehicle_status_events e JOIN vehicles v ON v.id = e.vehicle_id
          WHERE e.status = 'suspended' AND (e.created_at > now() - ${window} OR e.id = (SELECT max(l.id) FROM vehicle_status_events l WHERE l.vehicle_id = e.vehicle_id))
          ORDER BY e.id DESC LIMIT 300`,
      )) put({ id: `vehicle:${v.vehicle_id}:${v.id}`, type: 'vehicle', severity: 'warning', title: 'Vehicle suspended', text: `${v.plate}: ${v.reason}`, at: v.created_at, link: `/vehicles/${v.vehicle_id}` }, v.is_latest, null);
    }
    if (allowed.has('payment')) {
      for (const p of await this.q(
        `SELECT p.id, p.amount_kobo, p.created_at, p.status, p.updated_at, u.full_name FROM payout_requests p JOIN users u ON u.id = p.driver_id
          WHERE p.status = 'PENDING_APPROVAL' OR p.updated_at > now() - ${window} ORDER BY p.created_at DESC LIMIT 300`,
      )) put({ id: `payout:${p.id}`, type: 'payment', severity: 'info', title: 'Payout waiting for approval', text: `${p.full_name} asked for ${naira(p.amount_kobo)}.`, at: p.created_at, link: '/finances/payouts' }, p.status === 'PENDING_APPROVAL', p.updated_at);
      for (const a of await this.q(
        `SELECT a.id, a.kind, a.amount_kobo, a.created_at, a.status, COALESCE(a.approved_at, a.settled_at, a.created_at) AS done_at, u.full_name FROM ledger_adjustments a JOIN users u ON u.id = a.user_id
          WHERE a.status = 'PENDING_APPROVAL' OR COALESCE(a.approved_at, a.settled_at, a.created_at) > now() - ${window} ORDER BY a.created_at DESC LIMIT 300`,
      )) put({ id: `adjust:${a.id}`, type: 'payment', severity: 'info', title: 'Adjustment waiting for approval', text: `${a.kind} of ${naira(a.amount_kobo)} for ${a.full_name}.`, at: a.created_at, link: '/finances/adjustments' }, a.status === 'PENDING_APPROVAL', a.done_at);
    }
    if (allowed.has('support')) {
      // a driver says the cash for a trip was not handed over: it stays open until support settles it
      for (const c of await this.q(
        `SELECT i.ride_id, i.status, i.opened_at, i.resolved_at, r.short_code, d.full_name FROM ride_cash_issues i JOIN rides r ON r.id = i.ride_id JOIN users d ON d.id = i.driver_id
          WHERE i.status IN ('OPEN', 'BILL_PENDING') OR i.resolved_at > now() - ${window} ORDER BY i.opened_at DESC LIMIT 300`,
      )) {
        const stale = c.status === 'OPEN' && Date.now() - new Date(c.opened_at).getTime() > 7 * 86_400_000;
        put({ id: `cash:${c.ride_id}`, type: 'support', severity: stale ? 'warning' : 'info', title: stale ? 'Cash not received: over 7 days' : 'Driver says the cash was not received', text: `${c.full_name} on trip ${c.short_code}.`, at: c.opened_at, link: '/cash-issues' }, c.status === 'OPEN' || c.status === 'BILL_PENDING', c.resolved_at);
      }
    }
    if (allowed.has('bonus')) {
      for (const b of await this.q(
        `SELECT b.id, b.kind, b.amount_kobo, b.created_at, b.status, b.decided_at, u.full_name FROM bonus_awards b JOIN users u ON u.id = b.user_id
          WHERE b.status = 'PENDING' OR b.decided_at > now() - ${window} ORDER BY b.created_at DESC LIMIT 300`,
      )) put({ id: `bonus:${b.id}`, type: 'bonus', severity: 'info', title: 'Bonus waiting for approval', text: `${b.kind === 'maintenance' ? 'Maintenance bonus' : 'Referral bonus'} of ${naira(b.amount_kobo)} for ${b.full_name}.`, at: b.created_at, link: '/setup/bonus-awards' }, b.status === 'PENDING', b.decided_at);
    }

    const byNewest = (a: KeptNotice, b: KeptNotice) => +new Date(b.at) - +new Date(a.at);
    open.sort(byNewest);
    resolved.sort((a, b) => +new Date(b.resolvedAt ?? b.at) - +new Date(a.resolvedAt ?? a.at));
    const [{ now, seen }] = await this.q<{ now: Date; seen: Date | null }>(`SELECT now() AS now, (SELECT seen_at FROM staff_notification_seen WHERE staff_id = $1) AS seen`, [staffId]);
    const since = seen ? +new Date(seen) : 0;
    return { now, unread: open.filter((n) => +new Date(n.at) > since).length, open, resolved: resolved.slice(0, 200) };
  }

  /** The person has looked at the list: what is open now no longer counts as new for them (and only for them). */
  async markSeen(staffId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO staff_notification_seen (staff_id, seen_at) VALUES ($1, now()) ON CONFLICT (staff_id) DO UPDATE SET seen_at = EXCLUDED.seen_at`,
      [staffId],
    );
  }
}
