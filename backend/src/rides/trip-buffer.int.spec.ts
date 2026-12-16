import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { REDIS } from '../common/infra.module';
import { bootApp, uniquePlate } from '../testing/harness.testing';
import { TripBufferWorker } from './trip-buffer.module';
import { keys } from '../dispatch/dispatch.types';

// A driver's readings wait in Valkey and reach the database later; nothing that prices or shows a trip may miss them meanwhile.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5, lng: 3.3 };
const dropoff = { lat: 6.5, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;

suite('buffered trip data: Valkey first, the database every few minutes', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp({ bufferSeconds: 300 });
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    await h.app.get(TripBufferWorker).saveAll();
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function inTransit() {
    const rider = await h.login('rider', 'Buffer Rider');
    const driver = await h.login('driver', 'Buffer Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 11000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - interval '10 minutes')`, [rideId]);
    await h.app.get<Redis>(REDIS).set(keys.driverRide(driver.id), rideId);
    /** Readings 0.001 degrees (about 110 m) and 10 s apart, `from` to `to` steps along the way. */
    const drive = (from: number, to: number) => h.http().post('/driver/location/batch').set(h.auth(driver.token)).send({
      points: Array.from({ length: to - from + 1 }, (_, k) => ({ lat: pickup.lat, lng: pickup.lng + (from + k) * 0.001, accuracyM: 8, recordedAt: new Date(Date.now() - (60 - from - k) * 10_000).toISOString() })),
    }).expect(200);
    return { rider, driver, rideId, drive };
  }
  const inDb = async (driverId: string, rideId: string) => ({
    points: (await h.pool.query(`SELECT count(*)::int AS n FROM driver_location_points WHERE driver_id = $1`, [driverId])).rows[0].n as number,
    tripM: ((await h.pool.query(`SELECT trip_m FROM ride_tracking WHERE ride_id = $1`, [rideId])).rows[0]?.trip_m ?? null) as number | null,
  });

  it('keeps readings out of the database until the save, while the rider still sees the distance grow', async () => {
    const t = await inTransit();
    await t.drive(0, 10);
    await t.drive(11, 20);
    expect(await inDb(t.driver.id, t.rideId)).toEqual({ points: 0, tripM: null });
    const seen = (await h.http().get(`/rides/${t.rideId}`).set(h.auth(t.rider.token)).expect(200)).body;
    expect(seen.tracking.tripTravelledM).toBeGreaterThan(2000);
    await h.app.get(TripBufferWorker).saveAll();
    expect(await inDb(t.driver.id, t.rideId)).toEqual({ points: 21, tripM: seen.tracking.tripTravelledM });
    // and carries on from what was saved, without counting anything twice
    await t.drive(21, 30);
    await h.app.get(TripBufferWorker).saveAll();
    const after = await inDb(t.driver.id, t.rideId);
    expect(after.points).toBe(31);
    expect(after.tripM!).toBeGreaterThan(seen.tracking.tripTravelledM + 900);
    expect(after.tripM!).toBeLessThan(seen.tracking.tripTravelledM + 1300);
  });

  it('shows staff the waiting readings on the live screen without saving them', async () => {
    const t = await inTransit();
    await t.drive(0, 10);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', now() - interval '20 minutes')`, [t.rideId]);
    const support = await h.staff('support');
    const trip = (await h.http().get(`/admin/console/live-trips/${t.rideId}`).set(h.auth(support.token)).expect(200)).body;
    expect(trip.route.length).toBe(11);
    expect((await inDb(t.driver.id, t.rideId)).points).toBe(0);
  });

  it('saves everything before a finished trip is priced', async () => {
    const t = await inTransit();
    await t.drive(0, 20);
    expect((await inDb(t.driver.id, t.rideId)).points).toBe(0);
    await h.http().post(`/driver/rides/${t.rideId}/complete`).set(h.auth(t.driver.token)).send({ distanceM: 2200, durationS: 600, waitingS: 0 }).expect(200);
    const db = await inDb(t.driver.id, t.rideId);
    expect(db.points).toBe(21);
    expect(db.tripM!).toBeGreaterThan(2000);
    const row = (await h.pool.query(`SELECT finished_at FROM ride_tracking WHERE ride_id = $1`, [t.rideId])).rows[0];
    expect(row.finished_at).not.toBeNull();
  });
});
