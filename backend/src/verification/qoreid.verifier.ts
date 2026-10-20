import { Logger } from '@nestjs/common';
import { LicenceLookup, LicenceVerifier } from './licence.verifier';

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

export interface QoreIdConfig {
  baseUrl: string;
  clientId: string;
  secret: string;
  timeoutMs: number;
}

export function qoreIdConfigFromEnv(env: NodeJS.ProcessEnv = process.env): QoreIdConfig {
  const clientId = env.QOREID_CLIENT_ID?.trim();
  const secret = env.QOREID_SECRET?.trim();
  if (!clientId || !secret) throw new Error('LICENCE_PROVIDER is "qoreid" but QOREID_CLIENT_ID or QOREID_SECRET is not set');
  return { baseUrl: (env.QOREID_BASE_URL?.trim() || 'https://api.qoreid.com').replace(/\/+$/, ''), clientId, secret, timeoutMs: Number(env.QOREID_TIMEOUT_MS ?? 10_000) };
}

/** "7200 secs" -> 7200. QoreID states the lifetime in its answer, so it is read from there and never assumed. */
export function lifetimeSeconds(expiresIn: unknown, fallback = 3600): number {
  const n = typeof expiresIn === 'number' ? expiresIn : parseInt(String(expiresIn ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Keeps one access token for everyone and renews it by itself: a little before it runs out (after 80% of its life), and once more if QoreID says 401 anyway.
 * If many checks need a token at once, one asks and the rest wait for that answer.
 */
export class QoreIdToken {
  private token: string | null = null;
  private renewAt = 0;
  private inflight: Promise<string> | null = null;
  constructor(private readonly config: QoreIdConfig, private readonly http: Fetch, private readonly now: () => number = Date.now) {}

  async get(): Promise<string> {
    if (this.token && this.now() < this.renewAt) return this.token;
    return (this.inflight ??= this.mint().finally(() => { this.inflight = null; }));
  }

  /** The token was refused: forget it so the next call gets a new one. */
  invalidate() { this.token = null; this.renewAt = 0; }

  private async mint(): Promise<string> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.config.timeoutMs);
    try {
      const res = await this.http(`${this.config.baseUrl}/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ clientId: this.config.clientId, secret: this.config.secret }), signal: abort.signal,
      });
      const text = await res.text();
      if (res.status < 200 || res.status > 299) throw new Error(`token request answered ${res.status}`);
      const json = JSON.parse(text) as { accessToken?: string; expiresIn?: unknown };
      if (!json.accessToken) throw new Error('token answer had no accessToken');
      this.token = json.accessToken;
      this.renewAt = this.now() + lifetimeSeconds(json.expiresIn) * 1000 * 0.8;
      return this.token;
    } finally { clearTimeout(timer); }
  }
}

/** Looks a driver's licence up with QoreID. Never logs the number, the names or anything from the record. */
export class QoreIdLicenceVerifier implements LicenceVerifier {
  readonly name = 'qoreid';
  private readonly log = new Logger('QoreIdLicenceVerifier');
  private readonly token: QoreIdToken;
  constructor(private readonly config: QoreIdConfig, private readonly http: Fetch = fetch as unknown as Fetch, token?: QoreIdToken) {
    this.token = token ?? new QoreIdToken(config, http);
  }

  async lookup(input: { number: string; firstName: string; lastName: string }): Promise<LicenceLookup> {
    try {
      const first = await this.call(input);
      if (first.status !== 401) return this.read(first.status, first.text);
      // the token was refused (cut short, or another environment's): get a new one and ask once more
      this.token.invalidate();
      const again = await this.call(input);
      return this.read(again.status, again.text);
    } catch (e) {
      const note = e instanceof Error ? e.name + (e.message.startsWith('token') ? `: ${e.message}` : '') : 'error';
      this.log.warn(`licence lookup not completed: ${note}`);
      return { outcome: 'unavailable', note };
    }
  }

  private async call({ number, firstName, lastName }: { number: string; firstName: string; lastName: string }) {
    const bearer = await this.token.get();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.config.timeoutMs);
    try {
      const res = await this.http(`${this.config.baseUrl}/v1/ng/identities/drivers-license/${encodeURIComponent(number)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ firstname: firstName, lastname: lastName }), signal: abort.signal,
      });
      return { status: res.status, text: await res.text() };
    } finally { clearTimeout(timer); }
  }

  private read(status: number, text: string): LicenceLookup {
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const reference = json?.id != null ? String(json.id) : null;
    if (status === 200) {
      const r = json?.drivers_license;
      const verified = json?.status?.status === 'verified' || !!r;
      if (!verified || !r) return { outcome: 'unavailable', note: 'answer without a record' };
      return {
        outcome: 'found', reference,
        record: { firstName: String(r.firstname ?? ''), lastName: String(r.lastname ?? ''), birthdate: isoDate(r.birthdate), expiryDate: isoDate(r.expiry_date) },
      };
    }
    if (status === 404) return { outcome: 'not_found', reference };
    if (status === 400 || status === 422) return { outcome: 'rejected', note: `provider refused the request (${status})` };
    // 401 after a fresh token, 403, 424 (their dependency failed), 429, 5xx: nothing was billed, try again later
    return { outcome: 'unavailable', note: `provider answered ${status}` };
  }
}

/** The record's dates come as text in a few shapes; keep only a real YYYY-MM-DD. */
export function isoDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim()) ?? /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(v.trim());
  if (!m) return null;
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  const iso = `${y}-${mo}-${d}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}
