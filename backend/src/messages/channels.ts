import { Logger } from '@nestjs/common';
import { classifyTermii, termiiConfigFromEnv, TermiiError } from '../auth/termii.sender';

/** What goes into the Termii email template: its subject, the person's first name, and the message text. */
export interface Email { to: string; subject: string; name: string; message: string; role: 'rider' | 'driver' | 'staff' }

/** Sends one email. Throws when it could not be handed over. `configured` is false when it is not set up (then nothing is attempted). */
export interface EmailSender { readonly configured: boolean; send(mail: Email): Promise<void> }
/** Sends one text message to a phone number in +234 form. */
export interface SmsSender { readonly configured: boolean; send(phone: string, text: string): Promise<void> }

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
export const SMS_SENDER = Symbol('SMS_SENDER');

/**
 * What Termii needs to send a WELCOME email: the key, the id of your email configuration (the sending address), and a template id. Welcome emails
 * use Termii's "email product notification" API, which (unlike the sign-in code email) requires a template made on the dashboard. A rider and a
 * driver can each have their own template (TERMII_EMAIL_TEMPLATE_ID_RIDER / _DRIVER); TERMII_EMAIL_TEMPLATE_ID is used for a role with none of its own.
 */
export function termiiEmailConfig(env: NodeJS.ProcessEnv = process.env, role?: 'rider' | 'driver' | 'staff') {
  const base = termiiConfigFromEnv(env);
  const configurationId = env.TERMII_EMAIL_CONFIG_ID?.trim();
  const shared = env.TERMII_EMAIL_TEMPLATE_ID?.trim();
  const own = (r: 'rider' | 'driver' | 'staff') => (r === 'rider' ? env.TERMII_EMAIL_TEMPLATE_ID_RIDER : r === 'staff' ? env.TERMII_EMAIL_TEMPLATE_ID_STAFF : env.TERMII_EMAIL_TEMPLATE_ID_DRIVER)?.trim() || shared;
  const templateId = role ? own(role) : (own('rider') || own('driver'));
  return base && configurationId && templateId ? { ...base, configurationId, templateId } : null;
}

/** Reads Termii's answer: a refusal, or a 200 whose body says it failed. Returns Termii's message id when it was accepted. */
async function termiiCall(http: typeof fetch, url: string, body: unknown, timeoutMs: number): Promise<void> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const res = await http(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal });
    const text = await res.text();
    if (!res.ok) throw classifyTermii(res.status, text);
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* an empty answer is taken as sent */ }
    if (json && json.code !== undefined && String(json.code).toLowerCase() !== 'ok') throw classifyTermii(400, text);
  } finally {
    clearTimeout(timer);
  }
}

const tidy = (e: unknown, log: Logger, what: string): Error => {
  if (e instanceof TermiiError) { log.warn(`${what} not sent: ${e.failure}`); return new Error(`Termii: ${e.failure}`); }
  log.warn(`${what} not sent: ${e instanceof Error ? e.name : 'error'}`);
  return new Error('Termii could not be reached');
};

/**
 * Email through Termii's email API (POST /api/templates/send-email). Termii sends from a TEMPLATE made on its dashboard, with named variables. Make one
 * template with the variables {{name}} and {{message}} (the message text is passed as {{message}}), note its id and the id of your email
 * configuration (the sending address), and set TERMII_EMAIL_TEMPLATE_ID and TERMII_EMAIL_CONFIG_ID. The key and ids are read from the environment and never logged.
 */
export class TermiiEmailSender implements EmailSender {
  private readonly log = new Logger('TermiiEmailSender');
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly http: typeof fetch = fetch) {}

  get configured() { return termiiEmailConfig(this.env) !== null; } // true when at least one role has a template

  async send(mail: Email): Promise<void> {
    const c = termiiEmailConfig(this.env, mail.role);
    if (!c) throw new Error('email is not set up for this kind of account');
    try {
      await termiiCall(this.http, `${c.emailBaseUrl ?? c.baseUrl}/api/templates/send-email`, {
        api_key: c.emailApiKey ?? c.apiKey, email: mail.to, subject: mail.subject, email_configuration_id: c.configurationId, template_id: c.templateId,
        // `placeholder` is the variable the live Termii template is built on (it refused every email without it); `name` and `message` stay for a template that uses them
        variables: { name: mail.name, message: mail.message, placeholder: mail.message },
      }, c.timeoutMs);
    } catch (e) { throw tidy(e, this.log, 'email'); }
  }
}

/** Plain texts through Termii (the same account that sends sign-in codes). */
export class TermiiSmsSender implements SmsSender {
  private readonly log = new Logger('TermiiSmsSender');
  constructor(private readonly env: NodeJS.ProcessEnv = process.env, private readonly http: typeof fetch = fetch) {}

  get configured() { return termiiConfigFromEnv(this.env) !== null; }

  async send(phone: string, text: string): Promise<void> {
    const c = termiiConfigFromEnv(this.env);
    if (!c) throw new Error('text messages are not set up');
    try {
      await termiiCall(this.http, `${c.baseUrl}/api/sms/send`, { api_key: c.apiKey, to: phone.replace(/^\+/, ''), from: c.senderId, channel: c.channel, type: 'plain', sms: text }, c.timeoutMs);
    } catch (e) { throw tidy(e, this.log, 'text'); }
  }
}
