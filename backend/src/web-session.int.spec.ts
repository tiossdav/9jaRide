import { bootApp } from './testing/harness.testing';

// The website keeps a driver signed in with an HttpOnly cookie that holds the refresh token; apps and the admin portal are unchanged.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const SITE = 'https://site.test';

suite('website sign-in cookie', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  const saved = process.env.WEBSITE_ORIGIN;
  beforeAll(async () => { process.env.WEBSITE_ORIGIN = SITE; h = await bootApp({ otpMode: 'test' }); }, 60_000);
  afterAll(async () => { process.env.WEBSITE_ORIGIN = saved; await h.close(); });

  const cookieOf = (res: { headers: Record<string, unknown> }): string | undefined => {
    const all = ([] as string[]).concat((res.headers['set-cookie'] as string[] | string | undefined) ?? []);
    return all.find((c) => c.startsWith('ninja_rt='));
  };
  const valueOf = (setCookie: string) => setCookie.split(';')[0];

  async function register(origin?: string) {
    const phone = h.newPhone();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone }).expect(200);
    const ticket = await h.http().post('/auth/otp/verify').send({ phone, code: h.codes.get(phone) }).expect(422);
    const req = h.http().post('/auth/register');
    if (origin) req.set('Origin', origin);
    return req.send({ registrationTicket: ticket.body.registrationTicket, role: 'driver', fullName: 'Cookie Driver' }).expect(200);
  }

  it('gives the website its refresh token in an HttpOnly cookie and keeps it out of the page', async () => {
    const res = await register(SITE);
    const c = cookieOf(res)!;
    expect(c).toBeDefined();
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(c).toMatch(/Path=\/auth/);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(valueOf(c).split('=')[1]);
  });

  it('leaves the apps alone: tokens in the body, no cookie', async () => {
    const res = await register();
    expect(cookieOf(res)).toBeUndefined();
    expect(res.body.refreshToken).toBeTruthy();
  });

  it('does not treat another website as the website', async () => {
    const res = await register('https://evil.test');
    expect(cookieOf(res)).toBeUndefined();
    expect(res.body.refreshToken).toBeTruthy();
  });

  it('signs the website back in from the cookie alone, and rotates it each time', async () => {
    const first = valueOf(cookieOf(await register(SITE))!);
    const a = await h.http().post('/auth/refresh').set('Origin', SITE).set('Cookie', first).send({}).expect(200);
    expect(a.body.refreshToken).toBeUndefined();
    const second = valueOf(cookieOf(a)!);
    expect(second).not.toBe(first);
    const me = await h.http().get('/me').set(h.auth(a.body.accessToken)).expect(200);
    expect(me.body.role).toBe('driver');
    await h.http().post('/auth/refresh').set('Origin', SITE).set('Cookie', second).send({}).expect(200);
  });

  it('refuses the cookie without the website origin, a missing cookie, and a made-up one (clearing it)', async () => {
    const c = valueOf(cookieOf(await register(SITE))!);
    await h.http().post('/auth/refresh').set('Cookie', c).send({}).expect(401); // another site making the browser spend the cookie
    await h.http().post('/auth/refresh').set('Origin', 'https://evil.test').set('Cookie', c).send({}).expect(401);
    await h.http().post('/auth/refresh').set('Origin', SITE).send({}).expect(401);
    const bad = await h.http().post('/auth/refresh').set('Origin', SITE).set('Cookie', 'ninja_rt=nonsense').send({}).expect(401);
    expect(cookieOf(bad)).toMatch(/ninja_rt=;/); // removed from the browser
  });

  it('still lets an app use a body token, as before', async () => {
    const res = await register();
    const r = await h.http().post('/auth/refresh').send({ refreshToken: res.body.refreshToken }).expect(200);
    expect(r.body.refreshToken).toBeTruthy();
    expect(cookieOf(r)).toBeUndefined();
  });

  it('signs out for good: the session is revoked and the cookie removed', async () => {
    const c = valueOf(cookieOf(await register(SITE))!);
    const out = await h.http().post('/auth/logout').set('Origin', SITE).set('Cookie', c).send({}).expect(204);
    expect(cookieOf(out)).toMatch(/ninja_rt=;/);
    await h.http().post('/auth/refresh').set('Origin', SITE).set('Cookie', c).send({}).expect(401);
  });
});
