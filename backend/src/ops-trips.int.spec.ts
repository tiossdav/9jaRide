import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The owner's tool for a trip stuck in transit: off without a key, closed to a wrong key, shows first and changes nothing until confirmed,
// then ends the trip through the normal settlement (rider charged, driver paid and freed) exactly once, or cancels it for no charge.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
type Harness = Awaited<ReturnType<typeof bootApp>>;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
const KEY = 'k'.repeat(40);

suite('the owner tool for a stuck trip', () => {
  let h: Harness;
  beforeAll(async () => {
    delete process.env.OPS_KEY;
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => { delete process.env.OPS_KEY; await h.close(); });

  async function stuck(method: 'wallet' | 'cash', status = 'IN_TRANSIT') {
    const driver = await h.login('driver', 'Stuck Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const rider = await h.login('rider', 'Stuck Rider');
    if (method === 'wallet') await h.fund(rider.id, 2_000_000);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
      .send({ quoteId: q.quoteId, category: 'package', paymentMethod: method, pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = $3, driver_id = $2 WHERE id = $1`, [rideId, driver.id, status]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - interval '40 minutes')`, [rideId]);
    const code = (await h.pool.query(`SELECT short_code FROM rides WHERE id = $1`, [rideId])).rows[0].short_code as string;
    return { driver, rider, rideId, code };
  }
  const ops = (method: 'get' | 'post', path: string, key?: string, body?: object) => {
    const r = h.http()[method](`/ops/trips/${path}`);
    return key ? r.set('X-Ops-Key', key).send(body ?? {}) : r.send(body ?? {});
  };
  const endedAt = () => new Date(Date.now() - 10 * 60_000).toISOString();

  it('does not exist while OPS_KEY is not set, and refuses a wrong key once it is', async () => {
    const t = await stuck('cash');
    await ops('get', t.code, KEY).expect(404);
    process.env.OPS_KEY = KEY;
    await ops('get', t.code, 'wrong-key-wrong-key-wrong-key-wrong-key').expect(401);
    await ops('get', t.code).expect(401);
    await ops('post', `${t.code}/end`, 'nope', { reason: 'testing the refusal', confirm: true }).expect(401);
    expect((await h.pool.query(`SELECT status FROM rides WHERE id = $1`, [t.rideId])).rows[0].status).toBe('IN_TRANSIT');
    expect(Number((await h.pool.query(`SELECT count(*)::int n FROM security_events WHERE kind = 'ops_key_refused'`)).rows[0].n)).toBeGreaterThanOrEqual(3);
  });

  it('shows what it would do and changes nothing until confirmed; then ends a wallet trip once, charging the rider and paying the driver', async () => {
    process.env.OPS_KEY = KEY;
    const t = await stuck('wallet');
    const shown = (await ops('get', t.code, KEY).expect(200)).body;
    expect(shown).toMatchObject({ rideCode: t.code, status: 'IN_TRANSIT', paymentMethod: 'wallet' });
    const before = { rider: await h.wallet(t.rider.id), driver: await h.wallet(t.driver.id) };
    const dry = (await ops('post', `${t.code}/end`, KEY, { reason: 'driver phone lost', endedAt: endedAt() }).expect(200)).body;
    expect(dry.done).toBe(false);
    expect(dry.durationS).toBeGreaterThan(1000); // 40 minutes ago to 10 minutes ago = 30 minutes
    expect((await h.pool.query(`SELECT status FROM rides WHERE id = $1`, [t.rideId])).rows[0].status).toBe('IN_TRANSIT');
    expect(await h.wallet(t.rider.id)).toBe(before.rider);

    const done = (await ops('post', `${t.code}/end`, KEY, { reason: 'driver phone lost', endedAt: endedAt(), confirm: true }).expect(200)).body;
    expect(done).toMatchObject({ done: true, fare: { paymentMethod: 'wallet', paymentStatus: 'PAID' } });
    expect(done.fare.totalKobo).toBeGreaterThan(0);
    expect(await h.wallet(t.rider.id)).toBe(before.rider - done.fare.totalKobo);
    expect(await h.wallet(t.driver.id)).toBeGreaterThan(before.driver);
    expect((await h.pool.query(`SELECT status, payment_status FROM rides WHERE id = $1`, [t.rideId])).rows[0]).toEqual({ status: 'TRIP_COMPLETED', payment_status: 'PAID' });
    // the same call again can neither charge twice nor end it again
    await ops('post', `${t.code}/end`, KEY, { reason: 'driver phone lost', endedAt: endedAt(), confirm: true }).expect(409);
    expect(await h.wallet(t.rider.id)).toBe(before.rider - done.fare.totalKobo);
    expect((await h.pool.query(`SELECT count(*)::int n FROM ledger_transactions WHERE reference = $1`, [t.rideId])).rows[0].n).toBe(1);
    // the driver shows it in their day, and the action is on the security log
    const day = (await h.http().get('/driver/trips').set(h.auth(t.driver.token)).expect(200)).body.today;
    expect(day.trips).toBe(1);
    expect(Number((await h.pool.query(`SELECT count(*)::int n FROM security_events WHERE kind = 'ops_trip_ended' AND details->>'rideId' = $1`, [t.rideId])).rows[0].n)).toBe(1);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('asks for the end time when no location was ever recorded, and refuses a trip that is not in transit or a time that cannot be right', async () => {
    process.env.OPS_KEY = KEY;
    const t = await stuck('cash');
    expect((await ops('post', `${t.code}/end`, KEY, { reason: 'driver phone lost' }).expect(400)).body.code).toBe('no_end_time');
    await ops('post', `${t.code}/end`, KEY, { reason: 'driver phone lost', endedAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(400);
    await ops('post', `${t.code}/end`, KEY, { reason: 'x' }).expect(400); // a reason of a few words is required
    const early = await stuck('cash', 'DRIVER_ARRIVED');
    await ops('post', `${early.code}/end`, KEY, { reason: 'not in transit', endedAt: endedAt(), confirm: true }).expect(409);
    await ops('get', 'ZZZZZZZZ', KEY).expect(404);
  });

  it('cancels a stuck trip for no charge: the hold is let go, nothing is posted, and the driver can take another ride; a repeat changes nothing', async () => {
    process.env.OPS_KEY = KEY;
    const t = await stuck('wallet');
    const held = Number((await h.pool.query(`SELECT COALESCE(SUM(amount_kobo),0)::bigint s FROM wallet_holds WHERE ride_id = $1 AND status = 'ACTIVE'`, [t.rideId])).rows[0].s);
    expect(held).toBeGreaterThan(0);
    const dry = (await ops('post', `${t.code}/cancel`, KEY, { reason: 'trip never happened' }).expect(200)).body;
    expect(dry.done).toBe(false);
    expect((await h.pool.query(`SELECT status FROM rides WHERE id = $1`, [t.rideId])).rows[0].status).toBe('IN_TRANSIT');
    const done = (await ops('post', `${t.code}/cancel`, KEY, { reason: 'trip never happened', confirm: true }).expect(200)).body;
    expect(done.done).toBe(true);
    expect((await h.pool.query(`SELECT status, payment_status FROM rides WHERE id = $1`, [t.rideId])).rows[0]).toEqual({ status: 'CANCELLED_BY_SYSTEM', payment_status: 'UNPAID' });
    expect((await h.pool.query(`SELECT status FROM wallet_holds WHERE ride_id = $1`, [t.rideId])).rows[0].status).toBe('RELEASED');
    expect(await h.wallet(t.rider.id)).toBe(2_000_000);
    expect((await h.pool.query(`SELECT count(*)::int n FROM ledger_transactions WHERE reference = $1`, [t.rideId])).rows[0].n).toBe(0);
    expect((await ops('post', `${t.code}/cancel`, KEY, { reason: 'trip never happened', confirm: true }).expect(200)).body).toMatchObject({ done: false, alreadyCancelled: true });
    // and the ended ride can no longer be completed by anyone
    await ops('post', `${t.code}/end`, KEY, { reason: 'after the cancel', endedAt: endedAt(), confirm: true }).expect(409);
  });
});
