import { bootApp, uniquePlate } from './testing/harness.testing';

// The QoreID inspection (21 Oct 2026, testing only). Onboarding asks nobody: a driver's application is saved, and approved, without a licence or NIN check.
// Only an administrator can open the inspection page, and only the "run" asks QoreID (here the stand-in provider, which behaves like QoreID's test data).
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('QoreID inspection (testing only)', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  const saved = process.env.LICENCE_PROVIDER;
  beforeAll(async () => { process.env.LICENCE_PROVIDER = 'stub'; h = await bootApp(); }, 60_000);
  afterAll(async () => { await h.close(); if (saved === undefined) delete process.env.LICENCE_PROVIDER; else process.env.LICENCE_PROVIDER = saved; });

  const checksFor = async (driverId: string) => (await h.pool.query(`SELECT count(*)::int AS n FROM identity_checks WHERE driver_id = $1`, [driverId])).rows[0].n as number;

  async function submitted(name: string) {
    const driver = await h.login('driver', name);
    const body = {
      vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: uniquePlate() },
      agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    };
    const sub = await h.http().post('/driver/application').set(h.auth(driver.token)).send(body).expect(200);
    return { driver, id: sub.body.id as string };
  }

  it('onboarding asks nobody: the application is sent and the in-field licence check is gone', async () => {
    const { driver, id } = await submitted('Ada Okafor');
    expect(await checksFor(driver.id)).toBe(0);
    const row = (await h.pool.query(`SELECT status, nin_status FROM driver_applications WHERE id = $1`, [id])).rows[0];
    expect(row).toEqual({ status: 'SUBMITTED', nin_status: 'pending' });
    await h.http().post('/driver/application/checks/licence').set(h.auth(driver.token)).send({ number: 'ABC12345AA01' }).expect(404);
  });

  it('approval does not wait for a licence check', async () => {
    const { driver, id } = await submitted('Bola Ade');
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${id}/approve`).set(h.auth(support.token)).expect(204);
    expect(await checksFor(driver.id)).toBe(0);
  });

  it('only an administrator can open the inspection page or run a check', async () => {
    const { id } = await submitted('Chidi Eze');
    const support = await h.staff('support');
    const admin = await h.staff('admin');
    await h.http().get(`/admin/driver-applications/${id}/qoreid`).set(h.auth(support.token)).expect(403);
    await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(support.token)).expect(403);
    await h.http().get(`/admin/driver-applications/${id}/qoreid`).expect(401);
    await h.http().get(`/admin/driver-applications/${id}/qoreid`).set(h.auth(admin.token)).expect(200);
  });

  it('opening the page shows the submitted details and asks nobody', async () => {
    const { driver, id } = await submitted('Ngozi Obi');
    const admin = await h.staff('admin');
    const before = await checksFor(driver.id);
    const res = await h.http().get(`/admin/driver-applications/${id}/qoreid`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ mode: 'testing', checksOn: true, applicationStatus: 'SUBMITTED', driver: { name: 'Ngozi Obi', dateOfBirth: '1990-05-15' }, stored: null });
    expect(res.body.driver.licenceNumber).toMatch(/^LIC/);
    expect(res.body.comparison.map((r: { field: string }) => r.field)).toEqual(['Full name', 'Date of birth', 'Licence expiry', 'Licence number']);
    expect(await checksFor(driver.id)).toBe(before);
  });

  it('running the NIN check shows what came back and compares the NIN, name and date of birth, and stores nothing', async () => {
    const { driver, id } = await submitted('Ike Obi');
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(support.token)).expect(403);
    const res = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ outcome: 'found', provider: 'stub', httpStatus: 200 });
    const byField = Object.fromEntries(res.body.comparison.map((r: { field: string; result: string }) => [r.field, r.result]));
    expect(byField).toEqual({ 'Full name': 'match', 'Date of birth': 'mismatch', NIN: 'match' }); // the record says 1990-01-01, the driver says 1990-05-15
    expect(await checksFor(driver.id)).toBe(0);
    expect((await h.pool.query(`SELECT status FROM driver_applications WHERE id = $1`, [id])).rows[0].status).toBe('SUBMITTED');
  });

  it('running a check shows the provider\'s answer, stores nothing and changes no status', async () => {
    const { driver, id } = await submitted('Musa Bello');
    const admin = await h.staff('admin');
    const res = await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ outcome: 'found', provider: 'stub', statusLabel: 'Found in the official record', record: { firstName: 'Musa', lastName: 'Bello', birthdate: '1990-01-01' } });
    const byField = Object.fromEntries(res.body.comparison.map((r: { field: string; result: string }) => [r.field, r.result]));
    expect(byField['Full name']).toBe('match');
    expect(byField['Date of birth']).toBe('mismatch'); // the driver says 1990-05-15, the record says 1990-01-01
    expect(await checksFor(driver.id)).toBe(0); // nothing was kept
    const status = (await h.pool.query(`SELECT status FROM driver_applications WHERE id = $1`, [id])).rows[0].status;
    expect(status).toBe('SUBMITTED');
    // and the page still shows no stored answer afterwards: looking again does not ask again either
    const again = await h.http().get(`/admin/driver-applications/${id}/qoreid`).set(h.auth(admin.token)).expect(200);
    expect(again.body.stored).toBeNull();
  });
});
