import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { keys } from './dispatch/dispatch.types';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Destination Mode ("Preferred Route"): a driver who turns it on is offered only rides going to the place they chose, twice a day at most.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
// Far from Lagos on purpose: the other suites book rides around Lagos in the same database, and a ride from one of them must not take this driver's one open offer.
const pickup = { lat: 9.0765, lng: 7.3986 };
const placeA = { lat: 9.0579, lng: 7.4951 }; // the place the driver chooses
const placeB = { lat: 9.15, lng: 7.32 };     // somewhere else

suite('destination mode (preferred route)', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  // Every test books rides from the same place. A ride one test leaves searching would be offered to the NEXT test's driver (it matches the same pickup, and sometimes
  // the same chosen place) and take that driver's one open offer, so each test cancels the rides it made.
  // The same goes for the drivers: one a test pinged stays "available" in matching for 45 seconds, and a ride is offered to ONE driver at a time, so a leftover
  // driver (tied on distance, not in the mode) could be offered the next test's ride first and hold it for the whole 15 second offer. Each test takes its drivers
  // out of matching when it ends.
  const riders: string[] = [];
  const drivers: string[] = [];
  afterEach(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE rider_id = ANY($1::uuid[]) AND status = 'SEARCHING_DRIVER'`, [riders]);
    const redis = h.app.get(DispatchService)['redis'];
    for (const id of drivers) await redis.multi().del(keys.driverState(id)).del(keys.driverOffer(id)).zrem(keys.geo('package'), id).exec();
  });
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function setup() {
    const rider = await h.login('rider', 'Route Rider');
    riders.push(rider.id);
    const driver = await h.login('driver', 'Route Driver');
    drivers.push(driver.id);
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const api = (m: 'get' | 'post', path: string) => h.http()[m](path).set(h.auth(driver.token));
    const book = async (dropoff: { lat: number; lng: number }) => {
      const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
      return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Somewhere' }).expect(200)).body.rideId as string;
    };
    /** Runs the matching for a ride for a couple of seconds (the background sweeper runs it too, and only one runs at a time) and says whether this driver was offered it. */
    const offeredTo = async (rideId: string, tries = 32) => { // up to about 8 seconds; a ride that must NOT be offered is given less
      for (let i = 0; i < tries; i++) {
        await h.app.get(DispatchService).advance(rideId);
        if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1 AND driver_id = $2`, [rideId, driver.id])).rowCount) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    return { driver, api, book, offeredTo };
  }

  it('offers a driver only the rides going to their chosen place, and everything again once it is off', async () => {
    const { api, book, offeredTo } = await setup();
    expect((await api('get', '/driver/destination-mode').expect(200)).body).toEqual({ active: null, usesToday: 0, usesLeft: 2, limit: 2 });

    const started = (await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...placeA }).expect(200)).body;
    expect(started).toMatchObject({ active: { label: 'Lekki' }, usesToday: 1, usesLeft: 1 });

    const toB = await book(placeB);
    expect(await offeredTo(toB, 8)).toBe(false); // going somewhere else: skipped while the mode is on

    const nearPlaceA = { lat: placeA.lat + 0.01, lng: placeA.lng - 0.01 }; // about 1.5 km from the place: still "going there"
    const toA = await book(nearPlaceA);
    expect(await offeredTo(toA)).toBe(true);
    await h.pool.query(`UPDATE ride_offers SET status = 'DECLINED', responded_at = now() WHERE ride_id = $1`, [toA]);
    await h.app.get(DispatchService)['redis'].del(`driver:${(await h.pool.query(`SELECT driver_id FROM ride_offers WHERE ride_id = $1`, [toA])).rows[0].driver_id}:offer`);

    await api('post', '/driver/destination-mode/stop').expect(200);
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toBeNull();
    expect(await offeredTo(toB)).toBe(true); // the mode is off: the Ikeja ride reaches them like any other
  });

  it('allows two uses a day, charges nothing for the same place again or for turning it off, and then refuses', async () => {
    const { api } = await setup();
    const start = (place: { lat: number; lng: number }, label: string) => api('post', '/driver/destination-mode/start').send({ label, ...place });
    await start(placeA, 'Lekki').expect(200);
    expect((await start(placeA, 'Lekki').expect(200)).body.usesToday).toBe(1); // the same place while it is on costs nothing
    await api('post', '/driver/destination-mode/stop').expect(200);
    expect((await api('get', '/driver/destination-mode').expect(200)).body).toMatchObject({ usesToday: 1, usesLeft: 1 }); // turning it off gives nothing back
    expect((await start(placeB, 'Ikeja').expect(200)).body).toMatchObject({ usesToday: 2, usesLeft: 0 });
    const third = await start(placeA, 'Lekki').expect(409);
    expect(third.body.code).toBe('no_uses_left');
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toMatchObject({ label: 'Ikeja' }); // a refused try changes nothing
  });

  it('refuses a place outside the service area, ends when the driver goes offline, and is for drivers only', async () => {
    const { api } = await setup();
    await api('post', '/driver/destination-mode/start').send({ label: 'London', lat: 51.5, lng: -0.12 }).expect(400);
    await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...placeA }).expect(200);
    await api('post', '/driver/offline').expect(204);
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toBeNull();
    const rider = await h.login('rider', 'Route Rider Two');
    await h.http().get('/driver/destination-mode').set(h.auth(rider.token)).expect(403);
    await h.http().get('/driver/destination-mode').expect(401);
  });

  it('ends after the trip is finished, and the use it took stays used', async () => {
    const { api, driver, book, offeredTo } = await setup();
    await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...placeA }).expect(200);
    const rideId = await book(placeA);
    expect(await offeredTo(rideId)).toBe(true);
    await api('post', `/driver/rides/${rideId}/accept`).expect(200);
    await api('post', `/driver/rides/${rideId}/arrive`).expect(204);
    await api('post', `/driver/rides/${rideId}/start`).expect(204);
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toMatchObject({ label: 'Lekki' }); // still on during the trip
    await api('post', `/driver/rides/${rideId}/complete`).send({ distanceM: 6000, durationS: 900, waitingS: 0 }).expect(200);
    expect((await api('get', '/driver/destination-mode').expect(200)).body).toEqual({ active: null, usesToday: 1, usesLeft: 1, limit: 2 });
    void driver;
  });
});
