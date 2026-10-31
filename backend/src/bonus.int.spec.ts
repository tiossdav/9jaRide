import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Bonuses and referrals: awards are made by finished trips, wait for a staff member, and are paid from their own account only while it holds enough.
// Real Postgres and Valkey, the same HTTP calls the apps and the portal make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;

async function prices(h: Harness) {
  await h.pool.query(
    `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
     VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
    [randomUUID(), randomUUID()],
  );
}

/** A finished cash trip between the two people. `drivenM` is what the server's GPS record says was driven (the way to the pickup is added to it). */
async function finishTrip(h: Harness, rider: { id: string; token: string }, driver: { id: string; token: string }, drivenM = 4000) {
  const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
  const booked = await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
    .send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200);
  const rideId = booked.body.rideId as string;
  await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
  await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - interval '10 minutes')`, [rideId]);
  await h.pool.query(`INSERT INTO ride_tracking (ride_id, pickup_leg_m, trip_m) VALUES ($1, 500, $2) ON CONFLICT (ride_id) DO UPDATE SET pickup_leg_m = 500, trip_m = $2`, [rideId, drivenM]);
  await h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM: 4000, durationS: 600, waitingS: 0 }).expect(200);
  // the bonus check runs just after the trip is settled, without holding it up
  await new Promise((r) => setTimeout(r, 400));
  return rideId;
}

const newDriver = async (h: Harness, name: string) => {
  const d = await h.login('driver', name);
  await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [d.id, uniquePlate()]);
  return d;
};
const balance = async (h: Harness, code: string) =>
  Number((await h.pool.query(`SELECT COALESCE(sum(e.amount_kobo), 0)::bigint AS b FROM ledger_accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id WHERE a.code = $1`, [code])).rows[0].b);
const awardsOf = async (h: Harness, userId: string) => (await h.pool.query(`SELECT id, kind, milestone, amount_kobo, status FROM bonus_awards WHERE user_id = $1 ORDER BY created_at`, [userId])).rows;

suite('bonuses and referrals', () => {
  let h: Harness;
  let admin: { token: string };
  beforeAll(async () => { h = await bootApp(); await prices(h); admin = await h.staff('admin'); }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE bonus_rules SET amount_kobo = 0 WHERE kind = 'maintenance'`);
    await h.close();
  });

  it('gives each person a code, and does not let them use their own, a wrong one, or a second one', async () => {
    const a = await h.login('rider', 'Ada Referrer');
    const b = await h.login('driver', 'Bayo Newcomer');
    const mine = (await h.http().get('/referral').set(h.auth(a.token)).expect(200)).body;
    expect(mine.code).toMatch(/^[A-Z2-9]{6}$/);
    expect((await h.http().get('/referral').set(h.auth(a.token)).expect(200)).body.code).toBe(mine.code); // the same one every time
    expect(mine).toMatchObject({ broughtIn: 0, rewardKobo: 50_000, canApplyCode: true });
    await h.http().post('/referral/apply').set(h.auth(a.token)).send({ code: mine.code }).expect(400); // their own
    await h.http().post('/referral/apply').set(h.auth(b.token)).send({ code: 'ZZZZZZ' }).expect(400);
    await h.http().post('/referral/apply').set(h.auth(b.token)).send({ code: mine.code.toLowerCase() }).expect(204); // typed in lower case
    await h.http().post('/referral/apply').set(h.auth(b.token)).send({ code: mine.code }).expect(409); // already has one
    expect((await h.http().get('/referral').set(h.auth(a.token)).expect(200)).body).toMatchObject({ broughtIn: 1, finishedFirstTrip: 0 });
    expect((await h.http().get('/referral').set(h.auth(b.token)).expect(200)).body.canApplyCode).toBe(false);
  });

  it('awards 500 naira to both after the new person\'s first finished trip, and only after a staff member approves, from a funded account', async () => {
    const referrer = await h.login('driver', 'Ola Referrer');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [referrer.id, uniquePlate()]);
    const code = (await h.http().get('/referral').set(h.auth(referrer.token)).expect(200)).body.code as string;
    const rider = await h.login('rider', 'Tola Newrider');
    const driver = await newDriver(h, 'Some Driver');
    await h.http().post('/referral/apply').set(h.auth(rider.token)).send({ code }).expect(204);
    expect(await awardsOf(h, rider.id)).toHaveLength(0); // nothing before the trip

    await finishTrip(h, rider, driver);
    const [forRider] = await awardsOf(h, rider.id);
    const [forReferrer] = await awardsOf(h, referrer.id);
    expect(forRider).toMatchObject({ kind: 'referral', status: 'PENDING', amount_kobo: '50000' });
    expect(forReferrer).toMatchObject({ kind: 'referral', status: 'PENDING', amount_kobo: '50000' });
    await finishTrip(h, rider, driver); // a second trip makes no more
    expect(await awardsOf(h, rider.id)).toHaveLength(1);
    await h.http().post('/referral/apply').set(h.auth(rider.token)).send({ code }).expect(409);

    // the admin is told, and the money stays where it is until approved
    const summary = (await h.http().get('/admin/bonus/summary').set(h.auth(admin.token)).expect(200)).body;
    expect(summary.pendingCount).toBeGreaterThanOrEqual(2);
    const walletBefore = await balance(h, `wallet:${rider.id}`);

    // an empty bonus account refuses, and says how much it has and needs
    const fundBefore = await balance(h, 'platform:bonus_fund');
    if (fundBefore < 50_000) {
      const refused = await h.http().post(`/admin/bonus/awards/${forRider.id}/approve`).set(h.auth(admin.token)).expect(409);
      expect(refused.body).toMatchObject({ code: 'bonus_account_low', neededKobo: 50_000 });
      expect((await awardsOf(h, rider.id))[0].status).toBe('PENDING');
    }
    await h.http().post('/admin/bonus/fund').set(h.auth(admin.token)).send({ amountKobo: 200_000, reference: `TEST-${randomUUID()}` }).expect(200);
    expect(await balance(h, 'platform:bonus_fund')).toBe(fundBefore + 200_000);

    await h.http().post(`/admin/bonus/awards/${forRider.id}/approve`).set(h.auth(admin.token)).expect(204);
    expect(await balance(h, `wallet:${rider.id}`)).toBe(walletBefore + 50_000);
    expect(await balance(h, 'platform:bonus_fund')).toBe(fundBefore + 150_000);
    await h.http().post(`/admin/bonus/awards/${forRider.id}/approve`).set(h.auth(admin.token)).expect(409); // never paid twice
    expect(await balance(h, `wallet:${rider.id}`)).toBe(walletBefore + 50_000);

    // a rejected award pays nothing
    await h.http().post(`/admin/bonus/awards/${forReferrer.id}/reject`).set(h.auth(admin.token)).send({ note: 'Not eligible' }).expect(204);
    expect((await awardsOf(h, referrer.id))[0].status).toBe('REJECTED');
    const listed = (await h.http().get('/admin/bonus/awards').query({ status: 'PAID' }).set(h.auth(admin.token)).expect(200)).body;
    expect(listed.items.map((i: { id: string }) => i.id)).toContain(forRider.id);
  });

  it('awards the maintenance bonus once, at 3,500 km (pickup distance and trip distance together), and never again', async () => {
    await h.http().put('/admin/bonus/rules/maintenance').set(h.auth(admin.token)).send({ amountKobo: 1_000_000, thresholdKm: 3500, active: true }).expect(204);
    const driver = await newDriver(h, 'Long Distance');
    const rider = await h.login('rider', 'Regular Rider');
    await finishTrip(h, rider, driver, 3_000_000); // 3,000 km + 0.5 km to the pickup: not yet
    expect(await awardsOf(h, driver.id)).toHaveLength(0);
    await finishTrip(h, rider, driver, 500_000); // 3,500.5 km + 0.5 km: reached
    expect(await awardsOf(h, driver.id)).toMatchObject([{ kind: 'maintenance', milestone: 1, status: 'PENDING', amount_kobo: '1000000' }]);
    await finishTrip(h, rider, driver, 100_000);
    expect(await awardsOf(h, driver.id)).toHaveLength(1); // still the first
    await finishTrip(h, rider, driver, 3_400_000); // past 7,000 km: still only the one
    expect((await awardsOf(h, driver.id)).map((a) => a.milestone)).toEqual([1]);
  });

  it('awards nothing while the maintenance amount is 0, and awards it on the next trip once it is set', async () => {
    await h.pool.query(`UPDATE bonus_rules SET amount_kobo = 0 WHERE kind = 'maintenance'`);
    const driver = await newDriver(h, 'Waiting Driver');
    const rider = await h.login('rider', 'Another Rider');
    await finishTrip(h, rider, driver, 3_600_000);
    expect(await awardsOf(h, driver.id)).toHaveLength(0);
    await h.http().put('/admin/bonus/rules/maintenance').set(h.auth(admin.token)).send({ amountKobo: 250_000, thresholdKm: 3500, active: true }).expect(204);
    await finishTrip(h, rider, driver, 1000);
    expect(await awardsOf(h, driver.id)).toMatchObject([{ milestone: 1, amount_kobo: '250000' }]);
  });

  it('takes a top-up from the source account admin chose, and only admin can add or choose one', async () => {
    const name = `Test bank ${randomUUID().slice(0, 6)}`;
    const finance = await h.staff('finance');
    await h.http().post('/admin/bonus/sources').set(h.auth(finance.token)).send({ name }).expect(403);
    const made = (await h.http().post('/admin/bonus/sources').set(h.auth(admin.token)).send({ name }).expect(200)).body.code as string;
    expect(made).toMatch(/^source:test-bank-/);
    await h.http().post('/admin/bonus/sources').set(h.auth(admin.token)).send({ name }).expect(409); // the same name twice
    await h.http().put('/admin/bonus/source').set(h.auth(finance.token)).send({ code: made }).expect(403);
    await h.http().put('/admin/bonus/source').set(h.auth(admin.token)).send({ code: `wallet:${randomUUID()}` }).expect(400); // never a person's wallet
    await h.http().put('/admin/bonus/source').set(h.auth(admin.token)).send({ code: made }).expect(204);
    const list = (await h.http().get('/admin/bonus/sources').set(h.auth(finance.token)).expect(200)).body as { code: string; chosen: boolean }[];
    expect(list.find((x) => x.code === made)!.chosen).toBe(true);
    expect(list.find((x) => x.code === 'platform:cash')!.chosen).toBe(false);

    const fundBefore = await balance(h, 'platform:bonus_fund');
    const cashBefore = await balance(h, 'platform:cash');
    await h.http().post('/admin/bonus/fund').set(h.auth(admin.token)).send({ amountKobo: 120_000, reference: `SRC-${randomUUID()}` }).expect(200);
    expect(await balance(h, made)).toBe(-120_000); // the chosen account paid
    expect(await balance(h, 'platform:cash')).toBe(cashBefore); // and the default did not
    expect(await balance(h, 'platform:bonus_fund')).toBe(fundBefore + 120_000);
    await h.http().put('/admin/bonus/source').set(h.auth(admin.token)).send({ code: 'platform:cash' }).expect(204); // back to the default for the other tests
  });

  it('keeps the bonus pages to finance and admin, and the rules and funding to admin', async () => {
    const support = await h.staff('support');
    const finance = await h.staff('finance');
    const rider = await h.login('rider', 'Plain Rider');
    for (const path of ['/admin/bonus/summary', '/admin/bonus/awards', '/admin/bonus/referrals']) {
      await h.http().get(path).set(h.auth(support.token)).expect(403);
      await h.http().get(path).set(h.auth(rider.token)).expect(403);
      await h.http().get(path).set(h.auth(finance.token)).expect(200);
    }
    await h.http().put('/admin/bonus/rules/referral').set(h.auth(finance.token)).send({ amountKobo: 1, active: true }).expect(403);
    await h.http().post('/admin/bonus/fund').set(h.auth(finance.token)).send({ amountKobo: 100, reference: 'x' }).expect(403);
    await h.http().put('/admin/bonus/rules/nonsense').set(h.auth(admin.token)).send({ amountKobo: 1, active: true }).expect(404);
  });
});
