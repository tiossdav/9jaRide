import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { PushService } from '../push/push.service';
import { EMAIL_SENDER, EmailSender, SMS_SENDER, SmsSender } from './channels';
import { applicationReceivedTemplate, driverWelcomeEmail, fillTemplate, welcomeSmsTemplate, welcomeTemplate } from './welcome.templates';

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
   * A driver's vehicle payment plan reached zero: tell them, in their Inbox and by notification, once per plan (the unique key makes a retry,
   * a double tap or a second settlement do nothing). Never throws.
   */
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
      const id = (await this.pool.query(`SELECT id FROM user_messages WHERE user_id = $1 AND dedupe_key = 'welcome'`, [userId])).rows[0]?.id as string | undefined;
      if (id) await this.deliver(id, 'email');
    } catch (e) { this.log.error(`welcome email check failed for ${userId}: ${e}`); }
  }

  /**
   * One attempt on one channel for one message. The delivery row is created first, and only the call that created it sends: two calls at the same
   * moment, or a repeat later, find the row and stop. Nothing is written when the channel is not set up or the person has no number or address,
   * so the message can still go once they do.
   */
  private async deliver(messageId: string, channel: 'sms' | 'email'): Promise<void> {
    try {
      const sender = channel === 'sms' ? this.sms : this.email;
      if (!sender.configured) return;
      const m = (await this.pool.query(
        `SELECT m.kind, m.title, m.body, u.role, u.full_name, u.phone, u.email FROM user_messages m JOIN users u ON u.id = m.user_id WHERE m.id = $1`, [messageId])).rows[0];
      if (!m) return;
      const to = channel === 'sms' ? (m.phone as string | null) : (m.email as string | null);
      if (!to) return;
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
      if (channel === 'sms') await this.sms.send(to, fillTemplate(welcomeSmsTemplate(m.role), m.full_name));
      else {
        // a driver's welcome EMAIL has its own, longer wording; everything else is emailed as it is shown in the Inbox
        const mail = m.kind === 'welcome' && m.role === 'driver' ? driverWelcomeEmail() : { title: m.title, body: m.body };
        await this.email.send({ to, subject: mail.title, name: (m.full_name.trim().split(/\s+/)[0] ?? ''), message: m.kind === 'welcome' && m.role === 'driver' ? fillTemplate(mail.body, m.full_name) : mail.body, role: m.role });
      }
      await this.pool.query(`UPDATE message_deliveries SET status = 'SENT', attempts = attempts + 1, detail = NULL, attempted_at = now() WHERE message_id = $1 AND channel = $2`, [messageId, channel]);
    } catch (e) {
      await this.pool.query(
        `UPDATE message_deliveries SET status = 'FAILED', attempts = attempts + 1, detail = $3, attempted_at = now() WHERE message_id = $1 AND channel = $2`,
        [messageId, channel, String((e as Error).message ?? 'failed').slice(0, 200)]);
    }
  }

  /** Tries again, a few minutes later and at most three times in all, the texts and emails that failed in the last day. */
  async retryFailed(): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT d.message_id, d.channel, m.title, m.body, u.role, u.full_name, u.phone, u.email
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
