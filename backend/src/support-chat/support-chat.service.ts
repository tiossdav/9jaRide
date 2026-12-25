import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Pool } from 'pg';
import { PG_POOL } from '../common/infra.module';
import { SupportService, Topic } from '../support/support.service';
import { ACCOUNT_REPLY, ARTICLES, HelpArticle, NOT_SURE_REPLY, PAYMENT_REPLY, SAFETY_REPLY, STATUS_NONE } from './help-articles';

export const chatEnabled = () => process.env.SUPPORT_BOT === 'rules';
export const RETENTION_DAYS = 30; // the privacy policy says 30 days

export type Intent = 'safety' | 'account_compromise' | 'payment_dispute' | 'trip_status' | 'article' | 'unsure';
export interface ChatReply {
  text: string;
  intent: Intent;
  articleId: string | null;
  /** What the app may offer next: pass to a person, or open the SOS button. */
  actions: ('handoff' | 'sos')[];
  /** Set when the bot has already made a ticket (safety, account, payment). */
  ticket: { id: string; code: string } | null;
}

const SAFETY = /\b(accident|crash(ed)? into|attack(ed)?|robb?(ed|ery)|kidnap(ped|ping)?|assault(ed)?|threat(en(ed|ing)?)?|weapon|gun|knife|emergency|unsafe|in danger|harass(ed|ment)?|help me)\b/i;
const COMPROMISE = /\b(hack(ed)?|someone (else )?(is )?(using|signed|logged)|not me|stolen phone|my phone (was )?stolen|unknown (phone|device|trip))\b/i;
const DISPUTE = /\b(charged twice|double charge|overcharg(ed|e)|refund|money (was )?(deducted|taken|missing)|debited|payout (missing|not received)|did not receive my (money|payout))\b/i;
const STATUS = /\b((where|what).{0,20}\b(my )?(ride|trip|driver|rider)\b|status of (my )?(ride|trip)|my (last )?(ride|trip) status)\b/i;

/** Plain words for a trip's state. */
const STATE_WORDS: Record<string, string> = {
  SCHEDULED: 'is scheduled', REQUESTED: 'has been requested', SEARCHING_DRIVER: 'is looking for a driver', NO_DRIVER_FOUND: 'ended because no driver was found',
  DRIVER_ASSIGNED: 'has a driver on the way', DRIVER_ARRIVED: 'has a driver waiting at the pickup', TRIP_STARTED: 'is under way', TRIP_COMPLETED: 'is completed',
  CANCELLED_BY_RIDER: 'was cancelled by the rider', CANCELLED_BY_DRIVER: 'was cancelled by the driver', CANCELLED_BY_SYSTEM: 'was cancelled',
};

/** The best help answer for what was typed: longer matching phrases count for more. Null when nothing matches well enough to answer. */
export function findArticle(text: string, role: 'rider' | 'driver'): HelpArticle | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ')} `;
  let best: { a: HelpArticle; score: number } | null = null;
  for (const a of ARTICLES) {
    if (!a.who.includes(role)) continue;
    const score = a.keywords.reduce((n, k) => (t.includes(` ${k} `) ? n + k.split(' ').length + 1 : n), 0);
    if (score > 0 && (!best || score > best.score)) best = { a, score };
  }
  return best && best.score >= 2 ? best.a : null;
}

/**
 * A rules-based help chat. It answers from approved text, looks up only the CALLER'S OWN latest trip, and passes anything serious to a person as a normal
 * support ticket. It cannot refund, change an account, approve anything, or touch a trip or payment. Nothing typed is sent to any outside service, and the
 * words are only ever compared with patterns (so there is nothing in a message that could instruct it to do something else).
 */
@Injectable()
export class SupportChatService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool, private readonly support: SupportService) {}

  async history(userId: string) {
    const { rows } = await this.pool.query(`SELECT id, sender, body, created_at FROM support_chat_messages WHERE user_id = $1 ORDER BY id DESC LIMIT 40`, [userId]);
    return rows.reverse().map((r) => ({ id: Number(r.id), from: r.sender as 'user' | 'bot', text: r.body as string, at: r.created_at as Date }));
  }

  async ask(userId: string, role: 'rider' | 'driver', text: string): Promise<ChatReply> {
    const said = text.trim().slice(0, 500);
    const messageId = await this.save(userId, 'user', said, null, null);
    const reply = await this.answer(userId, role, said, messageId);
    await this.save(userId, 'bot', reply.text, reply.articleId, reply.intent);
    return reply;
  }

  private async answer(userId: string, role: 'rider' | 'driver', said: string, messageId: number): Promise<ChatReply> {
    const base = { articleId: null as string | null, ticket: null as ChatReply['ticket'] };
    // One ticket per kind per hour: repeating "help me" does not flood the team.
    const hour = new Date().toISOString().slice(0, 13);
    const escalate = (kind: string, topic: Topic, urgent: boolean) =>
      this.support.raise(userId, role, `chat-${kind}-${hour}`, { topic, urgent, message: `[From the help chat] ${said}` });

    if (SAFETY.test(said)) return { ...base, intent: 'safety', text: SAFETY_REPLY, actions: ['sos', 'handoff'], ticket: await escalate('safety', 'safety', true) };
    if (COMPROMISE.test(said)) return { ...base, intent: 'account_compromise', text: ACCOUNT_REPLY, actions: ['handoff'], ticket: await escalate('account', 'account', true) };
    if (DISPUTE.test(said)) return { ...base, intent: 'payment_dispute', text: PAYMENT_REPLY, actions: ['handoff'], ticket: await escalate('payment', 'payment', false) };
    if (STATUS.test(said)) return { ...base, intent: 'trip_status', text: await this.tripStatus(userId), actions: ['handoff'] };
    const article = findArticle(said, role);
    if (article) return { ...base, intent: 'article', articleId: article.id, text: article.text, actions: ['handoff'] };
    return { ...base, intent: 'unsure', text: NOT_SURE_REPLY, actions: ['handoff'] };
  }

  /** Only the caller's own latest trip: the id comes from the sign-in, never from what was typed. */
  private async tripStatus(userId: string): Promise<string> {
    const r = (await this.pool.query(`SELECT short_code, status, created_at FROM rides WHERE rider_id = $1 OR driver_id = $1 ORDER BY created_at DESC LIMIT 1`, [userId])).rows[0];
    return r ? `Your latest trip (${r.short_code}) ${STATE_WORDS[r.status] ?? 'is recorded'}. Open it in the app for the details.` : STATUS_NONE;
  }

  /** Pass the conversation to a person: a normal support ticket holding what the caller typed recently. Asking twice for the same words makes one ticket. */
  async handoff(userId: string, role: 'rider' | 'driver'): Promise<{ id: string; code: string }> {
    const { rows } = await this.pool.query(`SELECT id, body, created_at FROM support_chat_messages WHERE user_id = $1 AND sender = 'user' AND created_at > now() - interval '24 hours' ORDER BY id DESC LIMIT 6`, [userId]);
    if (!rows.length) throw new NotFoundException({ code: 'nothing_to_pass_on', message: 'Tell me what the problem is first, then I can pass it to a person.' });
    const words = rows.reverse().map((r) => `- ${r.body}`).join('\n').slice(0, 1900);
    return this.support.raise(userId, role, `chat-handoff-${rows[rows.length - 1].id}`, { topic: 'other', message: `[From the help chat]\n${words}` });
  }

  private async save(userId: string, sender: 'user' | 'bot', body: string, article: string | null, intent: string | null): Promise<number> {
    const { rows } = await this.pool.query(`INSERT INTO support_chat_messages (user_id, sender, body, article, intent) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [userId, sender, body, article, intent]);
    return Number(rows[0].id);
  }

  @Cron('30 3 * * *')
  async purgeOld(): Promise<number> {
    const r = await this.pool.query(`DELETE FROM support_chat_messages WHERE created_at < now() - make_interval(days => $1)`, [RETENTION_DAYS]);
    return r.rowCount ?? 0;
  }
}
