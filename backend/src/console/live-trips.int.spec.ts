import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from '../testing/harness.testing';
import { ConsoleService } from './console.service';

describe('how fresh a GPS reading is', () => {
  it('is live for half a minute, delayed for two, then stale; and none when there is no reading at all', () => {
    expect(ConsoleService.signalOf(null)).toBe('none');
    expect(ConsoleService.signalOf(0)).toBe('live');
    expect(ConsoleService.signalOf(30)).toBe('live');
    expect(ConsoleService.signalOf(31)).toBe('delayed');
    expect(ConsoleService.signalOf(120)).toBe('delayed');
    expect(ConsoleService.signalOf(121)).toBe('stale');
  });

  it('thins a long trail to a limit but always keeps the first and the last point', () => {
    const trail = Array.from({ length: 1000 }, (_, i) => i);
    const thin = ConsoleService.thin(trail, 60);
    expect(thin).toHaveLength(60);
    expect(thin[0]).toBe(0);
    expect(thin[59]).toBe(999);
    expect(thin).toEqual([...thin].sort((a, b) => a - b)); // still in order
    expect(ConsoleService.thin([1, 2, 3], 60)).toEqual([1, 2, 3]);
  });
});

// Real Postgres. A trip is put straight into the database (a ride on its way, with the driver's readings), so the monitoring screens can be checked at exact ages.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('live trip GPS monitoring', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  async function tripOnTheRoad(status: 'DRIVER_ASSIGNED' | 'IN_TRANSIT' | 'TRIP_COMPLETED' = 'IN_TRANSIT') {
    const rider = await h.login('rider', 'Live Rider');
    const driver = await h.login('driver', 'Live Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'regular', 'Toyota', 'Silver', $2)`, [driver.id, uniquePlate()]);
    const ride = (await h.pool.query(
      `INSERT INTO rides (short_code, rider_id, driver_id, category, status, payment_status, payment_method, pickup, dropoff, pickup_address, dropoff_address, idempotency_key)
       VALUES ($1, $2, $3, 'regular', $4, 'UNPAID', 'cash', ST_SetSRID(ST_MakePoint(3.3, 6.5), 4326)::geography, ST_SetSRID(ST_MakePoint(3.4, 6.4), 4326)::geography, 'Ikeja City Mall', 'Lekki Phase 1', $5) RETURNING id`,
      [randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(), rider.id, driver.id, status, randomUUID()])).rows[0].id as string;
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, to_status, created_at) VALUES ($1, 'DRIVER_ASSIGNED', now() - interval '10 minutes'), ($1, 'IN_TRANSIT', now() - interval '5 minutes')`, [ride]);
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, pickup_leg_m, trip_m) VALUES ($1, 800, 2400)`, [ride]);
    const point = (lat: number, lng: number, agoSeconds: number, acc: number, speed: number) => h.pool.query(
      `INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m, speed_kmh) VALUES ($1, now() - ($2 || ' seconds')::interval, ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography, $5, $6)`,
      [driver.id, String(agoSeconds), lat, lng, acc, speed]);
    return { rider, driver, ride, point };
  }

  it('lists a trip in progress with the driver\'s newest reading, how fresh it is, and the way travelled', async () => {
    const support = await h.staff('support');
    const { driver, ride, point } = await tripOnTheRoad();
    await point(6.50, 3.30, 120, 12, 20);
    await point(6.49, 3.31, 60, 9, 35);
    await point(6.48, 3.32, 8, 6.5, 41.5);

    const res = (await h.http().get('/admin/console/live-trips').set(h.auth(support.token)).expect(200)).body;
    const t = res.trips.find((x: { id: string }) => x.id === ride);
    expect(t).toMatchObject({
      code: expect.any(String), status: 'IN_TRANSIT', rider: { name: 'Live Rider' }, driver: { id: driver.id, name: 'Live Driver', vehicle: expect.stringContaining('Silver Toyota') },
      pickup: { address: 'Ikeja City Mall' }, dropoff: { address: 'Lekki Phase 1' }, distanceM: { toPickup: 800, trip: 2400 },
    });
    expect(t.current).toMatchObject({ lat: 6.48, lng: 3.32, speedKmh: 41.5, accuracyM: 6.5, signal: 'live' });
    expect(t.current.ageSeconds).toBeLessThan(20);
    expect(t.route).toEqual([{ lat: 6.5, lng: 3.3 }, { lat: 6.49, lng: 3.31 }, { lat: 6.48, lng: 3.32 }]);
    expect(res.counts.ongoing).toBe(res.trips.length);
    expect(res.counts.live).toBeGreaterThanOrEqual(1);
  });

  it('marks a reading delayed after thirty seconds and stale after two minutes, and a trip with no reading as having none', async () => {
    const support = await h.staff('support');
    const get = async (id: string) => (await h.http().get('/admin/console/live-trips').set(h.auth(support.token)).expect(200)).body.trips.find((x: { id: string }) => x.id === id);
    const slow = await tripOnTheRoad(); await slow.point(6.5, 3.3, 75, 10, 12);
    const old = await tripOnTheRoad(); await old.point(6.5, 3.3, 400, 10, 0);
    const silent = await tripOnTheRoad();
    expect((await get(slow.ride)).current.signal).toBe('delayed');
    expect((await get(old.ride)).current.signal).toBe('stale');
    const none = await get(silent.ride);
    expect(none.current).toMatchObject({ signal: 'none', lat: null, lng: null, ageSeconds: null });
    expect(none.route).toEqual([]);
  });

  it('shows one trip in full: both people, addresses, live coordinates, speed, accuracy, last update, status and the whole route', async () => {
    const support = await h.staff('support');
    const { rider, driver, ride, point } = await tripOnTheRoad();
    for (let i = 0; i < 5; i++) await point(6.5 - i * 0.002, 3.3 + i * 0.002, 200 - i * 40, 5 + i, 30 + i);
    const t = (await h.http().get(`/admin/console/live-trips/${ride}`).set(h.auth(support.token)).expect(200)).body;
    expect(t).toMatchObject({ id: ride, ongoing: true, status: 'IN_TRANSIT', rider: { id: rider.id, name: 'Live Rider' }, driver: { id: driver.id, name: 'Live Driver' } });
    expect(t.rider.phone).toBeTruthy();
    expect(t.driver.phone).toBeTruthy();
    expect(t.current).toMatchObject({ lat: 6.492, lng: 3.308, speedKmh: 34, accuracyM: 9, signal: 'delayed' });
    expect(new Date(t.current.at).getTime()).toBeLessThan(Date.now());
    expect(t.route).toHaveLength(5);
    expect(t.route[0]).toMatchObject({ lat: 6.5, lng: 3.3, speedKmh: 30, accuracyM: 5 });
    expect(t.distanceM).toEqual({ toPickup: 800, trip: 2400 });
    expect(t.acceptedAt).toBeTruthy();
    expect(t.startedAt).toBeTruthy();
    expect(t.timeline.map((x: { status: string }) => x.status)).toEqual(['DRIVER_ASSIGNED', 'IN_TRANSIT']);
  });

  it('is for staff only, answers 404 for a trip that does not exist, and a finished trip is no longer shown as live', async () => {
    const support = await h.staff('support');
    const done = await tripOnTheRoad('TRIP_COMPLETED');
    await done.point(6.5, 3.3, 5, 5, 10);
    const rider = await h.login('rider', 'Nosy Rider');
    await h.http().get('/admin/console/live-trips').set(h.auth(rider.token)).expect(403);
    await h.http().get('/admin/console/live-trips').expect(401);
    await h.http().get(`/admin/console/live-trips/${randomUUID()}`).set(h.auth(support.token)).expect(404);
    const list = (await h.http().get('/admin/console/live-trips').set(h.auth(support.token)).expect(200)).body;
    expect(list.trips.some((x: { id: string }) => x.id === done.ride)).toBe(false);
    const detail = (await h.http().get(`/admin/console/live-trips/${done.ride}`).set(h.auth(support.token)).expect(200)).body;
    expect(detail).toMatchObject({ ongoing: false, status: 'TRIP_COMPLETED' });
    expect(detail.current.signal).toBe('none'); // nothing is live about a finished trip
  });
});
