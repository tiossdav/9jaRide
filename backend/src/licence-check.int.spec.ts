import { bootApp, uniqueLicence } from './testing/harness.testing';
import { LicenceCheckService } from './verification/licence-check.service';

// The driver's licence check: asked of the provider once per driver and number, remembered, never blocking while the provider is slow, and the
// reason approval needs a verified licence. The provider here is the stand-in that behaves like QoreID's test data (see licence.verifier.ts).
// Skipped by default (21 Oct 2026): the in-field licence check is switched off. These tests describe that feature for when it is switched back on;
// run them with QOREID_IN_FIELD=on. The admin inspection tests are in qoreid-inspection.int.spec.ts.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL && process.env.QOREID_IN_FIELD === 'on' ? describe : describe.skip;
const plate = () => `${'ABC'}${Math.floor(100 + Math.random() * 900)}${'XY'}`;

const ENV = ['LICENCE_PROVIDER', 'LICENCE_DAILY_PER_DRIVER', 'LICENCE_MONTHLY_BUDGET'];
const saved: Record<string, string | undefined> = {};
beforeAll(() => { for (const k of ENV) saved[k] = process.env[k]; });
afterAll(() => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

suite('licence check switched off (the default)', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { delete process.env.LICENCE_PROVIDER; h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  it('checks nothing and blocks nothing', async () => {
    const d = await h.login('driver');
    const r = await h.http().post('/driver/application/checks/licence').set(h.auth(d.token)).send({ number: 'ABC12345AA01' }).expect(200);
    expect(r.body).toEqual({ status: 'off', last4: null });
    expect((await h.http().get('/driver/application/checks').set(h.auth(d.token)).expect(200)).body).toEqual({ enabled: false, licence: [] });
    const count = await h.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE driver_id = $1`, [d.id]);
    expect(count.rows[0].n).toBe(0);
  });
});

suite('licence check with the stand-in provider', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  let svc: LicenceCheckService;
  beforeAll(async () => { process.env.LICENCE_PROVIDER = 'stub'; process.env.LICENCE_DAILY_PER_DRIVER = '50'; h = await bootApp(); svc = h.app.get(LicenceCheckService); }, 60_000);
  afterAll(() => h.close());

  const ask = (token: string, number: string) => h.http().post('/driver/application/checks/licence').set(h.auth(token)).send({ number });
  const row = async (driverId: string) => (await h.pool.query(`SELECT * FROM identity_checks WHERE driver_id = $1 ORDER BY created_at DESC LIMIT 1`, [driverId])).rows[0];
  const application = async (token: string, number: string) => {
    const docs = (await h.ownerDocs(token)).map((d) => (d.kind === 'drivers_licence' ? { ...d, number } : d));
    return { vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: plate() }, agreement: h.agreement('own'), personal: h.personal(), documents: docs };
  };

  it('finds a licence once, remembers it, and never asks again for the same driver and number', async () => {
    const d = await h.login('driver', 'Ada Okafor');
    const first = await ask(d.token, 'ABC 12345-AA01').expect(200);
    expect(first.body).toEqual({ status: 'verified', last4: 'AA01' });
    const r1 = await row(d.id);
    expect(r1).toMatchObject({ status: 'verified', name_match: 'match', billed: true, attempts: 1, pending_number: null, provider: 'stub' });
    expect(r1.number_hash).not.toContain('12345');
    expect(r1.record_expiry).toBeTruthy();
    // the same number again, written another way, on "another device": no new lookup
    await ask(d.token, 'abc12345aa01').expect(200);
    await ask(d.token, 'ABC12345AA01').expect(200);
    expect((await row(d.id)).attempts).toBe(1);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE driver_id = $1`, [d.id])).rows[0].n).toBe(1);
    // the form can read it back without asking anyone, and sees nothing from the record
    const known = await h.http().get('/driver/application/checks').set(h.auth(d.token)).expect(200);
    expect(known.body).toEqual({ enabled: true, licence: [{ status: 'verified', last4: 'AA01' }] });
  });

  it('does not ask the provider about a number that is badly formed', async () => {
    const d = await h.login('driver');
    expect((await ask(d.token, 'abc').expect(200)).body.status).toBe('invalid_format');
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE driver_id = $1`, [d.id])).rows[0].n).toBe(0);
  });

  it('says not found once, and does not retry a not-found by itself', async () => {
    const d = await h.login('driver');
    expect((await ask(d.token, 'XYZ12345404').expect(200)).body).toEqual({ status: 'not_found', last4: '5404' });
    await ask(d.token, 'XYZ12345404').expect(200);
    await svc.retryDue();
    const r = await row(d.id);
    expect(r).toMatchObject({ status: 'not_found', billed: true, attempts: 1, pending_number: null });
  });

  it('stays pending while the provider is down, and settles in the background', async () => {
    const d = await h.login('driver');
    const number = `OUT${Date.now().toString().slice(-6)}503`;
    expect((await ask(d.token, number).expect(200)).body.status).toBe('pending');
    let r = await row(d.id);
    expect(r).toMatchObject({ status: 'pending', billed: false, attempts: 1 });
    expect(r.pending_number).toBe(number);
    await svc.retryDue(); // not due yet: the first wait is a minute
    expect((await row(d.id)).attempts).toBe(1);
    await h.pool.query(`UPDATE identity_checks SET next_attempt_at = now() - interval '1 second' WHERE id = $1`, [r.id]);
    await svc.retryDue();
    r = await row(d.id);
    expect(r).toMatchObject({ status: 'verified', billed: true, attempts: 2, pending_number: null });
  });

  it('flags a name that does not fit the record, without blocking, and keeps it from the driver', async () => {
    const d = await h.login('driver', 'Ada Okafor');
    const number = `NAM${Date.now().toString().slice(-6)}777`;
    const said = (await ask(d.token, number).expect(200)).body;
    expect(said.status).toBe('verified');
    expect(said.last4).toMatch(/777$/);
    expect((await row(d.id)).name_match).toBe('mismatch');

    const sub = await h.http().post('/driver/application').set(h.auth(d.token)).send(await application(d.token, number)).expect(200);
    const support = await h.staff('support');
    const detail = await h.http().get(`/admin/driver-applications/${sub.body.id}`).set(h.auth(support.token)).expect(200);
    expect(detail.body.licenceCheck).toMatchObject({ status: 'verified', nameMatch: 'mismatch' });
    expect(detail.body.licenceCheck.last4).toMatch(/777$/);
    expect(detail.body.licenceCheck.expiry).toBeTruthy();
    // the queue lists the oldest 200 waiting applications; this test database holds many from other specs, so put this one first
    await h.pool.query(`UPDATE driver_applications SET submitted_at = '2000-01-01' WHERE id = $1`, [sub.body.id]);
    const queue = await h.http().get('/admin/driver-applications').set(h.auth(support.token)).expect(200);
    expect(queue.body.find((a: { id: string }) => a.id === sub.body.id).licenceCheck.nameMatch).toBe('mismatch');
    // the driver's own view of their application has no licence verdict
    expect(JSON.stringify((await h.http().get('/driver/application').set(h.auth(d.token)).expect(200)).body)).not.toContain('nameMatch');
    // a name that does not match never stops approval
    await h.http().post(`/admin/driver-applications/${sub.body.id}/approve`).set(h.auth(support.token)).expect(204);
  });

  it('refuses to send an application whose licence number is not in the record, and keeps nothing', async () => {
    const d = await h.login('driver');
    const res = await h.http().post('/driver/application').set(h.auth(d.token)).send(await application(d.token, 'NOP12345404')).expect(400);
    expect(res.body).toMatchObject({ code: 'licence_not_found', field: 'licenceNumber' });
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM driver_applications WHERE driver_id = $1`, [d.id])).rows[0].n).toBe(0);
  });

  it('accepts a number that was already verified while the form was filled, without a second lookup', async () => {
    const d = await h.login('driver');
    const number = uniqueLicence();
    await ask(d.token, number).expect(200);
    await h.http().post('/driver/application').set(h.auth(d.token)).send(await application(d.token, number)).expect(200);
    expect((await row(d.id)).attempts).toBe(1);
  });

  it('holds approval until the licence is verified by the provider, and only the provider decides', async () => {
    const d = await h.login('driver');
    const number = `HLD${Date.now().toString().slice(-6)}503`;
    const sub = await h.http().post('/driver/application').set(h.auth(d.token)).send(await application(d.token, number)).expect(200); // pending does not stop sending
    const admin = await h.staff('admin');
    const held = await h.http().post(`/admin/driver-applications/${sub.body.id}/approve`).set(h.auth(admin.token)).expect(409);
    expect(held.body).toMatchObject({ code: 'licence_not_verified' });
    expect(held.body.message).toMatch(/not finished/i);
    // no hand acceptance exists for the licence; the provider has to settle it
    const r = await row(d.id);
    await h.pool.query(`UPDATE identity_checks SET next_attempt_at = now() - interval '1 second' WHERE id = $1`, [r.id]);
    await svc.retryDue();
    await h.http().post(`/admin/driver-applications/${sub.body.id}/approve`).set(h.auth(admin.token)).expect(204);
  });

  it('lets staff ask again for an application that was never checked, and bills it as a new lookup', async () => {
    const d = await h.login('driver');
    const number = uniqueLicence();
    // an application sent before the check existed has no row for its number: send one, then remove the row
    const sub = await h.http().post('/driver/application').set(h.auth(d.token)).send(await application(d.token, number)).expect(200);
    await h.pool.query(`DELETE FROM identity_checks WHERE driver_id = $1`, [d.id]);
    const admin = await h.staff('admin');
    const again = await h.http().post(`/admin/driver-applications/${sub.body.id}/check-licence`).set(h.auth(admin.token)).expect(200);
    expect(again.body.status).toBe('verified');
    expect((await row(d.id)).attempts).toBe(1);
    await h.http().post(`/admin/driver-applications/${sub.body.id}/check-licence`).set(h.auth((await h.staff('support')).token)).expect(403);
  });

  it('limits how many different numbers one driver can try in a day', async () => {
    process.env.LICENCE_DAILY_PER_DRIVER = '2';
    try {
      const d = await h.login('driver');
      await ask(d.token, 'AAA11111111').expect(200);
      await ask(d.token, 'BBB22222222').expect(200);
      const third = await ask(d.token, 'CCC33333333').expect(429);
      expect(third.body.code).toBe('licence_check_limit');
      await ask(d.token, 'AAA11111111').expect(200); // a number already checked is still readable
    } finally { process.env.LICENCE_DAILY_PER_DRIVER = '50'; }
  });

  it('stops asking the provider when the monthly limit is reached, and carries on when it is raised', async () => {
    const spent = (await h.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE billed AND created_at >= date_trunc('month', now())`)).rows[0].n as number;
    process.env.LICENCE_MONTHLY_BUDGET = String(spent);
    try {
      const d = await h.login('driver');
      const number = `BUD${Date.now().toString().slice(-6)}111`;
      expect((await ask(d.token, number).expect(200)).body.status).toBe('pending');
      const r = await row(d.id);
      expect(r).toMatchObject({ status: 'pending', billed: false, last_note: 'monthly limit reached' });
      process.env.LICENCE_MONTHLY_BUDGET = String(spent + 10);
      await h.pool.query(`UPDATE identity_checks SET next_attempt_at = now() - interval '1 second' WHERE id = $1`, [r.id]);
      await svc.retryDue();
      expect((await row(d.id)).status).toBe('verified');
    } finally { delete process.env.LICENCE_MONTHLY_BUDGET; }
  });

  it('keeps each driver\'s checks to themselves', async () => {
    const a = await h.login('driver');
    const b = await h.login('driver');
    await ask(a.token, 'ABC12345AA01').expect(200);
    expect((await h.http().get('/driver/application/checks').set(h.auth(b.token)).expect(200)).body.licence).toEqual([]);
    await h.http().get('/driver/application/checks').expect(401);
    const rider = await h.login('rider');
    await h.http().get('/driver/application/checks').set(h.auth(rider.token)).expect(403);
  });
});
