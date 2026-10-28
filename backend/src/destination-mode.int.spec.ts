import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Destination Mode ("Preferred Route"): a driver who turns it on is offered only rides going to the place they chose, twice a day at most.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const lekki = { lat: 6.4474, lng: 3.5654 };
const ikeja = { lat: 6.6018, lng: 3.3515 };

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
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function setup() {
    const rider = await h.login('rider', 'Route Rider');
    const driver = await h.login('driver', 'Route Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const api = (m: 'get' | 'post', path: string) => h.http()[m](path).set(h.auth(driver.token));
    const book = async (dropoff: { lat: number; lng: number }) => {
      const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
      return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Somewhere' }).expect(200)).body.rideId as string;
    };
    /** Runs the matching for a ride for a couple of seconds (the background sweeper runs it too, and only one runs at a time) and says whether this driver was offered it. */
    const offeredTo = async (rideId: string) => {
      for (let i = 0; i < 10; i++) {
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

    const started = (await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...lekki }).expect(200)).body;
    expect(started).toMatchObject({ active: { label: 'Lekki' }, usesToday: 1, usesLeft: 1 });

    const toIkeja = await book(ikeja);
    expect(await offeredTo(toIkeja)).toBe(false); // going somewhere else: skipped while the mode is on

    const nearLekki = { lat: lekki.lat + 0.01, lng: lekki.lng - 0.01 }; // about 1.5 km from the place: still "going there"
    const toLekki = await book(nearLekki);
    expect(await offeredTo(toLekki)).toBe(true);
    await h.pool.query(`UPDATE ride_offers SET status = 'DECLINED', responded_at = now() WHERE ride_id = $1`, [toLekki]);
    await h.app.get(DispatchService)['redis'].del(`driver:${(await h.pool.query(`SELECT driver_id FROM ride_offers WHERE ride_id = $1`, [toLekki])).rows[0].driver_id}:offer`);

    await api('post', '/driver/destination-mode/stop').expect(200);
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toBeNull();
    expect(await offeredTo(toIkeja)).toBe(true); // the mode is off: the Ikeja ride reaches them like any other
  });

  it('allows two uses a day, charges nothing for the same place again or for turning it off, and then refuses', async () => {
    const { api } = await setup();
    const start = (place: { lat: number; lng: number }, label: string) => api('post', '/driver/destination-mode/start').send({ label, ...place });
    await start(lekki, 'Lekki').expect(200);
    expect((await start(lekki, 'Lekki').expect(200)).body.usesToday).toBe(1); // the same place while it is on costs nothing
    await api('post', '/driver/destination-mode/stop').expect(200);
    expect((await api('get', '/driver/destination-mode').expect(200)).body).toMatchObject({ usesToday: 1, usesLeft: 1 }); // turning it off gives nothing back
    expect((await start(ikeja, 'Ikeja').expect(200)).body).toMatchObject({ usesToday: 2, usesLeft: 0 });
    const third = await start(lekki, 'Lekki').expect(409);
    expect(third.body.code).toBe('no_uses_left');
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toMatchObject({ label: 'Ikeja' }); // a refused try changes nothing
  });

  it('refuses a place outside the service area, ends when the driver goes offline, and is for drivers only', async () => {
    const { api } = await setup();
    await api('post', '/driver/destination-mode/start').send({ label: 'London', lat: 51.5, lng: -0.12 }).expect(400);
    await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...lekki }).expect(200);
    await api('post', '/driver/offline').expect(204);
    expect((await api('get', '/driver/destination-mode').expect(200)).body.active).toBeNull();
    const rider = await h.login('rider', 'Route Rider Two');
    await h.http().get('/driver/destination-mode').set(h.auth(rider.token)).expect(403);
    await h.http().get('/driver/destination-mode').expect(401);
  });

  it('ends after the trip is finished, and the use it took stays used', async () => {
    const { api, driver, book, offeredTo } = await setup();
    await api('post', '/driver/destination-mode/start').send({ label: 'Lekki', ...lekki }).expect(200);
    const rideId = await book(lekki);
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
