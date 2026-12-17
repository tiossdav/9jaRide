import { bootApp } from './testing/harness.testing';

// The Revenue, Wallet and Reconciliation screens read these. Skipped unless INTEGRATION=1.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('finance screens', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(async () => { await h.close(); });

  const get = (path: string, token: string) => h.http().get(`/admin/console/${path}`).set(h.auth(token));
  const today = async () => (await h.pool.query(`SELECT to_char((now() AT TIME ZONE 'Africa/Lagos')::date, 'YYYY-MM-DD') AS d`)).rows[0].d as string;

  it('splits revenue into collected and not collected, with the promo, by month and by day', async () => {
    const finance = await h.staff('finance');
    const support = await h.staff('support');
    const rider = await h.login('rider');
    const driver = await h.login('driver');
    const before = (await get('revenue/summary', finance.token).expect(200)).body;
    const paid = await h.completedRide(rider.id, driver.id, 100_000);
    const unpaid = await h.completedRide(rider.id, driver.id, 40_000);
    await h.pool.query(`UPDATE rides SET payment_status = 'UNPAID' WHERE id = $1`, [unpaid]);
    await h.pool.query(`UPDATE rides SET promo_discount_kobo = 10_000 WHERE id = $1`, [paid]);

    const after = (await get('revenue/summary', finance.token).expect(200)).body;
    expect(after.tripKobo - before.tripKobo).toBe(140_000);       // fares before the promo
    expect(after.paidKobo - before.paidKobo).toBe(130_000);       // what riders were charged after it
    expect(after.successKobo - before.successKobo).toBe(90_000);  // collected
    expect(after.failedKobo - before.failedKobo).toBe(40_000);    // completed, not collected
    expect(after.promoKobo - before.promoKobo).toBe(10_000);
    expect(after.months).toHaveLength(12);
    expect(after.years).toContain(after.year);
    const m = new Date().getUTCMonth();
    expect(after.months[m].successKobo - before.months[m].successKobo).toBe(90_000);

    const d = await today();
    const days = (await get(`revenue/days?from=${d}&to=${d}`, finance.token).expect(200)).body;
    expect(days.total).toBe(1);
    expect(days.items[0]).toMatchObject({ day: d });
    expect(days.items[0].successTrips).toBeGreaterThanOrEqual(1);
    expect(days.items[0].failedTrips).toBeGreaterThanOrEqual(1);
    expect((await get(`revenue/days?from=2001-01-01&to=2001-01-02`, finance.token).expect(200)).body.items).toHaveLength(0);
    await get('revenue/days?from=yesterday', finance.token).expect(400);
    await get('revenue/summary', support.token).expect(403);
  });

  it('lists wallet movements with totals, and filters them', async () => {
    const finance = await h.staff('finance');
    const rider = await h.login('rider', 'Wallet Wendy');
    await h.fund(rider.id, 5_000);
    const all = (await get(`wallet/transactions?userId=${rider.id}`, finance.token).expect(200)).body;
    expect(all.total).toBe(1);
    expect(all.items[0]).toMatchObject({ name: 'Wallet Wendy', userType: 'customer', type: 'credit', amountKobo: 5_000, status: 'Successful' });
    expect(all.creditKobo).toBe(5_000);
    expect(all.unusedKobo).toBe(5_000);
    expect(all.debitKobo).toBe(0);
    expect((await get(`wallet/transactions?userId=${rider.id}&type=debit`, finance.token).expect(200)).body.items).toHaveLength(0);
    expect((await get(`wallet/transactions?userId=${rider.id}&userType=driver`, finance.token).expect(200)).body.items).toHaveLength(0);
    expect((await get(`wallet/transactions?userId=${rider.id}&userType=customer&type=credit`, finance.token).expect(200)).body.items).toHaveLength(1);
    await get('wallet/transactions?type=sideways', finance.token).expect(400);
  });

  it('shows one row per day with the service charge and how it is shared', async () => {
    const finance = await h.staff('finance');
    const d = await today();
    const r = (await get(`reconciliation/days?from=${d}&to=${d}`, finance.token).expect(200)).body;
    expect(r.shareNames.length).toBeGreaterThan(0);
    expect(r.total).toBe(1);
    const row = r.items[0];
    expect(row.trips).toBeGreaterThanOrEqual(2);
    // every kobo of the service charge is accounted for by the parties that share it
    expect(Object.values(row.shares as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(row.serviceChargeKobo);
  });

  it('filters the trips list by day and by whether the payment was collected, and shows phones', async () => {
    const admin = await h.staff('admin');
    const d = await today();
    const failed = (await get(`trips?from=${d}&to=${d}&charge=failed`, admin.token).expect(200)).body;
    expect(failed.items.length).toBeGreaterThanOrEqual(1);
    expect(failed.items.every((t: { status: string; paymentStatus: string }) => t.status === 'TRIP_COMPLETED' && t.paymentStatus !== 'PAID')).toBe(true);
    expect(failed.items[0]).toHaveProperty('riderPhone');
    expect((await get(`trips?from=2001-01-01&to=2001-01-02`, admin.token).expect(200)).body.items).toHaveLength(0);
    await get('trips?charge=maybe', admin.token).expect(400);
  });

  it('totals the payouts for drivers and for stakeholders', async () => {
    const finance = await h.staff('finance');
    for (const kind of ['driver', 'stakeholder']) {
      const t = (await get(`payouts/summary?kind=${kind}`, finance.token).expect(200)).body;
      expect(t).toEqual(expect.objectContaining({ totalKobo: expect.any(Number), awaitingKobo: expect.any(Number), approvedUnpaidKobo: expect.any(Number), paidKobo: expect.any(Number) }));
      expect(t.totalKobo).toBeGreaterThanOrEqual(t.paidKobo + t.awaitingKobo + t.approvedUnpaidKobo);
    }
    await get('payouts/summary?kind=other', finance.token).expect(400);
  });

  it("shows a customer's rating, ratings and referrals on their profile, to staff only", async () => {
    const admin = await h.staff('admin');
    const rider = await h.login('rider', 'Profile Pat');
    const driver = await h.login('driver', 'Profile Drew');
    const ride = await h.completedRide(rider.id, driver.id, 50_000);
    await h.http().post(`/rides/${ride}/rating`).set(h.auth(driver.token)).send({ stars: 4, tags: ['Polite'] });
    await h.pool.query(`INSERT INTO ride_ratings (ride_id, rater_id, stars, tags, direction) VALUES ($1, $2, 4, '{}', 'driver_to_rider') ON CONFLICT DO NOTHING`, [ride, driver.id]);
    await h.pool.query(`INSERT INTO referrals (referrer_id, referred_id) VALUES ($1, $2)`, [driver.id, rider.id]);
    const p = (await get(`people/${rider.id}`, admin.token).expect(200)).body;
    expect(p).toMatchObject({ role: 'rider', riderRating: 4, riderRatings: 1 });
    expect(p).toHaveProperty('email');
    const ratings = (await get(`people/${rider.id}/ratings`, admin.token).expect(200)).body;
    expect(ratings[0]).toMatchObject({ stars: 4, from: 'Profile Drew' });
    const refs = (await get(`people/${rider.id}/referrals`, admin.token).expect(200)).body;
    expect(refs[0]).toMatchObject({ direction: 'brought_by', person: { name: 'Profile Drew' } });
    await h.http().get(`/admin/console/people/${rider.id}/ratings`).expect(401);
  });
});
