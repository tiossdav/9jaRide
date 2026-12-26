import { bootApp } from '../testing/harness.testing';

// Real Postgres; codes are captured by a stand-in sender in the test harness, so nothing is sent and nothing is charged.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('sign-in codes: text and email, limits, cooldown, and no phone calls', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ otpMode: 'live' }); }, 60_000);
  afterAll(() => h.close());
  const KEYS = ['OTP_COOLDOWN_SECONDS', 'OTP_LIMIT_15MIN', 'OTP_LIMIT_HOUR', 'OTP_LIMIT_DAY', 'OTP_LIMIT_IP_HOUR', 'OTP_MAX_ATTEMPTS', 'OTP_TTL_SECONDS'];
  beforeEach(() => { for (const k of KEYS) delete process.env[k]; process.env.OTP_COOLDOWN_SECONDS = '0'; h.sent.length = 0; Object.assign(h.channels, { otpEmail: true, failOtp: false }); });
  afterAll(() => { for (const k of KEYS) delete process.env[k]; });

  const ask = (phone: string, body: object = {}, ip = h.freshIp()) => h.http().post('/auth/otp/request').set('X-Forwarded-For', ip).send({ phone, ...body });
  const codeFor = (phone: string) => h.sent.filter((s) => s.phone === phone).at(-1)!.code;
  /** A rider who already has an account, optionally with an email saved on it. */
  async function rider(email?: string) {
    const u = await h.login('rider');
    if (email) await h.pool.query(`UPDATE users SET email = $1 WHERE id = $2`, [email, u.id]);
    await h.pool.query(`DELETE FROM otp_challenges WHERE phone = $1`, [u.phone]); // the sign-in used to create them is not part of what a spec counts
    h.sent.length = 0;
    return u;
  }

  describe('text codes', () => {
    it('sends a six-digit code by text, accepts it once, and refuses a second use', async () => {
      const u = await rider();
      const r = await ask(u.phone).expect(200);
      expect(r.body).toMatchObject({ sent: true, sentTo: 'sms', maskedEmail: null, codeLength: 6, expiresInSeconds: 300 });
      expect(h.sent).toHaveLength(1);
      expect(h.sent[0].channel).toBe('sms');
      expect(codeFor(u.phone)).toMatch(/^\d{6}$/);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: codeFor(u.phone) }).expect(200);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: codeFor(u.phone) }).expect(401); // used up
    });

    it('lets the expiry and the number of wrong guesses be set, and kills the code after that many', async () => {
      process.env.OTP_MAX_ATTEMPTS = '2';
      const u = await rider();
      await ask(u.phone).expect(200);
      const real = codeFor(u.phone);
      const wrong = real === '000000' ? '111111' : '000000';
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: wrong }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: wrong }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: real }).expect(401); // locked, even with the right code

      process.env.OTP_TTL_SECONDS = '60';
      const v = await rider();
      const r = await ask(v.phone).expect(200);
      expect(r.body.expiresInSeconds).toBe(60);
      await h.pool.query(`UPDATE otp_challenges SET expires_at = now() - interval '1 second' WHERE phone = $1`, [v.phone]);
      await h.http().post('/auth/otp/verify').send({ phone: v.phone, code: codeFor(v.phone) }).expect(401); // expired
    });

    it('a code asked for later replaces the earlier one', async () => {
      const u = await rider();
      await ask(u.phone).expect(200);
      const first = codeFor(u.phone);
      await ask(u.phone).expect(200);
      const second = codeFor(u.phone);
      if (first !== second) await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: first }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: second }).expect(200);
    });
  });

  describe('email codes', () => {
    it('goes to the address saved on the account, with its own channel, and signs the person in', async () => {
      const u = await rider('ada.obi@example.com');
      const r = await ask(u.phone, { channel: 'email' }).expect(200);
      expect(r.body).toMatchObject({ sent: true, sentTo: 'email', maskedEmail: 'a***@example.com' });
      expect(h.sent).toEqual([{ phone: u.phone, code: expect.stringMatching(/^\d{6}$/), channel: 'email', email: 'ada.obi@example.com' }]);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: codeFor(u.phone) }).expect(200);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: codeFor(u.phone) }).expect(401);
    });

    it('is refused, with nothing sent and no text in its place, when the account has no email, and says the same for an unknown number', async () => {
      const u = await rider();
      const none = await ask(u.phone, { channel: 'email' }).expect(400);
      expect(none.body.code).toBe('email_code_unavailable');
      const unknown = await ask(h.newPhone(), { channel: 'email' }).expect(400);
      expect(unknown.body.code).toBe('email_code_unavailable');
      expect(unknown.body.message).toBe(none.body.message); // cannot be used to find out who is registered
      expect(h.sent).toHaveLength(0);
    });

    it('never takes an address from the request, and is not offered for sign-up', async () => {
      const u = await rider('ada@example.com');
      await ask(u.phone, { channel: 'email', email: 'attacker@example.com' }).expect(400); // unknown field
      const signup = await ask(h.newPhone(), { channel: 'email', purpose: 'signup' }).expect(400);
      expect(signup.body.code).toBe('email_code_signup');
      expect(h.sent).toHaveLength(0);
    });

    it('says so, and sends nothing by text, when email codes are not set up', async () => {
      const u = await rider('ada@example.com');
      h.channels.otpEmail = false;
      const r = await ask(u.phone, { channel: 'email' }).expect(503);
      expect(r.body.code).toBe('email_code_unavailable');
      expect(h.sent).toHaveLength(0);
    });
  });

  describe('app store reviewer numbers', () => {
    afterEach(() => { delete process.env.REVIEW_SIGN_IN; });
    const code = '482913';

    it('sign in with their fixed code, with nothing sent, and only that code works', async () => {
      const u = await rider();
      process.env.REVIEW_SIGN_IN = `${u.phone}:${code}`;
      await ask(u.phone).expect(200);
      expect(h.sent).toHaveLength(0); // no text paid for
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: '917264' }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code }).expect(200);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code }).expect(401); // still single use: ask again for another go
      await ask(u.phone).expect(200);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code }).expect(200);
    });

    it('still face the wrong-guess limit', async () => {
      process.env.OTP_MAX_ATTEMPTS = '2';
      const u = await rider();
      process.env.REVIEW_SIGN_IN = `${u.phone}:${code}`;
      await ask(u.phone).expect(200);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: '917264' }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: '917265' }).expect(401);
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code }).expect(401);
    });

    it('do not change anyone else: other numbers still get a real random code by text', async () => {
      const reviewer = await rider();
      const other = await rider();
      process.env.REVIEW_SIGN_IN = `${reviewer.phone}:${code}`;
      await ask(other.phone).expect(200);
      expect(h.sent).toHaveLength(1);
      await h.http().post('/auth/otp/verify').send({ phone: other.phone, code }).expect(401);
    });

    it('are ignored when the code is an easy guess', async () => {
      const u = await rider();
      process.env.REVIEW_SIGN_IN = `${u.phone}:123456`;
      await ask(u.phone).expect(200);
      expect(h.sent).toHaveLength(1); // a normal random code went out instead
      await h.http().post('/auth/otp/verify').send({ phone: u.phone, code: '123456' }).expect(401);
    });
  });

  it('has no phone-call option: that channel is refused and nothing is placed', async () => {
    const u = await rider();
    await ask(u.phone, { channel: 'voice' }).expect(400);
    await ask(u.phone).expect(200);
    await ask(u.phone, { channel: 'sms' }).expect(200);
    expect(h.sent.every((s) => s.channel === 'sms')).toBe(true);
  });

  describe('limits', () => {
    it('makes a person wait the cooldown between codes, and tells the app how long', async () => {
      process.env.OTP_COOLDOWN_SECONDS = '60';
      const u = await rider('ada@example.com');
      const first = await ask(u.phone).expect(200);
      expect(first.body.resendAfterSeconds).toBe(60);
      const again = await ask(u.phone).expect(429);
      expect(again.body.code).toBe('otp_cooldown');
      expect(again.body.retryAfterSeconds).toBeGreaterThan(0);
      expect(again.body.retryAfterSeconds).toBeLessThanOrEqual(60);
      await ask(u.phone, { channel: 'email' }).expect(429); // switching to email does not skip the wait
      expect(h.sent).toHaveLength(1);
      await h.pool.query(`UPDATE otp_challenges SET created_at = now() - interval '61 seconds' WHERE phone = $1`, [u.phone]);
      await ask(u.phone).expect(200);
    });

    it('allows 3 codes in 15 minutes and 5 in an hour, counting text and email together', async () => {
      const u = await rider('ada@example.com');
      await ask(u.phone).expect(200);
      await ask(u.phone, { channel: 'email' }).expect(200);
      await ask(u.phone).expect(200);
      const fourth = await ask(u.phone, { channel: 'email' }).expect(429);
      expect(fourth.body.code).toBe('otp_limit');
      expect(h.sent).toHaveLength(3);

      // push those three out of the 15 minutes: two more are allowed in the hour, then the hourly limit applies
      await h.pool.query(`UPDATE otp_challenges SET created_at = now() - interval '20 minutes' WHERE phone = $1`, [u.phone]);
      await ask(u.phone).expect(200);
      await ask(u.phone, { channel: 'email' }).expect(200);
      const sixth = await ask(u.phone).expect(429); // only 2 in the last 15 minutes, but that would be the 6th in the hour
      expect(sixth.body.code).toBe('otp_limit');
    });

    it('can be tuned from the environment', async () => {
      process.env.OTP_LIMIT_15MIN = '1';
      const u = await rider();
      await ask(u.phone).expect(200);
      await ask(u.phone).expect(429);
      process.env.OTP_LIMIT_15MIN = '3';
      process.env.OTP_LIMIT_HOUR = '1';
      const v = await rider();
      await ask(v.phone).expect(200);
      await ask(v.phone).expect(429);
    });

    it('limits each source address', async () => {
      process.env.OTP_LIMIT_IP_HOUR = '2';
      const ip = h.freshIp();
      await ask(h.newPhone(), {}, ip).expect(200);
      await ask(h.newPhone(), {}, ip).expect(200);
      await ask(h.newPhone(), {}, ip).expect(429);
    });

    it('lets only one of several requests at the same moment through (double taps, two devices)', async () => {
      process.env.OTP_COOLDOWN_SECONDS = '60';
      const u = await rider('ada@example.com');
      const results = await Promise.all([
        ask(u.phone), ask(u.phone), ask(u.phone, { channel: 'email' }), ask(u.phone), ask(u.phone, { channel: 'email' }), ask(u.phone),
      ].map((r) => r.then((x) => x.status)));
      expect(results.filter((s) => s === 200)).toHaveLength(1);
      expect(results.filter((s) => s === 429)).toHaveLength(5);
      expect(h.sent).toHaveLength(1); // one paid message, not six
    });

    it('does not send twice when the provider fails: the code is dead, the failure counts, and a retry waits for the cooldown', async () => {
      process.env.OTP_COOLDOWN_SECONDS = '60';
      const u = await rider();
      h.channels.failOtp = true;
      await ask(u.phone).expect(503);
      expect(h.sent).toHaveLength(0);
      const state = (await h.pool.query(`SELECT consumed_at IS NOT NULL AS dead FROM otp_challenges WHERE phone = $1`, [u.phone])).rows;
      expect(state).toEqual([{ dead: true }]);
      h.channels.failOtp = false;
      const wait = await ask(u.phone).expect(429); // a quick re-tap does not spend another message
      expect(wait.body.code).toBe('otp_cooldown');
    });
  });
});
