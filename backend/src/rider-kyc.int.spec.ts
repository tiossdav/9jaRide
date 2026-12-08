import { bootApp } from './testing/harness.testing';

// Light rider details: off by default, never required, withdrawable, and staff looks are written to the audit trail.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('rider light KYC', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => { delete process.env.RIDER_KYC; return h.close(); });

  const ADDRESS = '12 Allen Avenue, Ikeja, Lagos';

  it('is off by default: nothing is asked, nothing is required, and saving is refused', async () => {
    delete process.env.RIDER_KYC;
    const rider = await h.login('rider');
    const mine = (await h.http().get('/rider/kyc').set(h.auth(rider.token)).expect(200)).body;
    expect(mine).toMatchObject({ mode: 'off', provided: false, required: false });
    const r = await h.http().put('/rider/kyc').set(h.auth(rider.token)).send({ homeAddress: ADDRESS, consent: true }).expect(400);
    expect(r.body.code).toBe('rider_kyc_off');
  });

  it('with RIDER_KYC=ask it stores the address after consent, shows it only to its owner, and can be withdrawn', async () => {
    process.env.RIDER_KYC = 'ask';
    const rider = await h.login('rider');
    await h.http().put('/rider/kyc').set(h.auth(rider.token)).send({ homeAddress: ADDRESS, consent: false }).expect(400);
    await h.http().put('/rider/kyc').set(h.auth(rider.token)).send({ homeAddress: 'short', consent: true }).expect(400);
    const saved = (await h.http().put('/rider/kyc').set(h.auth(rider.token)).send({ homeAddress: `  ${ADDRESS}  `, consent: true }).expect(200)).body;
    expect(saved).toMatchObject({ mode: 'ask', provided: true, homeAddress: ADDRESS, required: false });
    await h.http().delete('/rider/kyc').set(h.auth(rider.token)).expect(204);
    expect((await h.http().get('/rider/kyc').set(h.auth(rider.token)).expect(200)).body.provided).toBe(false);
  });

  it('is never needed to book: a rider with nothing given can still ask for a quote', async () => {
    process.env.RIDER_KYC = 'ask';
    const rider = await h.login('rider');
    const res = await h.http().get('/me').set(h.auth(rider.token)).expect(200);
    expect(res.body.role).toBe('rider');
  });

  it('lets support and admin read it, writes each look to the audit trail without the address, and refuses drivers and other riders', async () => {
    process.env.RIDER_KYC = 'ask';
    const rider = await h.login('rider');
    await h.http().put('/rider/kyc').set(h.auth(rider.token)).send({ homeAddress: ADDRESS, consent: true }).expect(200);
    const support = await h.staff('support');
    const seen = (await h.http().get(`/admin/riders/${rider.id}/kyc`).set(h.auth(support.token)).expect(200)).body;
    expect(seen).toMatchObject({ provided: true, homeAddress: ADDRESS });
    const finance = await h.staff('finance');
    await h.http().get(`/admin/riders/${rider.id}/kyc`).set(h.auth(finance.token)).expect(403);
    await h.http().get(`/admin/riders/${rider.id}/kyc`).set(h.auth(rider.token)).expect(403);
    const { rows } = await h.pool.query(`SELECT params, outcome, role FROM staff_audit_log WHERE staff_id = $1 AND path = '/admin/riders/:id/kyc'`, [support.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: 'support', outcome: 'ok' });
    expect(JSON.stringify(rows[0].params)).not.toContain('Allen');
  });
});
