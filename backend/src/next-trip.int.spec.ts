import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { keys } from './dispatch/dispatch.types';
import { bootApp, uniquePlate } from './testing/harness.testing';

// A driver within 1 km of where their trip ends may be offered, and may accept, ONE more ride to start after it. The current trip is not touched by any of it.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
// Around Kano on purpose: the other suites book around Lagos and Abuja in the same database.
const start1 = { lat: 11.97, lng: 8.5 };
const end1 = { lat: 12.0, lng: 8.52 };        // where the first trip ends
const nearEnd1 = { lat: 12.002, lng: 8.522 };  // about 300 m from it
const farFromEnd1 = { lat: 11.98, lng: 8.51 }; // a few km from it
const pickup2 = { lat: 12.004, lng: 8.524 };
const end2 = { lat: 12.05, lng: 8.55 };

suite('taking one more ride near the end of the current trip', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  const riders: string[] = [];
  const drivers: string[] = [];
  afterEach(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE rider_id = ANY($1::uuid[]) AND status = 'SEARCHING_DRIVER'`, [riders]);
    const redis = h.app.get(DispatchService)['redis'];
    for (const id of drivers) await redis.del(keys.driverState(id), keys.driverOffer(id), keys.driverRide(id), keys.driverNextRide(id), keys.driverRideEnd(id)).catch(() => undefined);
    for (const id of drivers) await redis.zrem(keys.geo('package'), id);
  });
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });
  const redis = () => h.app.get(DispatchService)['redis'];

  const book = async (rider: { token: string }, pickup: { lat: number; lng: number }, dropoff: { lat: number; lng: number }) => {
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
    return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'A', dropoffAddress: 'B' }).expect(200)).body.rideId as string;
  };

  /** A driver in the middle of a trip that ends at end1, as the apps leave it: in transit, with the trip's end noted. */
  async function onATrip() {
    const rider1 = await h.login('rider', 'First Rider');
    const rider2 = await h.login('rider', 'Second Rider');
    riders.push(rider1.id, rider2.id);
    const driver = await h.login('driver', 'Busy Driver');
    drivers.push(driver.id);
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    const ride1 = await book(rider1, start1, end1);
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [ride1, driver.id]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - interval '10 minutes')`, [ride1]);
    await redis().set(keys.driverRide(driver.id), ride1, 'EX', 3600);
    await redis().set(keys.driverRideEnd(driver.id), `${end1.lat},${end1.lng}`, 'EX', 3600);
    const ping = (at: { lat: number; lng: number }) => h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: at.lat, lng: at.lng, accuracyM: 8 }).expect(204);
    const api = (m: 'get' | 'post', path: string) => h.http()[m](path).set(h.auth(driver.token));
    const offeredTo = async (rideId: string, tries = 32) => {
      for (let i = 0; i < tries; i++) {
        await h.app.get(DispatchService).advance(rideId);
        if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1 AND driver_id = $2`, [rideId, driver.id])).rowCount) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    return { rider1, rider2, driver, ride1, ping, api, offeredTo };
  }
  const status = async (driverId: string) => redis().hget(keys.driverState(driverId), 'status');

  it('offers nothing to a driver still far from the end of the trip, and an offer within 1 km of it', async () => {
    const t = await onATrip();
    await t.ping(farFromEnd1);
    expect(await status(t.driver.id)).toBe('on_trip');
    const ride2 = await book(t.rider2, pickup2, end2);
    expect(await t.offeredTo(ride2, 8)).toBe(false); // too far from the end

    await t.ping(nearEnd1);
    expect(await status(t.driver.id)).toBe('finishing');
    expect(await t.offeredTo(ride2)).toBe(true);
  });

  it('lets the driver accept it to start after the current trip, which carries on untouched until it is finished', async () => {
    const t = await onATrip();
    await t.ping(nearEnd1);
    const ride2 = await book(t.rider2, pickup2, end2);
    expect(await t.offeredTo(ride2)).toBe(true);
    await t.api('post', `/driver/rides/${ride2}/accept`).expect(200);

    // the new ride waits behind the first: the driver's current ride is still the first one
    expect((await h.pool.query(`SELECT status, follows_ride_id FROM rides WHERE id = $1`, [ride2])).rows[0]).toMatchObject({ status: 'DRIVER_ASSIGNED', follows_ride_id: t.ride1 });
    const active = (await t.api('get', '/driver/rides/active').expect(200)).body.ride;
    expect(active).toMatchObject({ rideId: t.ride1, status: 'IN_TRANSIT', nextTrip: { rideId: ride2, riderName: 'Second' } });
    expect((await h.pool.query(`SELECT status FROM rides WHERE id = $1`, [t.ride1])).rows[0].status).toBe('IN_TRANSIT');
    expect(await redis().get(keys.driverRide(t.driver.id))).toBe(t.ride1);
    expect(await redis().get(keys.driverNextRide(t.driver.id))).toBe(ride2);

    // only one is allowed to wait: nothing more is offered
    await t.ping(nearEnd1);
    const ride3 = await book(t.rider1, pickup2, end2);
    expect(await t.offeredTo(ride3, 8)).toBe(false);

    // finishing the first trip prices it as usual and makes the waiting ride the current one
    await t.api('post', `/driver/rides/${t.ride1}/complete`).send({ distanceM: 6000, durationS: 900, waitingS: 0 }).expect(200);
    expect(Number((await h.pool.query(`SELECT total_kobo FROM ride_fares WHERE ride_id = $1`, [t.ride1])).rows[0].total_kobo)).toBeGreaterThan(0);
    const after = (await t.api('get', '/driver/rides/active').expect(200)).body.ride;
    expect(after).toMatchObject({ rideId: ride2, status: 'DRIVER_ASSIGNED', nextTrip: null });
    expect((await h.pool.query(`SELECT follows_ride_id FROM rides WHERE id = $1`, [ride2])).rows[0].follows_ride_id).toBeNull();
    expect(await redis().get(keys.driverRide(t.driver.id))).toBe(ride2);
    expect(await redis().get(keys.driverNextRide(t.driver.id))).toBeNull();
  });

  it('keeps the current trip when the rider of the waiting ride cancels, and frees the waiting place', async () => {
    const t = await onATrip();
    await t.ping(nearEnd1);
    const ride2 = await book(t.rider2, pickup2, end2);
    expect(await t.offeredTo(ride2)).toBe(true);
    await t.api('post', `/driver/rides/${ride2}/accept`).expect(200);
    await h.http().post(`/rides/${ride2}/cancel`).set(h.auth(t.rider2.token)).send({}).expect(200);
    expect(await redis().get(keys.driverRide(t.driver.id))).toBe(t.ride1); // the current trip is still the driver's
    expect(await redis().get(keys.driverNextRide(t.driver.id))).toBeNull();
    expect((await t.api('get', '/driver/rides/active').expect(200)).body.ride).toMatchObject({ rideId: t.ride1, nextTrip: null });
    await t.ping(nearEnd1);
    expect(await status(t.driver.id)).toBe('finishing'); // and another ride may be taken
  });
});
