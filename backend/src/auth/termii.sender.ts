import { Logger } from '@nestjs/common';
import { OtpChannel, OtpSender, otpTestMode } from './auth.types';
import { otpSettings } from './otp.config';

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface TermiiConfig {
  apiKey: string;
  /** Your account's own address, shown on the Termii dashboard (for example https://v3.api.termii.com). */
  baseUrl: string;
  /** The sender name the phone shows. It must be approved on your Termii account. */
  senderId: string;
  /** "generic" works for every network; "dnd" reaches numbers that block promotions but costs more. */
  channel: string;
  timeoutMs: number;
  /** The sending address made on the Termii dashboard (the one used for email codes and for welcome emails). Without it, email codes are off. */
  emailConfigurationId?: string;
  /** A second Termii account for EMAIL only (its own key, and its own address if it has one). Left out, email goes through the same account as texts. */
  emailApiKey?: string;
  emailBaseUrl?: string;
}

/** Reads the settings from the environment. Returns null when the key is missing. */
export function termiiConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TermiiConfig | null {
  const apiKey = env.TERMII_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.TERMII_BASE_URL?.trim() || 'https://api.ng.termii.com').replace(/\/+$/, ''),
    senderId: env.TERMII_SENDER_ID?.trim() || 'N-Alert',
    channel: env.TERMII_CHANNEL?.trim() || 'generic',
    timeoutMs: Number(env.TERMII_TIMEOUT_MS ?? 8000),
    emailConfigurationId: env.TERMII_EMAIL_CONFIG_ID?.trim() || undefined,
    emailApiKey: env.TERMII_EMAIL_API_KEY?.trim() || undefined,
    emailBaseUrl: env.TERMII_EMAIL_BASE_URL?.trim().replace(/\/+$/, '') || undefined,
  };
}

/** Why Termii did not send, in terms the operator can act on. The person is only ever told "could not send the code". */
export type TermiiFailure = 'bad_key' | 'sender_not_approved' | 'no_balance' | 'invalid_number' | 'rate_limited' | 'unavailable' | 'refused';

export class TermiiError extends Error {
  constructor(readonly failure: TermiiFailure, message: string) {
    super(message);
  }
}

/** Reads Termii's refusal. Only the status and Termii's own words are kept: never the key or the code. */
export function classifyTermii(status: number, text: string): TermiiError {
  const said = text.slice(0, 200).replace(/\s+/g, ' ');
  const t = said.toLowerCase();
  const failure: TermiiFailure =
    status === 429 ? 'rate_limited'
    : status >= 500 ? 'unavailable'
    : status === 401 || status === 403 || t.includes('api key') || t.includes('unauthor') ? 'bad_key'
    : t.includes('sender') ? 'sender_not_approved'
    : t.includes('balance') || t.includes('insufficient') ? 'no_balance'
    : t.includes('phone') || t.includes('number') || t.includes('invalid recipient') ? 'invalid_number'
    : 'refused';
  return new TermiiError(failure, `Termii answered ${status} (${failure}): ${said}`);
}

/**
 * Sends one-time codes through Termii. The code itself is never logged; failures log only the status and Termii's reply.
 *  - text:  POST /api/sms/send (the plain SMS API; we make the code and check it ourselves).
 *  - email: POST /api/email/otp/send with api_key, email_address, code and email_configuration_id (Termii's Email Token API). It needs only the email
 *    configuration made on the dashboard, NOT a template id. Termii cannot verify these codes for us either, so we check them ourselves.
 * A request is sent ONCE. A timeout or a 5xx may still have delivered (and billed) the message, so retrying could charge twice; the person asks
 * again after the cooldown instead.
 */
export class TermiiOtpSender implements OtpSender {
  private readonly log = new Logger('TermiiOtpSender');

  constructor(private readonly config: TermiiConfig, private readonly http: Fetch = fetch as unknown as Fetch) {}

  emailAvailable(): boolean { return !!this.config.emailConfigurationId; }

  async send(phone: string, code: string, channel: OtpChannel, email?: string): Promise<void> {
    if (otpTestMode()) return; // fixed test code: nothing to send
    let path: string;
    let body: Record<string, string>;
    if (channel === 'email') {
      if (!email || !this.config.emailConfigurationId) throw new TermiiError('refused', 'email codes are not set up (TERMII_EMAIL_CONFIG_ID)');
      path = '/api/email/otp/send';
      body = { api_key: this.config.emailApiKey ?? this.config.apiKey, email_address: email, code, email_configuration_id: this.config.emailConfigurationId };
    } else {
      path = '/api/sms/send';
      body = {
        api_key: this.config.apiKey, to: phone.replace(/^\+/, ''), from: this.config.senderId, channel: this.config.channel, type: 'plain', // Termii wants 234803..., no plus sign
        sms: `Your 9jaRide Pro code is ${code}. It expires in ${Math.round(otpSettings().ttlSeconds / 60)} minutes. Do not share it with anyone.`,
      };
    }
    try {
      const id = await this.once(path, body, channel === 'email' ? this.config.emailBaseUrl : undefined);
      this.log.debug(`${channel} code accepted (message ${id ?? 'unknown'})`);
    } catch (e) {
      if (e instanceof TermiiError) this.log.error(`${channel} code not sent: ${e.message}`);
      throw e;
    }
  }

  /** One call to Termii. Termii can answer 200 with an error in the body, so the body is read too. Returns Termii's message id. */
  private async once(path: string, body: unknown, baseUrl?: string): Promise<string | null> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.config.timeoutMs);
    try {
      const res = await this.http((baseUrl ?? this.config.baseUrl) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: abort.signal });
      const text = await res.text();
      if (!res.ok) throw classifyTermii(res.status, text);
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* an empty or non-JSON 200 is taken as sent */ }
      if (json && json.code !== undefined && String(json.code).toLowerCase() !== 'ok') throw classifyTermii(400, text);
      return json?.message_id ?? json?.pinId ?? null;
    } catch (e) {
      if (e instanceof TermiiError) throw e;
      throw new TermiiError('unavailable', `Termii could not be reached: ${e instanceof Error ? e.name : 'error'}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
