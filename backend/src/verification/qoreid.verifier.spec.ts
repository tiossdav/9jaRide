import { Fetch, isoDate, lifetimeSeconds, QoreIdLicenceVerifier, QoreIdToken, qoreIdConfigFromEnv } from './qoreid.verifier';

const config = { baseUrl: 'https://api.test', clientId: 'id', secret: 'secret', timeoutMs: 1000 };
const reply = (status: number, body: unknown = {}) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const found = { id: 7, status: { state: 'complete', status: 'verified' }, drivers_license: { driversLicense: 'ABC123', firstname: 'Ada', lastname: 'Okafor', birthdate: '1990-03-04', expiry_date: '2028-03-12' } };

/** A scripted QoreID: answers token requests and licence requests from lists. */
function fake(opts: { tokens?: Array<{ status: number; body: unknown }>; lookups?: Array<{ status: number; body: unknown } | 'timeout'> } = {}) {
  const tokens = [...(opts.tokens ?? [])];
  const lookups = [...(opts.lookups ?? [])];
  const calls: Array<{ url: string; auth?: string; body?: string }> = [];
  const http: Fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, body: init.body });
    if (url.endsWith('/token')) { const t = tokens.shift() ?? { status: 201, body: { accessToken: `t${calls.length}`, expiresIn: '7200 secs', tokenType: 'Bearer' } }; return reply(t.status, t.body); }
    const l = lookups.shift() ?? { status: 200, body: found };
    if (l === 'timeout') { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    return reply(l.status, l.body);
  };
  return { http, calls, tokenCalls: () => calls.filter((c) => c.url.endsWith('/token')).length };
}
const input = { number: 'ABC123', firstName: 'Ada', lastName: 'Okafor' };

describe('token handling', () => {
  it('reads the lifetime from the answer ("7200 secs") and falls back when it is unreadable', () => {
    expect(lifetimeSeconds('7200 secs')).toBe(7200);
    expect(lifetimeSeconds(3600)).toBe(3600);
    expect(lifetimeSeconds('soon')).toBe(3600);
    expect(lifetimeSeconds(undefined, 60)).toBe(60);
  });

  it('keeps one token for many checks, and renews it after 80% of its life', async () => {
    let now = 1_000_000;
    const f = fake();
    const t = new QoreIdToken(config, f.http, () => now);
    const a = await t.get();
    now += 7200 * 1000 * 0.79; // still fresh
    expect(await t.get()).toBe(a);
    expect(f.tokenCalls()).toBe(1);
    now += 7200 * 1000 * 0.02; // past 80%
    expect(await t.get()).not.toBe(a);
    expect(f.tokenCalls()).toBe(2);
  });

  it('asks once when many checks need a token at the same moment', async () => {
    const f = fake();
    const t = new QoreIdToken(config, f.http);
    const all = await Promise.all([t.get(), t.get(), t.get(), t.get()]);
    expect(new Set(all).size).toBe(1);
    expect(f.tokenCalls()).toBe(1);
  });

  it('does not keep a failed token request, so the next check tries again', async () => {
    const f = fake({ tokens: [{ status: 500, body: 'down' }] });
    const t = new QoreIdToken(config, f.http);
    await expect(t.get()).rejects.toThrow(/500/);
    await expect(t.get()).resolves.toBeTruthy();
  });

  it('refuses to start without keys', () => {
    expect(() => qoreIdConfigFromEnv({})).toThrow(/QOREID_CLIENT_ID/);
    expect(qoreIdConfigFromEnv({ QOREID_CLIENT_ID: 'a', QOREID_SECRET: 'b' }).baseUrl).toBe('https://api.qoreid.com');
  });
});

describe('licence lookup', () => {
  it('sends the number in the address, the names in the body and the token as Bearer', async () => {
    const f = fake();
    const r = await new QoreIdLicenceVerifier(config, f.http).lookup(input);
    const call = f.calls.find((c) => c.url.includes('/v1/ng/identities/drivers-license/'))!;
    expect(call.url).toBe('https://api.test/v1/ng/identities/drivers-license/ABC123');
    expect(call.auth).toMatch(/^Bearer t/);
    expect(JSON.parse(call.body!)).toEqual({ firstname: 'Ada', lastname: 'Okafor' });
    expect(r).toEqual({ outcome: 'found', reference: '7', record: { firstName: 'Ada', lastName: 'Okafor', birthdate: '1990-03-04', expiryDate: '2028-03-12' } });
  });

  it('maps 404 to not found, 400 to rejected, and everything else to unavailable (nothing billed)', async () => {
    for (const [status, outcome] of [[404, 'not_found'], [400, 'rejected'], [424, 'unavailable'], [503, 'unavailable'], [500, 'unavailable'], [429, 'unavailable'], [403, 'unavailable']] as const) {
      const f = fake({ lookups: [{ status, body: {} }] });
      expect((await new QoreIdLicenceVerifier(config, f.http).lookup(input)).outcome).toBe(outcome);
    }
  });

  it('treats a timeout, and a 200 with no record, as unavailable', async () => {
    expect((await new QoreIdLicenceVerifier(config, fake({ lookups: ['timeout'] }).http).lookup(input)).outcome).toBe('unavailable');
    expect((await new QoreIdLicenceVerifier(config, fake({ lookups: [{ status: 200, body: { status: { status: 'pending' } } }] }).http).lookup(input)).outcome).toBe('unavailable');
  });

  it('on a 401 gets a new token and asks once more', async () => {
    const f = fake({ lookups: [{ status: 401, body: {} }, { status: 200, body: found }] });
    const r = await new QoreIdLicenceVerifier(config, f.http).lookup(input);
    expect(r.outcome).toBe('found');
    expect(f.tokenCalls()).toBe(2);
  });

  it('gives up after the second 401 (it will be asked again later)', async () => {
    const f = fake({ lookups: [{ status: 401, body: {} }, { status: 401, body: {} }] });
    expect((await new QoreIdLicenceVerifier(config, f.http).lookup(input)).outcome).toBe('unavailable');
  });

  it('reads dates written in a few ways', () => {
    expect(isoDate('2028-03-12')).toBe('2028-03-12');
    expect(isoDate('2028-03-12T00:00:00Z')).toBe('2028-03-12');
    expect(isoDate('12/03/2028')).toBe('2028-03-12');
    expect(isoDate('not a date')).toBeNull();
    expect(isoDate(undefined)).toBeNull();
  });
});
