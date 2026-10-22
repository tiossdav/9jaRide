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
    return (await this.lookupDetailed(input)).lookup;
  }

  /** The same look-up, with the HTTP status and QoreID's own answer (pictures and long values cut) for the admin inspection page. */
  async lookupDetailed(input: { number: string; firstName: string; lastName: string }): Promise<{ lookup: LicenceLookup; httpStatus: number | null; body: string | null; photo?: string | null }> {
    try {
      let r = await this.call(input);
      // the token was refused (cut short, or another environment's): get a new one and ask once more
      if (r.status === 401) { this.token.invalidate(); r = await this.call(input); }
      let photo: string | null = null;
      try { const rec = JSON.parse(r.text)?.drivers_license; if (r.status === 200 && rec && typeof rec === 'object') photo = readPhoto(rec); } catch { /* not JSON */ }
      return { lookup: this.read(r.status, r.text), httpStatus: r.status, body: shortBody(r.text), photo };
    } catch (e) {
      const note = e instanceof Error ? e.name + (e.message.startsWith('token') ? `: ${e.message}` : '') : 'error';
      this.log.warn(`licence lookup not completed: ${note}`);
      return { lookup: { outcome: 'unavailable', note }, httpStatus: null, body: null };
    }
  }

  /**
   * For the admin inspection page only (testing): looks a NIN up and hands back QoreID's answer as it came, minus any picture or signature. Billed like any
   * lookup. Nothing in onboarding calls this.
   */
  async inspectNin({ nin, firstName, lastName }: { nin: string; firstName: string; lastName: string }): Promise<NinInspection> {
    const ask = async () => {
      const bearer = await this.token.get();
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), this.config.timeoutMs);
      try {
        const res = await this.http(`${this.config.baseUrl}/v1/ng/identities/nin/${encodeURIComponent(nin)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${bearer}` },
          body: JSON.stringify({ firstname: firstName, lastname: lastName }), signal: abort.signal,
        });
        return { status: res.status, text: await res.text() };
      } finally { clearTimeout(timer); }
    };
    try {
      let r = await ask();
      if (r.status === 401) { this.token.invalidate(); r = await ask(); }
      return readNin(r.status, r.text);
    } catch (e) {
      return { outcome: 'unavailable', httpStatus: null, reference: null, note: e instanceof Error ? e.name + (e.message.startsWith('token') ? `: ${e.message}` : '') : 'error', returned: null };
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

/** QoreID's answer as text for a person to read: values that are long (a picture) are cut, and the whole is capped. */
export function shortBody(text: string): string | null {
  const t = (text ?? '').replace(/"[^"]{300,}"/g, '"(long value left out)"').trim();
  return t ? t.slice(0, 1500) : null;
}

/** What a NIN look-up answered, for the inspection page. `returned` is the record's own fields as QoreID sent them (text and numbers only, no pictures). */
export interface NinInspection {
  outcome: 'found' | 'not_found' | 'unavailable' | 'rejected';
  httpStatus: number | null;
  reference: string | null;
  note: string | null;
  returned: Record<string, string> | null;
  /** QoreID's answer as text (long values cut). */
  body?: string | null;
  /** The record's photograph as a data address, when QoreID sent one that looks like a picture and is not huge. Shown to the admin, never stored. */
  photo?: string | null;
}

/** Fields that carry a picture or a signature are never passed on, and long text is cut. */
const NOT_SHOWN = /photo|image|picture|signature|base64|thumb/i;

/** A photograph in a record: the field called photo, image or picture, as base64 text of a sensible size. Anything else is ignored. */
export function readPhoto(rec: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(rec)) {
    if (!/^(photo|image|picture)$/i.test(k) || typeof v !== 'string') continue;
    const raw = v.replace(/^data:image\/[a-z]+;base64,/i, '');
    if (raw.length < 100 || raw.length > 900_000 || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) continue;
    const type = raw.startsWith('iVBOR') ? 'png' : 'jpeg';
    return `data:image/${type};base64,${raw.replace(/\s/g, '')}`;
  }
  return null;
}

export function readNin(status: number, text: string): NinInspection {
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const reference = json?.id != null ? String(json.id) : null;
  if (status === 200) {
    const rec = json?.nin;
    if (!rec || typeof rec !== 'object') return { outcome: 'unavailable', httpStatus: status, reference, note: 'answer without a record', returned: null, body: shortBody(text) };
    const returned: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec as Record<string, unknown>)) {
      if (NOT_SHOWN.test(k) || (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')) continue;
      returned[k] = String(v).slice(0, 200);
    }
    return { outcome: 'found', httpStatus: status, reference, note: null, returned, body: shortBody(text), photo: readPhoto(rec as Record<string, unknown>) };
  }
  if (status === 404) return { outcome: 'not_found', httpStatus: status, reference, note: null, returned: null, body: shortBody(text) };
  if (status === 400 || status === 422) return { outcome: 'rejected', httpStatus: status, reference, note: `provider refused the request (${status})`, returned: null, body: shortBody(text) };
  return { outcome: 'unavailable', httpStatus: status, reference, note: `provider answered ${status}`, returned: null, body: shortBody(text) };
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
