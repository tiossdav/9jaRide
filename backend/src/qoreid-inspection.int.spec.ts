import { bootApp, uniquePlate } from './testing/harness.testing';

// The QoreID inspection (21 Oct 2026, testing only). Onboarding asks nobody: a driver's application is saved, and approved, without a licence or NIN check.
// Only an administrator can open the inspection page, and only the "run" asks QoreID (here the stand-in provider, which behaves like QoreID's test data).
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('Manual NIN and licence verification', () => {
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

  it('opening the window shows the submitted details and the state of each check, and asks nobody', async () => {
    const { driver, id } = await submitted('Ngozi Obi');
    const admin = await h.staff('admin');
    const before = await checksFor(driver.id);
    const res = await h.http().get(`/admin/driver-applications/${id}/qoreid`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ checksOn: true, applicationStatus: 'SUBMITTED', driver: { name: 'Ngozi Obi', dateOfBirth: '1990-05-15' }, nin: { verification: { status: 'not_verified' } }, licence: { verification: { status: 'not_verified' } } });
    expect(res.body.driver.licenceNumber).toMatch(/^LIC/);
    expect(res.body.licence.comparison.map((r: { field: string }) => r.field)).toEqual(['Full name', 'Date of birth', 'Licence expiry', 'Licence number']);
    expect(await checksFor(driver.id)).toBe(before);
  });

  const nin = async (id: string) => (await h.pool.query(`SELECT status, nin_status, nin_reason FROM driver_applications WHERE id = $1`, [id])).rows[0];
  const detail = async (id: string, token: string) => (await h.http().get(`/admin/driver-applications/${id}`).set(h.auth(token)).expect(200)).body;

  it('the NIN check keeps its verdict, is not repeated once verified, and a changed detail asks for a new check without touching the licence', async () => {
    const { id } = await submitted('Ike Obi');
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(support.token)).expect(403);

    // the record says 1990-01-01 and the driver says 1990-05-15: the number is found so it is verified, with the difference flagged for the reviewer
    const first = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(first.body).toMatchObject({ outcome: 'found', provider: 'stub', httpStatus: 200, verification: { status: 'found' } });
    const byField = Object.fromEntries(first.body.comparison.map((r: { field: string; result: string }) => [r.field, r.result]));
    expect(byField).toEqual({ 'Full name': 'match', 'Date of birth': 'mismatch', NIN: 'match' });
    expect(await nin(id)).toMatchObject({ status: 'SUBMITTED', nin_status: 'pending' }); // a found record waits for an administrator to confirm it
    expect((await nin(id)).nin_reason).toContain('date of birth');
    expect((await detail(id, admin.token)).verification.nin.status).toBe('found');

    // the date of birth is corrected: the old result no longer counts, and the new check agrees on everything
    await h.pool.query(`UPDATE driver_applications SET date_of_birth = '1990-01-01' WHERE id = $1`, [id]);
    expect((await detail(id, admin.token)).verification.nin.status).toBe('not_verified');
    const second = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(second.body).toMatchObject({ outcome: 'found', verification: { status: 'found' } });
    // looking again at a found record shows what was kept and asks nobody
    const kept = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(kept.body).toMatchObject({ awaitingConfirmation: true, provider: null, verification: { status: 'found' } });
    expect(kept.body.comparison).toHaveLength(3);
    expect((await detail(id, admin.token)).ninCheck).toMatchObject({ status: 'pending' });

    // only an administrator confirms; nothing to confirm before a check; then it is verified
    await h.http().post(`/admin/driver-applications/${id}/verification/nin/confirm`).set(h.auth(support.token)).expect(403);
    await h.http().post(`/admin/driver-applications/${id}/verification/passport/confirm`).set(h.auth(admin.token)).expect(404);
    const confirmed = await h.http().post(`/admin/driver-applications/${id}/verification/nin/confirm`).set(h.auth(admin.token)).expect(200);
    expect(confirmed.body).toMatchObject({ status: 'verified' });
    const shown = await detail(id, admin.token);
    expect(shown.verification.nin.status).toBe('verified');
    expect(shown.ninCheck).toMatchObject({ status: 'verified' });

    // verified: pressing again asks nobody
    const again = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(again.body).toMatchObject({ alreadyVerified: true, verification: { status: 'verified' }, provider: null });

    // a different NIN needs a new check; the licence's state is untouched
    await h.http().post(`/admin/driver-applications/${id}/verification/licence/confirm`).set(h.auth(admin.token)).expect(409); // not checked yet: nothing to confirm
    await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(admin.token)).expect(200);
    const licenceBefore = (await detail(id, admin.token)).verification.licence.status;
    await h.pool.query(`UPDATE driver_applications SET nin = '12345678901' WHERE id = $1`, [id]);
    const changed = await detail(id, admin.token);
    expect(changed.verification.nin.status).toBe('not_verified');
    expect(changed.verification.licence.status).toBe(licenceBefore);
    expect(licenceBefore).not.toBe('not_verified');
  });

  it('a NIN the provider does not know is recorded as not matched; nothing changes the application status', async () => {
    const { id } = await submitted('Jide Okon');
    const admin = await h.staff('admin');
    await h.pool.query(`UPDATE driver_applications SET nin = '12345678404' WHERE id = $1`, [id]); // the stand-in does not know numbers ending 404
    const res = await h.http().post(`/admin/driver-applications/${id}/qoreid/run-nin`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ outcome: 'not_found', verification: { status: 'failed' } });
    expect((await nin(id)).nin_reason).toContain('No record');
    expect(await nin(id)).toMatchObject({ status: 'SUBMITTED' });
  });

  it('the licence check shows the provider answer, keeps it apart from the NIN, and a changed expiry date asks for a new check', async () => {
    const { driver, id } = await submitted('Musa Bello');
    const admin = await h.staff('admin');
    const res = await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(admin.token)).expect(200);
    expect(res.body).toMatchObject({ outcome: 'found', provider: 'stub', statusLabel: 'Found in the official record', record: { firstName: 'Musa', lastName: 'Bello', birthdate: '1990-01-01' }, verification: { status: 'found' } });
    const byField = Object.fromEntries(res.body.comparison.map((r: { field: string; result: string }) => [r.field, r.result]));
    expect(byField['Full name']).toBe('match');
    expect(byField['Date of birth']).toBe('mismatch'); // the driver says 1990-05-15, the record says 1990-01-01
    expect(await checksFor(driver.id)).toBe(1);
    expect((await nin(id)).status).toBe('SUBMITTED');
    const shown = await detail(id, admin.token);
    expect(shown.verification).toMatchObject({ licence: { status: 'found' }, nin: { status: 'not_verified' } });
    // the date of birth and expiry are corrected: found, then confirmed by the administrator, and a repeat press asks nobody
    await h.pool.query(`UPDATE driver_applications SET date_of_birth = '1990-01-01' WHERE id = $1`, [id]);
    await h.pool.query(`UPDATE application_documents SET expires_on = $2 WHERE application_id = $1 AND kind = 'drivers_licence'`, [id, res.body.record.expiryDate]); // the record's expiry date
    const ok = await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(admin.token)).expect(200);
    expect(ok.body.verification.status).toBe('found');
    await h.http().post(`/admin/driver-applications/${id}/verification/licence/confirm`).set(h.auth(admin.token)).expect(200);
    const repeat = await h.http().post(`/admin/driver-applications/${id}/qoreid/run`).set(h.auth(admin.token)).expect(200);
    expect(repeat.body).toMatchObject({ alreadyVerified: true, provider: null });
    expect(await checksFor(driver.id)).toBe(1);
    // a different expiry date on the licence is a different detail
    await h.pool.query(`UPDATE application_documents SET expires_on = expires_on + 30 WHERE application_id = $1 AND kind = 'drivers_licence'`, [id]);
    expect((await detail(id, admin.token)).verification.licence.status).toBe('not_verified');
  });
});
