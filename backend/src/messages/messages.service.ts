import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { PushService } from '../push/push.service';
import { EMAIL_SENDER, EmailSender, SMS_SENDER, SmsSender } from './channels';
import { DEFAULT_REMINDER_DAYS, changesRequestedMessage, REMINDER_WEEKLY_UNTIL_DAYS, applicationReceivedTemplate, driverWelcomeEmail, fillTemplate, incompleteReminder, incompleteReminderSms, reminderDays, welcomeSmsTemplate, welcomeTemplate } from './welcome.templates';

/** What staff set on the admin dashboard for the reminders to drivers who have not sent their application. */
export interface ReminderSettings {
  enabled: boolean;
  /** The days after sign-up of the first reminders (one to three); a weekly one follows until eight weeks. */
  afterDays: number[];
  /** When this reminder schedule began. Everyone who signed up earlier has their clock start here, so nobody is sent a pile of reminders at once. Set by the first run. */
  goLiveAt?: string | null;
}

export interface InboxMessage { id: string; kind: string; title: string; body: string; createdAt: Date; read: boolean }

/**
 * Messages for a person. Four channels:
 *  - the in-app Inbox (always: the message is saved first, so it is there whether or not a notification could be delivered);
 *  - a push notification, only when Firebase is configured on the server AND the person's phone has registered for pushes.
 *  - a text message (SMS) and an email, both through Termii. Each is attempted only when it is set up AND the
 *    person has a number or an address, at most once per message (message_deliveries), and a failure is recorded and retried a few times.
 */
@Injectable()
export class MessagesService {
  private readonly log = new Logger(MessagesService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly push: PushService,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  /**
   * A short security email to a team member about their own account (a password change, a change of access). Never carries a password. Returns whether it was
   * handed over; never throws, because the action it reports must go ahead even when the email cannot be sent.
   */
  async staffNotice(input: { email: string; fullName: string; subject: string; message: string }): Promise<boolean> {
    if (!this.email.configured) return false;
    const first = input.fullName.trim().split(/\s+/)[0] || 'there';
    try {
      await this.email.send({ to: input.email, subject: input.subject, name: first, message: input.message, role: 'staff' });
      return true;
    } catch (e) {
      this.log.warn(`staff notice email not sent: ${e instanceof Error ? e.message : 'error'}`);
      return false;
    }
  }

  /**
   * Invites a new team member by email: that they were added, in which role, where to sign in, and their one-time password (which only works until they
   * choose their own, at their first sign-in). Returns whether the email was handed over; never throws, because an invite whose email could not be sent
   * must still create the account (the administrator then passes the password on themselves).
   */
  async teamInvite(input: { email: string; fullName: string; roleLabel: string; invitedBy: string; oneTimePassword: string }): Promise<boolean> {
    if (!this.email.configured) return false;
    const first = input.fullName.trim().split(/\s+/)[0] || 'there';
    const site = process.env.ADMIN_ORIGIN?.trim();
    const message = `${input.invitedBy} has added you to the 9jaRide team as ${input.roleLabel}. ${site ? `Sign in at ${site}` : 'Sign in to the admin portal'} with this email address and your one-time password: ${input.oneTimePassword}`
      + '. You will be asked to choose your own password straight away, and the one-time password stops working after that. If you were not expecting this, ignore this email.';
    try {
      await this.email.send({ to: input.email, subject: 'You have been invited to join the 9jaRide team', name: first, message, role: 'staff' });
      return true;
    } catch (e) {
      this.log.warn(`team invite email not sent: ${e instanceof Error ? e.message : 'error'}`);
      return false;
    }
  }

  /**
   * The welcome message, once per person for ever. The row's unique key makes a second call (a retried sign-up, a double tap, a later
   * sign-in) do nothing, and the notification goes out only when the row was really created. Never throws: a welcome that cannot be sent
   * must not stop someone from signing up.
   */
  async welcome(user: { id: string; role: 'rider' | 'driver'; fullName: string }): Promise<boolean> {
    try {
      const t = welcomeTemplate(user.role);
      const body = fillTemplate(t.body, user.fullName);
      const { rowCount } = await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'welcome', $2, $3, 'welcome') ON CONFLICT DO NOTHING`,
        [user.id, t.title, body],
      );
      if (!rowCount) return false;
      // A new account has usually not registered its phone for pushes yet, so this is best effort; the Inbox is the sure channel.
      await this.push.toUser(user.id, { type: 'message', title: t.title, body }).catch((e) => this.log.warn(`welcome notification not sent: ${e}`));
      const id = (await this.pool.query(`SELECT id FROM user_messages WHERE user_id = $1 AND dedupe_key = 'welcome'`, [user.id])).rows[0].id as string;
      await this.deliver(id, 'sms');
      // The welcome email too (when they gave an address; a driver who gives it later in the application gets it then, see emailKnown). A driver's separate
      // approval email comes later, from driverApproved.
      await this.deliver(id, 'email');
      return true;
    } catch (e) {
      this.log.error(`welcome message failed for ${user.id}: ${e}`);
      return false;
    }
  }

  /**
   * A driver's application was sent: tell them it was received, in their Inbox and by email, once per application (the unique key makes a retry,
   * a double tap or a second device do nothing). Never throws: a notice that cannot be sent must not fail the application.
   */
  async applicationReceived(userId: string, applicationId: string): Promise<boolean> {
    try {
      const u = (await this.pool.query(`SELECT full_name FROM users WHERE id = $1`, [userId])).rows[0];
      if (!u) return false;
      const t = applicationReceivedTemplate();
      const body = fillTemplate(t.body, u.full_name as string);
      const made = await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'application', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
        [userId, t.title, body, `application-received:${applicationId}`],
      );
      if (!made.rowCount) return false;
      await this.push.toUser(userId, { type: 'message', title: t.title, body }).catch((e) => this.log.warn(`application notification not sent: ${e}`));
      // In the Inbox and as a notification only: the driver's email is the welcome email (driverWelcomeEmail), which already says the application was
      // received. A second email with the same news would only be noise.
      return true;
    } catch (e) {
      this.log.error(`application-received message failed for ${userId}: ${e}`);
      return false;
    }
  }

  /**
   * Staff asked an applicant to correct their documents: they get the text at once (and the same words in their Inbox). One message per request, keyed by the
   * moment of the decision, so a retry or a double click sends nothing twice while a later, second request does send again. The push notification is sent by
   * the decision itself. Never throws: a text that cannot be sent must not stop staff from making the request.
   */
  async changesRequested(userId: string, applicationId: string, decidedAt: Date): Promise<boolean> {
    try {
      const t = changesRequestedMessage();
      const made = await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'changes_requested', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
        [userId, t.title, t.body, `changes-requested:${applicationId}:${decidedAt.toISOString()}`],
      );
      if (!made.rowCount) return false;
      await this.deliver(made.rows[0].id as string, 'sms');
      return true;
    } catch (e) {
      this.log.error(`changes-requested message failed for ${userId}: ${e}`);
      return false;
    }
  }

  /**
   * A driver's vehicle payment plan reached zero: tell them, in their Inbox and by notification, once per plan (the unique key makes a retry,
   * a double tap or a second settlement do nothing). Never throws.
   */
  /** A short notice in someone's Inbox, with a push. Sent once per `dedupeKey`. Never throws: a notice must not undo what it reports. */
  async notice(userId: string, app: 'rider' | 'driver', kind: string, title: string, body: string, dedupeKey: string): Promise<boolean> {
    try {
      const made = await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id`,
        [userId, kind, title, body, dedupeKey],
      );
      if (!made.rowCount) return false;
      await this.push.toUser(userId, { type: 'message', title, body }, app).catch((e) => this.log.warn(`notice push not sent: ${e}`));
      return true;
    } catch (e) {
      this.log.error(`notice ${dedupeKey} failed for ${userId}: ${e}`);
      return false;
    }
  }

  async vehiclePlanCompleted(userId: string, planId: string): Promise<boolean> {
    try {
      const title = 'Your vehicle payment plan is complete';
      const body = 'The balance you were paying toward your vehicle has been set aside in full, so nothing more will be taken from your earnings for it. Open 9jaRide Pro to see your Vehicle Payment Savings history.';
      const made = await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'vehicle_plan', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
        [userId, title, body, `vehicle-plan-completed:${planId}`],
      );
      if (!made.rowCount) return false;
      await this.push.toUser(userId, { type: 'message', title, body }, 'driver').catch((e) => this.log.warn(`plan completion notification not sent: ${e}`));
      return true;
    } catch (e) {
      this.log.error(`vehicle plan completion message failed for ${userId}: ${e}`);
      return false;
    }
  }

  /**
   * The person's email address became known (they gave it at sign-up, or a driver gave it in their application): send the welcome email, if one has not
   * been sent. Safe to call as often as you like.
   */
  async emailKnown(userId: string): Promise<void> {
    try {
      const id = (await this.pool.query(`SELECT m.id FROM user_messages m JOIN users u ON u.id = m.user_id WHERE m.user_id = $1 AND m.dedupe_key = 'welcome'`, [userId])).rows[0]?.id as string | undefined;
      if (id) await this.deliver(id, 'email');
    } catch (e) { this.log.error(`welcome email check failed for ${userId}: ${e}`); }
  }

  /**
   * A driver's application was APPROVED: their onboarding is complete, so now their approval email goes out, once. It is its own message (kind approved, shown in
   * their Inbox too), separate from the welcome they got at sign-up, so the one does not use up the other's once-only mark. Email only: the approval already
   * sends a notification. Nothing is written if mail is not set up or they have no address. Never throws: approving a driver must not fail over an email.
   */
  async driverApproved(userId: string): Promise<void> {
    try {
      const u = (await this.pool.query(`SELECT full_name FROM users WHERE id = $1 AND role = 'driver'`, [userId])).rows[0];
      if (!u) return;
      const t = driverWelcomeEmail();
      await this.pool.query(
        `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'approved', $2, $3, 'approved') ON CONFLICT DO NOTHING`,
        [userId, t.title, fillTemplate(t.body, u.full_name as string)]);
      const id = (await this.pool.query(`SELECT id FROM user_messages WHERE user_id = $1 AND dedupe_key = 'approved'`, [userId])).rows[0].id as string;
      await this.deliver(id, 'email');
    } catch (e) { this.log.error(`approval email failed for ${userId}: ${e}`); }
  }

  /**
   * One attempt on one channel for one message. The delivery row is created first, and only the call that created it sends: two calls at the same
   * moment, or a repeat later, find the row and stop. Nothing is written when the channel is not set up or the person has no number or address,
   * so the message can still go once they do.
   */
  private async deliver(messageId: string, channel: 'sms' | 'email'): Promise<void> {
    try {
      const sender = channel === 'sms' ? this.sms : this.email;
      if (!sender.configured) {
        // nothing is written (the message can still go once it is set up), but the server log says why this one did not go
        this.log.warn(`${channel} for message ${messageId} not sent: ${channel === 'sms' ? 'text messages are not set up (TERMII_API_KEY is not set)' : 'email is not set up (no Termii email template is configured)'}`);
        return;
      }
      const m = (await this.pool.query(
        `SELECT m.kind, m.title, m.body, u.role, u.full_name, u.phone, u.email FROM user_messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1`, [messageId])).rows[0];
      if (!m) return;
      const to = channel === 'sms' ? (m.phone as string | null) : (m.email as string | null);
      if (!to) {
        this.log.warn(`${channel} for message ${messageId} not sent: that person has no ${channel === 'sms' ? 'phone number' : 'email address'} on their account`);
        return;
      }
      const claimed = await this.pool.query(
        `INSERT INTO message_deliveries (message_id, channel, status) VALUES ($1, $2, 'PENDING') ON CONFLICT DO NOTHING RETURNING 1`, [messageId, channel]);
      if (!claimed.rowCount) return;
      await this.attempt(messageId, channel, m, to);
    } catch (e) {
      this.log.error(`could not send the ${channel} for message ${messageId}: ${e}`);
    }
  }

  private async attempt(messageId: string, channel: 'sms' | 'email', m: { kind: string; title: string; body: string; role: 'rider' | 'driver'; full_name: string }, to: string): Promise<void> {
    try {
      if (channel === 'sms') await this.sms.send(to, m.kind === 'reminder' ? fillTemplate(incompleteReminderSms(), m.full_name) : m.kind === 'changes_requested' ? m.body : fillTemplate(welcomeSmsTemplate(m.role), m.full_name));
      else {
        // an email says what the Inbox says: the message's own title and body
        await this.email.send({ to, subject: m.title, name: (m.full_name.trim().split(/\s+/)[0] ?? ''), message: m.body, role: m.role });
      }
      await this.pool.query(`UPDATE message_deliveries SET status = 'SENT', attempts = attempts + 1, detail = NULL, attempted_at = now() WHERE message_id = $1 AND channel = $2`, [messageId, channel]);
    } catch (e) {
      this.log.warn(`${channel} for message ${messageId} failed: ${String((e as Error).message ?? 'failed').slice(0, 200)}`);
      await this.pool.query(
        `UPDATE message_deliveries SET status = 'FAILED', attempts = attempts + 1, detail = $3, attempted_at = now() WHERE message_id = $1 AND channel = $2`,
        [messageId, channel, String((e as Error).message ?? 'failed').slice(0, 200)]);
    }
  }

  /** The reminder settings in force: what staff saved, or three reminders at 1, 3 and 7 days. */
  async reminderSettings(): Promise<ReminderSettings> {
    const v = (await this.pool.query(`SELECT value FROM app_config WHERE key = 'driver_reminders'`)).rows[0]?.value as Partial<ReminderSettings> | undefined;
    const days = Array.isArray(v?.afterDays) && v.afterDays.every((d) => Number.isInteger(d)) ? v.afterDays : DEFAULT_REMINDER_DAYS;
    return { enabled: v?.enabled !== false, afterDays: days, goLiveAt: typeof v?.goLiveAt === 'string' ? v.goLiveAt : null };
  }

  /** Saves new reminder settings: up to three days-after-sign-up, each 1 to 60 and each later than the one before. Nothing else is accepted. */
  async saveReminderSettings(staffId: string, input: { enabled: unknown; afterDays: unknown }): Promise<ReminderSettings> {
    const days = input.afterDays;
    if (typeof input.enabled !== 'boolean') throw new BadRequestException('say whether reminders are on');
    if (!Array.isArray(days) || days.length < 1 || days.length > 3 || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 60)) {
      throw new BadRequestException({ code: 'reminder_days', message: 'Give one to three whole numbers of days, each from 1 to 60.' });
    }
    if (days.some((d, i) => i > 0 && d <= days[i - 1])) throw new BadRequestException({ code: 'reminder_days', message: 'Each reminder must come on a later day than the one before.' });
    const value: ReminderSettings = { enabled: input.enabled, afterDays: days as number[], goLiveAt: (await this.reminderSettings()).goLiveAt ?? null }; // saving never moves the start
    await this.pool.query(
      `INSERT INTO app_config (key, value, updated_by) VALUES ('driver_reminders', $1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(value), staffId]);
    return value;
  }

  /** When the schedule began: set once, by the first run, so every earlier sign-up starts its clock then. */
  private async reminderGoLive(settings: ReminderSettings): Promise<Date> {
    if (settings.goLiveAt) return new Date(settings.goLiveAt);
    const now = new Date();
    await this.pool.query(
      `INSERT INTO app_config (key, value) VALUES ('driver_reminders', $1)
       ON CONFLICT (key) DO UPDATE SET value = jsonb_set(app_config.value, '{goLiveAt}', to_jsonb($2::text), true) WHERE app_config.value->>'goLiveAt' IS NULL`,
      [JSON.stringify({ ...settings, goLiveAt: now.toISOString() }), now.toISOString()]);
    return new Date((await this.reminderSettings()).goLiveAt ?? now);
  }

  /**
   * Reminds drivers who signed up but never sent an application: on the days staff chose (reminderSettings), then one every week until eight weeks after their
   * clock started (ten at most). Each is its own message with its own key, so a repeated run sends nothing twice, and none is made within 20 hours of the one
   * before, so a job that was down for a while does not send everything at once. A person's clock starts at their sign-up, or at go-live for those who signed up
   * before it. The first three go by text, email and Inbox; the weekly ones by email (text only when there is no address) and Inbox. It stops for anyone with an
   * application of any kind or a suspended account. REMINDER_MAX_AGE_DAYS (unset: everyone) leaves out sign-ups older than that. Returns how many reminders were made. Never throws.
   */
  async remindIncomplete(): Promise<number> {
    let n = 0;
    try {
      const settings = await this.reminderSettings();
      if (!settings.enabled) return 0;
      const goLive = await this.reminderGoLive(settings);
      const hours = reminderDays(settings.afterDays).map((d) => d * 24);
      const maxAge = Number(process.env.REMINDER_MAX_AGE_DAYS);
      const limit = Math.max(1, Number(process.env.REMINDER_BATCH) || 200);
      // Only those whose next reminder is already due, so the limit never fills up with people who are not.
      const { rows } = await this.pool.query(
        `SELECT u.id, u.full_name, u.email, c.sent
           FROM users u
           CROSS JOIN LATERAL (SELECT count(*)::int AS sent FROM user_messages m WHERE m.user_id = u.id AND m.kind = 'reminder') c
          WHERE u.role = 'driver' AND u.status = 'active'
            AND c.sent < cardinality($1::int[]) AND GREATEST(u.created_at, $2::timestamptz) <= now() - ($1::int[])[c.sent + 1] * interval '1 hour'
            AND ($3::int <= 0 OR u.created_at > now() - ($3::int * interval '1 day'))
            AND NOT EXISTS (SELECT 1 FROM driver_applications a WHERE a.driver_id = u.id)
            AND NOT EXISTS (SELECT 1 FROM user_messages m WHERE m.user_id = u.id AND m.kind = 'reminder' AND m.created_at > now() - interval '20 hours')
          ORDER BY GREATEST(u.created_at, $2::timestamptz), u.created_at LIMIT $4`,
        [hours, goLive, Number.isFinite(maxAge) ? Math.floor(maxAge) : 0, limit]);
      for (const u of rows) {
        const stage = u.sent as number;
        const weekly = stage >= settings.afterDays.length;
        const t = incompleteReminder(stage);
        const body = fillTemplate(t.body, u.full_name as string);
        const made = await this.pool.query(
          `INSERT INTO user_messages (user_id, kind, title, body, dedupe_key) VALUES ($1, 'reminder', $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
          [u.id, t.title, body, `incomplete-application:${stage + 1}`]);
        if (!made.rowCount) continue;
        n++;
        const id = made.rows[0].id as string;
        if (!weekly) {
          await this.push.toUser(u.id, { type: 'message', title: t.title, body }, 'driver').catch((e) => this.log.warn(`reminder notification not sent: ${e}`));
          await this.deliver(id, 'sms');
          await this.deliver(id, 'email');
        } else if (u.email) await this.deliver(id, 'email');
        else await this.deliver(id, 'sms'); // nobody is skipped for having no address: the weekly one reaches them by text
      }
    } catch (e) { this.log.error(`incomplete-application reminders failed: ${e}`); }
    return n;
  }

  /** What the admin page shows before and while the reminders run: who is waiting, how many could be emailed, and the days. Reads only. */
  async reminderPreview(): Promise<{ eligible: number; withEmail: number; withoutEmail: number; alreadyReminded: number; days: number[]; goLiveAt: string | null; stopAfterDays: number }> {
    const settings = await this.reminderSettings();
    const [r] = (await this.pool.query(
      `SELECT count(*)::int AS eligible, count(*) FILTER (WHERE u.email IS NOT NULL)::int AS with_email,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM user_messages m WHERE m.user_id = u.id AND m.kind = 'reminder'))::int AS reminded
         FROM users u WHERE u.role = 'driver' AND u.status = 'active' AND NOT EXISTS (SELECT 1 FROM driver_applications a WHERE a.driver_id = u.id)`)).rows;
    return { eligible: r.eligible, withEmail: r.with_email, withoutEmail: r.eligible - r.with_email, alreadyReminded: r.reminded, days: reminderDays(settings.afterDays), goLiveAt: settings.goLiveAt ?? null, stopAfterDays: REMINDER_WEEKLY_UNTIL_DAYS };
  }

  /**
   * Sends one of the reminders (1 to 4; the fourth is the weekly one), as a driver would get it, to the signed-in administrator's own sign-in address, so the wording and
   * the mail set-up can be seen. It goes only to that address (never one typed in), writes no message or delivery row, and counts toward nothing.
   */
  async sendReminderTest(staffId: string, stage = 1): Promise<{ sentTo: string; stage: number }> {
    if (!this.email.configured) throw new BadRequestException({ code: 'mail_not_set_up', message: 'Email is not set up on the server, so nothing can be sent.' });
    const n = Number.isInteger(stage) && stage >= 1 && stage <= 4 ? stage : 1;
    const staff = (await this.pool.query(`SELECT email, full_name FROM staff_users WHERE id = $1`, [staffId])).rows[0] as { email: string; full_name: string } | undefined;
    if (!staff) throw new BadRequestException('your account was not found');
    const t = incompleteReminder(n - 1);
    try {
      await this.email.send({ to: staff.email, subject: t.title, name: staff.full_name.trim().split(/\s+/)[0] ?? '', message: fillTemplate(t.body, staff.full_name), role: 'driver' });
    } catch (e) {
      throw new BadRequestException({ code: 'mail_failed', message: `The email could not be sent: ${String((e as Error).message ?? 'failed').slice(0, 160)}` });
    }
    return { sentTo: staff.email, stage: n };
  }


  /** Tries again, a few minutes later and at most three times in all, the texts and emails that failed in the last day. */
  async retryFailed(): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT d.message_id, d.channel, m.kind, m.title, m.body, u.role, u.full_name, u.phone, u.email
         FROM message_deliveries d JOIN user_messages m ON m.id = d.message_id JOIN users u ON u.id = m.user_id
        WHERE d.status = 'FAILED' AND d.attempts < 3 AND d.attempted_at < now() - interval '5 minutes' AND d.attempted_at > now() - interval '1 day' LIMIT 50`);
    let n = 0;
    for (const r of rows) {
      const channel = r.channel as 'sms' | 'email';
      const to = channel === 'sms' ? r.phone : r.email;
      if (!to || !(channel === 'sms' ? this.sms : this.email).configured) continue;
      // claim it for this attempt, so two instances never both retry the same one
      const got = await this.pool.query(`UPDATE message_deliveries SET status = 'PENDING', attempted_at = now() WHERE message_id = $1 AND channel = $2 AND status = 'FAILED' RETURNING 1`, [r.message_id, channel]);
      if (!got.rowCount) continue;
      await this.attempt(r.message_id, channel, r, to);
      n++;
    }
    return n;
  }

  async list(userId: string): Promise<{ unread: number; items: InboxMessage[] }> {
    const { rows } = await this.pool.query(
      `SELECT id, kind, title, body, created_at, read_at FROM user_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [userId]);
    const items = rows.map((r) => ({ id: r.id as string, kind: r.kind as string, title: r.title as string, body: r.body as string, createdAt: r.created_at as Date, read: r.read_at !== null }));
    return { unread: items.filter((i) => !i.read).length, items };
  }

  async markRead(userId: string, id: string): Promise<void> {
    await this.pool.query(`UPDATE user_messages SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL`, [id, userId]);
  }
}
