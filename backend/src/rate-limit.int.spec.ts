import { randomUUID } from 'crypto';
import { bootApp, uniquePng } from './testing/harness.testing';

// The ceilings on how often a route may be called, through the real app and the real cache. (The other specs switch them off: they call the same
// routes again and again from one address, as no real user does.)
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('rate limits', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ rateLimit: true }); }, 60_000);
  afterAll(async () => { await h.close(); });

  const wrongLogin = (ip: string) => h.http().post('/auth/staff/login').set('X-Forwarded-For', ip).send({ email: `nobody-${randomUUID()}@example.test`, password: 'not a real password' });

  it('turns away the 16th staff sign-in from one address in ten minutes, and says how long to wait', async () => {
    const ip = h.freshIp();
    for (let i = 0; i < 15; i++) await wrongLogin(ip).expect(401);
    const r = await wrongLogin(ip).expect(429);
    expect(r.body).toMatchObject({ code: 'rate_limited', message: 'too many requests, wait a moment and try again' });
    expect(r.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('counts each address on its own', async () => {
    const busy = h.freshIp();
    for (let i = 0; i < 15; i++) await wrongLogin(busy).expect(401);
    await wrongLogin(busy).expect(429);
    await wrongLogin(h.freshIp()).expect(401); // another address is not affected
  });

  it('never turns away the health checks that monitors and the deploy tool call all the time', async () => {
    const ip = h.freshIp();
    for (let i = 0; i < 80; i++) await h.http().get('/health').set('X-Forwarded-For', ip).expect(200);
    for (let i = 0; i < 80; i++) await h.http().get('/live').set('X-Forwarded-For', ip).expect(200);
  });

  it('slows someone signed in who calls one route over and over, and not anyone else', async () => {
    const d = await h.login('driver');
    const other = await h.login('driver');
    const upload = (token: string) => h.http().post('/files').set(h.auth(token)).attach('file', uniquePng(), 'p.png');
    for (let i = 0; i < 30; i++) await upload(d.token).expect(201);
    const r = await upload(d.token).expect(429);
    expect(r.body.code).toBe('rate_limited');
    await upload(other.token).expect(201);
    // other routes of the same person are not touched by the ceiling on uploads
    await h.http().get('/me').set(h.auth(d.token)).expect(200);
  }, 120_000);

  it('keeps the payment provider\'s webhook out of it: a refused webhook is a payment that is not credited', async () => {
    // an unsigned call is refused for its signature (401), never for being too frequent (429)
    for (let i = 0; i < 70; i++) {
      const res = await h.http().post('/webhooks/paystack').set('X-Forwarded-For', '203.0.113.9').send({ event: 'charge.success', data: {} });
      expect(res.status).not.toBe(429);
    }
  });
});
