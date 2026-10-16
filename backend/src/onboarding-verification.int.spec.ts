import { bootApp, uniquePlate } from './testing/harness.testing';
import { requiredDocuments } from './admin/driver-applications.service';

// Driver onboarding: the email address is proved with a code BEFORE the application can be sent, the vehicle agreement is accepted explicitly and
// recorded, and the LASDRI card needs its front only. Real Postgres and Valkey, the same HTTP calls the apps make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('driver onboarding: email proof, vehicle agreements, LASDRI', () => {
  jest.setTimeout(180_000);
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(async () => { await h.close(); });
  beforeEach(() => { h.sent.length = 0; Object.assign(h.channels, { otpEmail: true, failOtp: false }); });

  const ask = (token: string, email: string) => h.http().post('/driver/email/code').set(h.auth(token)).set('X-Forwarded-For', h.freshIp()).send({ email });
  const check = (token: string, email: string, code: string) => h.http().post('/driver/email/verify').set(h.auth(token)).send({ email, code });
  const lastCode = () => h.sent.filter((s) => s.channel === 'email').at(-1)!.code;
  const newEmail = () => `driver${Math.random().toString(36).slice(2, 10)}@example.com`;

  /** A full application whose email has NOT been verified by the test helper. */
  async function application(token: string, email: string, over: object = {}) {
    const docs = await h.ownerDocs(token);
    return {
      arrangement: 'own', vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'),
      personal: { ...h.personal(), email }, documents: docs, ...over,
    };
  }
  const send = (token: string, body: object) => h.http().post('/driver/application').set(h.auth(token)).send(body);

  describe('email verification', () => {
    it('sends a code to the address, never shows it, and only a correct code verifies it', async () => {
      const d = await h.login('driver');
      const email = newEmail();
      const r = await ask(d.token, email).expect(200);
      expect(r.body).toMatchObject({ sent: true, alreadyVerified: false, email });
      expect(JSON.stringify(r.body)).not.toContain(lastCode()); // the code is not in the answer
      expect(h.sent.filter((s) => s.channel === 'email')).toEqual([{ phone: '', code: expect.stringMatching(/^\d{6}$/), channel: 'email', email }]);

      const wrong = lastCode() === '000000' ? '111111' : '000000';
      const bad = await check(d.token, email, wrong).expect(400);
      expect(bad.body.code).toBe('email_code_invalid');
      expect(JSON.stringify(bad.body)).not.toContain(lastCode());
      expect((await h.http().get('/driver/email').set(h.auth(d.token)).expect(200)).body.verifiedEmail).toBeNull();

      const ok = await check(d.token, email, lastCode()).expect(200);
      expect(ok.body).toMatchObject({ verified: true, email });
      expect((await h.http().get('/driver/email').set(h.auth(d.token)).expect(200)).body.verifiedEmail).toBe(email);
      // saved against the account
      expect((await h.pool.query(`SELECT email FROM users WHERE id = $1`, [d.id])).rows[0].email).toBe(email);
      // a code works once
      await check(d.token, email, lastCode()).expect(400);
    });

    it('refuses a bad address, the wrong role, and a missing sign-in', async () => {
      const d = await h.login('driver');
      for (const e of ['nope', 'a@b', '', ' ']) await ask(d.token, e).then((r) => expect(r.status).toBe(400));
      const rider = await h.login('rider');
      await ask(rider.token, newEmail()).expect(403);
      await h.http().post('/driver/email/code').send({ email: newEmail() }).expect(401);
      expect(h.sent.filter((s) => s.channel === 'email')).toHaveLength(0);
    });

    it('refuses an application until the address is verified, and the server decides, not the app', async () => {
      const d = await h.login('driver');
      const email = newEmail();
      const body = await application(d.token, email);
      await h.pool.query(`DELETE FROM verified_emails WHERE user_id = $1`, [d.id]); // the helper verified the usual address; this person has proved nothing
      const refused = await send(d.token, body).expect(400);
      expect(refused.body.code).toBe('email_not_verified');
      await ask(d.token, email).expect(200);
      await check(d.token, email, lastCode()).expect(200);
      const sub = await send(d.token, body).expect(200);
      const row = (await h.pool.query(`SELECT email, email_verified_at FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0];
      expect(row.email).toBe(email);
      expect(row.email_verified_at).not.toBeNull();
    });

    it('needs a fresh verification when the address is changed', async () => {
      const d = await h.login('driver');
      const first = newEmail(), second = newEmail();
      await ask(d.token, first).expect(200);
      await check(d.token, first, lastCode()).expect(200);
      const body = await application(d.token, second);
      await h.pool.query(`UPDATE verified_emails SET email = $2 WHERE user_id = $1`, [d.id, first]); // proved: the first address only
      expect((await send(d.token, body).expect(400)).body.code).toBe('email_not_verified');
      await ask(d.token, second).expect(200);
      await check(d.token, second, lastCode()).expect(200);
      // the old proof is gone, not kept beside the new one
      expect((await h.http().get('/driver/email').set(h.auth(d.token)).expect(200)).body.verifiedEmail).toBe(second);
      await send(d.token, { ...body, personal: { ...(body as any).personal, email: first } }).then((r) => expect(r.status).toBe(400));
      await send(d.token, body).expect(200);
    });

    it('ties a code to its account and its address', async () => {
      const a = await h.login('driver'), b = await h.login('driver');
      const email = newEmail(), other = newEmail();
      await ask(a.token, email).expect(200);
      const code = lastCode();
      await check(b.token, email, code).expect(400); // someone else's code
      await check(a.token, other, code).expect(400); // a code for another address
      await check(a.token, email, code).expect(200);
    });

    it('lets a code expire, and only the newest code work', async () => {
      const d = await h.login('driver');
      const email = newEmail();
      await ask(d.token, email).expect(200);
      const old = lastCode();
      await h.pool.query(`UPDATE email_verifications SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [d.id]);
      await check(d.token, email, old).expect(400); // expired
      await ask(d.token, email).expect(200);
      const first = lastCode();
      await ask(d.token, email).expect(200);
      const second = lastCode();
      if (first !== second) await check(d.token, email, first).expect(400); // asking again kills the older code
      await check(d.token, email, second).expect(200);
    });

    it('allows only a few wrong guesses per code, even for the right code afterwards', async () => {
      const d = await h.login('driver');
      const email = newEmail();
      await ask(d.token, email).expect(200);
      const right = lastCode();
      const wrong = right === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) await check(d.token, email, wrong).expect(400);
      const blocked = await check(d.token, email, right).expect(429);
      expect(blocked.body.code).toBe('email_code_attempts');
    });

    it('enforces a gap between requests and a limit per period', async () => {
      const d = await h.login('driver');
      const was = { cd: process.env.OTP_COOLDOWN_SECONDS, l15: process.env.OTP_LIMIT_15MIN };
      process.env.OTP_COOLDOWN_SECONDS = '60';
      process.env.OTP_LIMIT_15MIN = '2';
      try {
        const email = newEmail();
        await ask(d.token, email).expect(200);
        const gap = await ask(d.token, email).expect(429);
        expect(gap.body.code).toBe('email_code_cooldown');
        expect(h.sent.filter((s) => s.channel === 'email')).toHaveLength(1); // a refused request sends nothing
        process.env.OTP_COOLDOWN_SECONDS = '0';
        await ask(d.token, email).expect(200);
        expect((await ask(d.token, email).expect(429)).body.code).toBe('email_code_limit');
        expect(h.sent.filter((s) => s.channel === 'email')).toHaveLength(2);
      } finally {
        if (was.cd === undefined) delete process.env.OTP_COOLDOWN_SECONDS; else process.env.OTP_COOLDOWN_SECONDS = was.cd;
        if (was.l15 === undefined) delete process.env.OTP_LIMIT_15MIN; else process.env.OTP_LIMIT_15MIN = was.l15;
      }
    });

    it('says plainly when a code cannot be delivered, and the failed code is dead', async () => {
      const d = await h.login('driver');
      const email = newEmail();
      h.channels.failOtp = true;
      const r = await ask(d.token, email).expect(503);
      expect(r.body.code).toBe('email_code_not_sent');
      h.channels.failOtp = false;
      expect((await h.pool.query(`SELECT count(*)::int AS n FROM email_verifications WHERE user_id = $1 AND consumed_at IS NULL`, [d.id])).rows[0].n).toBe(0);
      h.channels.otpEmail = false;
      expect((await ask(d.token, email).expect(503)).body.code).toBe('email_code_unavailable');
    });

    it('keeps phone sign-in codes as they were', async () => {
      const phone = h.newPhone();
      await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone }).expect(200);
      expect(h.sent.at(-1)).toMatchObject({ phone, channel: 'sms' });
    });
  });

  describe('vehicle agreements', () => {
    const base = async (arrangement: string, over: object = {}) => {
      const d = await h.login('driver');
      const body: any = { ...(await application(d.token, 'driver@example.com')), arrangement, agreement: h.agreement(arrangement), ...over };
      if (arrangement === 'own_payment_plan') Object.assign(body, { deductionBps: 2000, payment: { outstandingKobo: 300_000_000 } });
      if (arrangement === 'business_vehicle') delete body.vehicle.plate, delete body.vehicle.make, delete body.vehicle.colour;
      return { d, body };
    };

    it('asks a fully paid car to confirm it, and never asks for repayment terms', async () => {
      const { d, body } = await base('own');
      await send(d.token, { ...body, agreement: undefined }).then((r) => expect(r.status).toBe(400));
      await send(d.token, { ...body, agreement: { accepted: false, fullyPaid: true } }).then((r) => expect(r.status).toBe(400));
      await send(d.token, { ...body, agreement: { accepted: true } }).then((r) => expect(r.status).toBe(400)); // not confirmed as fully paid
      const sub = await send(d.token, body).expect(200);
      const row = (await h.pool.query(`SELECT agreement, agreement_accepted_at, deduction_bps, payment_outstanding_kobo FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0];
      expect(row.agreement).toMatchObject({ arrangement: 'own', accepted: true, terms: { fullyPaid: true, vehicleRepayment: 'none' } });
      expect(row.agreement.text).toMatch(/No vehicle repayment deduction applies/);
      expect(row.agreement_accepted_at).not.toBeNull();
      expect(row.deduction_bps).toBeNull();
      expect(row.payment_outstanding_kobo).toBeNull();
    });

    it('needs the driver to accept the share for a car still being paid for, and records what they accepted', async () => {
      const { d, body } = await base('own_payment_plan');
      await send(d.token, { ...body, agreement: { accepted: false } }).then((r) => expect(r.status).toBe(400));
      await send(d.token, { ...body, agreement: undefined }).then((r) => expect(r.status).toBe(400));
      await send(d.token, { ...body, deductionBps: undefined }).then((r) => expect(r.status).toBe(400)); // no share to agree to
      const sub = await send(d.token, body).expect(200);
      const row = (await h.pool.query(`SELECT agreement FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0].agreement;
      expect(row.terms).toMatchObject({ shareBps: 2000, outstandingKobo: 300_000_000, frequency: 'daily' });
      expect(row.text).toMatch(/20% of my daily earnings/);
    });

    it('records a business vehicle\'s daily payment, deadline and consequences, with any revenue share kept apart', async () => {
      const { d, body } = await base('business_vehicle');
      const bus = (over: object) => ({ accepted: true, business: { name: 'Lagos Fleet Ltd', dailyAmountKobo: 1_500_000, deadline: '18:00', revenueShare: { applies: false }, ...over } });
      for (const bad of [{ name: 'x' }, { dailyAmountKobo: 0 }, { dailyAmountKobo: 12.5 }, { deadline: '25:00' }, { deadline: 'evening' }, { revenueShare: undefined }, { revenueShare: { applies: true } }, { revenueShare: { applies: true, percent: 95 } }]) {
        await send(d.token, { ...body, agreement: bus(bad) }).then((r) => expect(r.status).toBe(400));
      }
      await send(d.token, { ...body, agreement: { ...bus({}), accepted: false } }).then((r) => expect(r.status).toBe(400));
      const sub = await send(d.token, { ...body, agreement: bus({ plate: 'ABC-123XY', model: 'Toyota Sienna', revenueShare: { applies: true, percent: 10, terms: 'Weekly, on net earnings' } }) }).expect(200);
      const a = (await h.pool.query(`SELECT agreement FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0].agreement;
      expect(a.terms).toMatchObject({
        businessName: 'Lagos Fleet Ltd', dailyAmountKobo: 1_500_000, currency: 'NGN', frequency: 'daily', deadline: '18:00',
        revenueShare: { applies: true, percent: 10, terms: 'Weekly, on net earnings' }, vehicle: { model: 'Toyota Sienna' },
      });
      expect(a.text).toMatch(/₦15,000 every day by 18:00/);
      expect(a.text).toMatch(/may collect the vehicle/);
      expect(a.text).toMatch(/not part of the daily payment/);
      // the vehicle repayment and the revenue share stay separate: nothing here is a plan or a deduction yet
      expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_payment_plans WHERE driver_id = $1`, [d.id])).rows[0].n).toBe(0);
      expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_deductions WHERE driver_id = $1`, [d.id])).rows[0].n).toBe(0);
    });

    it('keeps what was accepted when only a document is fixed, and asks again when the terms change', async () => {
      const { d, body } = await base('own_payment_plan');
      const sub = await send(d.token, body).expect(200);
      const admin = await h.staff('admin');
      await h.http().post(`/admin/driver-applications/${sub.body.id}/request-changes`).set(h.auth(admin.token)).send({ note: 'Please retake the photo of the car', items: ['vehicle_photo'] }).expect(204);
      const accepted = (await h.pool.query(`SELECT agreement_accepted_at FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0].agreement_accepted_at;
      const docs = (body as any).documents.map((x: any) => (x.kind === 'vehicle_photo' ? { ...x, fileId: undefined } : x));
      const fresh = await h.upload(d.token);
      const fixed = { ...(body as any), agreement: undefined, documents: docs.map((x: any) => (x.kind === 'vehicle_photo' ? { ...x, fileId: fresh } : x)) };
      await send(d.token, { ...fixed, deductionBps: 3000 }).then((r) => expect(r.status).toBe(400)); // the share changed: accept it afresh
      await send(d.token, fixed).expect(200);
      const row = (await h.pool.query(`SELECT agreement, agreement_accepted_at FROM driver_applications WHERE id = $1`, [sub.body.id])).rows[0];
      expect(row.agreement.terms.shareBps).toBe(2000);
      expect(row.agreement_accepted_at.getTime()).toBe(accepted.getTime()); // not re-stamped
    });

    it('shows the accepted terms to staff, and approval confirms them', async () => {
      const { d, body } = await base('own');
      const sub = await send(d.token, body).expect(200);
      const admin = await h.staff('admin');
      const detail = (await h.http().get(`/admin/driver-applications/${sub.body.id}`).set(h.auth(admin.token)).expect(200)).body;
      expect(detail.agreement).toMatchObject({ arrangement: 'own', accepted: true, confirmedAt: null });
      expect(detail.emailVerifiedAt).not.toBeNull();
      await h.http().post(`/admin/driver-applications/${sub.body.id}/approve`).set(h.auth(admin.token)).send({}).expect(204);
      const after = (await h.http().get(`/admin/driver-applications/${sub.body.id}`).set(h.auth(admin.token)).expect(200)).body;
      expect(after.agreement.confirmedAt).not.toBeNull();
      expect(after.agreement.confirmedBy).toBeTruthy();
    });
  });

  describe('LASDRI card', () => {
    it('asks for the front of the card only, as one document', async () => {
      for (const a of ['own', 'own_payment_plan', 'business_vehicle', 'platform_plan']) {
        expect(requiredDocuments(a).filter((k) => k === 'lassdri')).toHaveLength(1);
        expect(requiredDocuments(a).some((k) => /back/i.test(k))).toBe(false);
      }
      const d = await h.login('driver');
      const body: any = await application(d.token, 'driver@example.com');
      expect(body.documents.filter((x: { kind: string }) => x.kind === 'lassdri')).toHaveLength(1); // one picture, nothing for a back
      await send(d.token, body).expect(200);
    });

    it('still asks for the other documents, and refuses a second LASDRI document', async () => {
      const d = await h.login('driver');
      const body: any = await application(d.token, 'driver@example.com');
      await send(d.token, { ...body, documents: [...body.documents, { kind: 'lassdri', fileId: await h.upload(d.token) }] }).then((r) => expect(r.status).toBe(400));
      const sub = await send(d.token, { ...body, documents: body.documents.filter((x: { kind: string }) => x.kind !== 'insurance') }).expect(200);
      const admin = await h.staff('admin');
      const refused = await h.http().post(`/admin/driver-applications/${sub.body.id}/approve`).set(h.auth(admin.token)).send({}).expect(409);
      expect(refused.body.message).toMatch(/Insurance policy is missing/);
    });
  });
});
