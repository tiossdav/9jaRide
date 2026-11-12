import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { keys } from './dispatch/dispatch.types';
import { REDIS } from './common/infra.module';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Finishing a trip: what the driver's phone says is held against what the server saw (rides/trip-limits.ts), and a wallet that cannot pay the final fare
// no longer leaves the driver stuck at the end of the trip. Real Postgres and Valkey, the same HTTP calls the apps make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };

/** The same prices other specs use for this category, so sharing the test database changes nothing for them. */
async function prices(h: Awaited<ReturnType<typeof bootApp>>) {
  await h.pool.query(
    `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
     VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
    [randomUUID(), randomUUID()],
  );
}

type Harness = Awaited<ReturnType<typeof bootApp>>;

/** A booked ride whose driver has had it "in transit" for `startedAgoS` seconds. */
async function tripInProgress(h: Harness, opts: { method: 'cash' | 'wallet'; fund?: number; startedAgoS: number }) {
  const rider = await h.login('rider', 'Trip Rider');
  const driver = await h.login('driver', 'Trip Driver');
  await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
  if (opts.fund) await h.fund(rider.id, opts.fund);
  const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
  const booked = await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
    .send({ quoteId: q.quoteId, category: 'package', paymentMethod: opts.method, pickup, dropoff }).expect(200);
  const rideId = booked.body.rideId as string;
  await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
  await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - make_interval(secs => $2))`, [rideId, opts.startedAgoS]);
  const complete = (distanceM: number, durationS: number, waitingS = 0) =>
    h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM, durationS, waitingS });
  /** A string of readings along a line about `km` long, taken from `fromAgoS` to `toAgoS` seconds ago; `receivedAgoS` is when the server got the last of them. */
  const trail = async (points: number, km: number, fromAgoS: number, toAgoS: number, receivedAgoS = 5) => {
    const gaps = points - 1;
    const stepDeg = km / 110.6 / gaps; // a degree of longitude is about 110.6 km at Lagos's latitude
    await h.pool.query(
      `INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m, received_at)
       SELECT $1, now() - make_interval(secs => $2::float8 + ($3::float8 - $2::float8) * i / $4::float8),
              ST_SetSRID(ST_MakePoint(3.30 + i * $5::float8, 6.50), 4326)::geography, 10, now() - make_interval(secs => $6::float8)
         FROM generate_series(0, $4::int) AS i`,
      [driver.id, fromAgoS, toAgoS, gaps, stepDeg, receivedAgoS],
    );
  };
  return { rider, driver, rideId, complete, trail };
}

const fare = async (h: Harness, rideId: string) => (await h.pool.query(`SELECT distance_m, duration_s, waiting_s, total_kobo FROM ride_fares WHERE ride_id = $1`, [rideId])).rows[0];
const check = async (h: Harness, rideId: string) => (await h.pool.query(`SELECT claimed_m, flagged FROM trip_distance_checks WHERE ride_id = $1`, [rideId])).rows[0];

suite('finishing a trip: the server holds the phone\'s numbers against its own records', () => {
  let h: Harness;
  beforeAll(async () => { h = await bootApp({ tripLimits: true }); await prices(h); }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  it('leaves an honest trip exactly as the driver\'s phone measured it, and does not flag it', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await t.complete(8000, 1100, 60).expect(200);
    // the distance and waiting are the phone's; the time is from the trip's start to its end by the server's clock (1200 s and the test's own running time)
    const f = await fare(h, t.rideId);
    expect(f).toMatchObject({ distance_m: 8000, waiting_s: 60 });
    expect(f.duration_s).toBeGreaterThanOrEqual(1200);
    expect(f.duration_s).toBeLessThanOrEqual(1205);
    expect(await check(h, t.rideId)).toMatchObject({ claimed_m: 8000, flagged: false });
  });

  it('prices an inflated claim on what the clock allows, and puts the trip in front of staff with the driver\'s own figure', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await t.complete(100_000, 20_000, 10_000).expect(200); // a 20-minute trip claimed as 100 km and 5.5 hours
    const f = await fare(h, t.rideId);
    // the trip had been going 1200 s and a little over (the test's own running time): that is its time, whatever the phone says
    expect(f.duration_s).toBeGreaterThanOrEqual(1200);
    expect(f.duration_s).toBeLessThanOrEqual(1205);
    expect(f.waiting_s).toBe(f.duration_s); // waiting cannot be longer than the trip
    // and no faster than 100 km/h on average over the time the clock allows (the trip's time plus 3 minutes of room for a late start)
    expect(f.distance_m).toBeGreaterThanOrEqual(Math.floor((1200 + 180) * (100 / 3.6)) + 300);
    expect(f.distance_m).toBeLessThanOrEqual(Math.floor((1205 + 180) * (100 / 3.6)) + 300);
    expect(f.distance_m).toBeLessThan(100_000);
    expect(await check(h, t.rideId)).toMatchObject({ claimed_m: 100_000, flagged: true });
    const staff = await h.staff('support');
    const flagged = (await h.http().get('/admin/trip-checks').set(h.auth(staff.token)).expect(200)).body as { rideId: string; claimedM: number }[];
    expect(flagged.find((r) => r.rideId === t.rideId)).toMatchObject({ claimedM: 100_000 });
  });

  it('holds a claim to the phone\'s own GPS trail when that trail covers the whole trip', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await t.trail(14, 3, 1190, 20); // 14 readings along 3 km, from just after the start to just before the end
    await t.complete(15_000, 1150).expect(200);
    const f = await fare(h, t.rideId);
    expect(f.distance_m).toBeGreaterThan(2900);
    expect(f.distance_m).toBeLessThanOrEqual(5100); // 3 km of trail allows 5 km (3 km + 2 km beats 1.5 x 3 km)
    expect((await check(h, t.rideId)).flagged).toBe(true);
  });

  it('does not use a trail that does not cover the trip: a few readings, or none from the last minutes', async () => {
    const few = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await few.trail(4, 1, 1190, 20);
    await few.complete(15_000, 1150).expect(200);
    expect((await fare(h, few.rideId)).distance_m).toBe(15_000);

    const stale = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await stale.trail(14, 1, 1190, 600, 600); // the readings stopped ten minutes before the end
    await stale.complete(15_000, 1150).expect(200);
    expect((await fare(h, stale.rideId)).distance_m).toBe(15_000);
  });

  it('shows the rider what the trip costs so far, by the same fare rules, and nothing before the trip starts', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 720 }); // 12 minutes in
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, trip_m) VALUES ($1, 2000) ON CONFLICT (ride_id) DO UPDATE SET trip_m = 2000`, [t.rideId]); // and 2 km driven
    const view = (await h.http().get(`/rides/${t.rideId}`).set(h.auth(t.rider.token)).expect(200)).body;
    // booking fee 200 + 2 km at 120 + 12 minutes at 15 + daily tax 30 = 650 naira, to the nearest 10
    expect(view.runningFareKobo).toBeGreaterThanOrEqual(65_000);
    expect(view.runningFareKobo).toBeLessThanOrEqual(66_000);
    await t.complete(2000, 720).expect(200);
    const done = (await h.http().get(`/rides/${t.rideId}`).set(h.auth(t.rider.token)).expect(200)).body;
    expect(done.runningFareKobo).toBeNull(); // the trip is over: the final fare is shown
    expect(Number((await fare(h, t.rideId)).total_kobo)).toBeGreaterThanOrEqual(view.runningFareKobo);
  });

  it('prices a repeated completion on the first answer: nothing changes the second time', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    const first = (await t.complete(100_000, 20_000).expect(200)).body;
    const again = (await t.complete(8000, 600).expect(200)).body;
    expect(again.totalKobo).toBe(first.totalKobo);
  });

  it('a repeated completion leaves the driver\'s NEXT trip alone (the app retried after a dropped answer)', async () => {
    const t = await tripInProgress(h, { method: 'cash', startedAgoS: 1200 });
    await t.complete(8000, 1100).expect(200);
    // by now the driver has moved on to another trip: the first call freed them, a new ride became their current one
    const redis = h.app.get<Redis>(REDIS);
    const nextRide = randomUUID();
    await redis.set(keys.driverRide(t.driver.id), nextRide, 'EX', 3600);
    await redis.hset(keys.driverState(t.driver.id), 'status', 'on_trip');
    await t.complete(8000, 1100).expect(200); // the retry
    expect(await redis.get(keys.driverRide(t.driver.id))).toBe(nextRide);
    expect(await redis.hget(keys.driverState(t.driver.id), 'status')).toBe('on_trip');
  });
});

suite('finishing a wallet trip the wallet cannot pay', () => {
  let h: Harness;
  beforeAll(async () => { h = await bootApp(); await prices(h); }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  it('is settled from the wallet when the wallet can pay', async () => {
    const t = await tripInProgress(h, { method: 'wallet', fund: 2_000_000, startedAgoS: 600 });
    const before = await h.wallet(t.rider.id);
    const done = (await t.complete(4000, 700).expect(200)).body;
    expect(done).toMatchObject({ paymentMethod: 'wallet', paymentStatus: 'PAID' });
    expect(await h.wallet(t.rider.id)).toBe(before - done.totalKobo);
  });

  it('is settled as a cash trip when the final fare is more than the wallet holds, so the driver is not stuck', async () => {
    const t = await tripInProgress(h, { method: 'wallet', fund: 150_000, startedAgoS: 600 });
    expect(await h.wallet(t.rider.id)).toBe(150_000);
    const done = (await t.complete(20_000, 3000).expect(200)).body; // far longer than quoted: about ₦3,300 against ₦1,500 in the wallet
    expect(done.totalKobo).toBeGreaterThan(150_000);
    expect(done).toMatchObject({ paymentMethod: 'cash', paymentStatus: 'PAID' }); // the answer tells the driver to collect it
    expect(await h.wallet(t.rider.id)).toBe(150_000); // the rider's wallet was not touched
    const ride = (await h.pool.query(`SELECT status, payment_method, payment_status FROM rides WHERE id = $1`, [t.rideId])).rows[0];
    expect(ride).toEqual({ status: 'TRIP_COMPLETED', payment_method: 'cash', payment_status: 'PAID' });
    const hold = (await h.pool.query(`SELECT status FROM wallet_holds WHERE ride_id = $1`, [t.rideId])).rows[0];
    expect(hold.status).toBe('RELEASED'); // the money held for the trip is the rider's again
    // as for any cash trip, the driver owes the platform its share
    expect(await h.wallet(t.driver.id)).toBeLessThan(0);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('settles only once: a repeated completion changes no money', async () => {
    const t = await tripInProgress(h, { method: 'wallet', fund: 150_000, startedAgoS: 600 });
    await t.complete(20_000, 3000).expect(200);
    const driverBalance = await h.wallet(t.driver.id);
    await t.complete(20_000, 3000).expect(200);
    expect(await h.wallet(t.driver.id)).toBe(driverBalance);
    expect(await h.wallet(t.rider.id)).toBe(150_000);
  });
});
