import { randomUUID } from 'crypto';
import { Client, Pool } from 'pg';
import { bootApp, uniquePlate } from '../testing/harness.testing';
import { LocationRetentionWorker } from './location-retention.worker';
import { TrailStore } from './trail-store';

// The GPS trail in a database of its own: pricing checks, staff screens and the evidence archive must work as they did when it was in the main one.
// It makes a second database of its own, which the restricted logins of the "run as the application's own login" check (TEST_OWNER_DATABASE_URL) may not do:
// that check leaves it out, and the ordinary check runs it.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL && !process.env.TEST_OWNER_DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5, lng: 3.3 };
const dropoff = { lat: 6.5, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;

suite('GPS trail kept on the server, apart from the main database', () => {
  let h: Harness;
  let trail: Pool;
  beforeAll(async () => {
    const url = process.env.DATABASE_URL!.replace(/\/[^/?]+(\?|$)/, '/jaride_trail_test$1');
    const admin = new Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    try {
      if (!(await admin.query(`SELECT 1 FROM pg_database WHERE datname = 'jaride_trail_test'`)).rowCount) await admin.query('CREATE DATABASE jaride_trail_test');
    } finally {
      await admin.end(); // never left open, so a failure here cannot keep the test run from finishing
    }
    process.env.TRAIL_DATABASE_URL = url;
    h = await bootApp({ tripLimits: true });
    trail = new Pool({ connectionString: url });
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    delete process.env.TRAIL_DATABASE_URL;
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await trail.end();
    await h.close();
  });

  async function drivenTrip() {
    const rider = await h.login('rider', 'Trail Rider');
    const driver = await h.login('driver', 'Trail Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 11000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    await h.pool.query(
      `INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'SEARCHING_DRIVER', 'DRIVER_ASSIGNED', now() - interval '12 minutes'), ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - interval '10 minutes')`, [rideId]);
    const { REDIS } = await import('../common/infra.module');
    const { keys } = await import('../dispatch/dispatch.types');
    await h.app.get<any>(REDIS).set(keys.driverRide(driver.id), rideId);
    await h.http().post('/driver/location/batch').set(h.auth(driver.token)).send({
      points: Array.from({ length: 21 }, (_, k) => ({ lat: pickup.lat, lng: pickup.lng + k * 0.001, accuracyM: 8, recordedAt: new Date(Date.now() - (60 - k) * 10_000).toISOString() })),
    }).expect(200);
    return { rider, driver, rideId };
  }
  const count = async (db: Pool, sql: string, id: string) => Number((await db.query(sql, [id])).rows[0].n);
  const POINTS = `SELECT count(*)::int AS n FROM driver_location_points WHERE driver_id = $1`;

  it('writes the trail to the server database only, and still checks the finished trip against it', async () => {
    const t = await drivenTrip();
    expect(await count(trail, POINTS, t.driver.id)).toBe(21);
    expect(await count(h.pool, POINTS, t.driver.id)).toBe(0);
    await h.http().post(`/driver/rides/${t.rideId}/complete`).set(h.auth(t.driver.token)).send({ distanceM: 9000, durationS: 600, waitingS: 0 }).expect(200);
    const check = (await h.pool.query(`SELECT trail_points, trail_m, flagged FROM trip_distance_checks WHERE ride_id = $1`, [t.rideId])).rows[0];
    expect(check.trail_points).toBe(21);
    expect(check.trail_m).toBeGreaterThan(2000);
    expect(check.flagged).toBe(true); // 9 km claimed against about 2.2 km driven
    const support = await h.staff('support');
    const seen = (await h.http().get(`/admin/console/trips/${t.rideId}/trail`).set(h.auth(support.token)).expect(200)).body;
    expect(seen).toMatchObject({ source: 'live', total: 21 });
  });

  it('still finishes and times a trip while the trail database is down', async () => {
    const t = await drivenTrip();
    const down = jest.spyOn(h.app.get(TrailStore), 'query').mockRejectedValue(new Error('the trail database is down'));
    try {
      await h.http().post(`/driver/rides/${t.rideId}/complete`).set(h.auth(t.driver.token)).send({ distanceM: 2200, durationS: 5, waitingS: 0 }).expect(200);
    } finally {
      down.mockRestore();
    }
    const fare = (await h.pool.query(`SELECT duration_s FROM ride_fares WHERE ride_id = $1`, [t.rideId])).rows[0];
    expect(fare.duration_s).toBeGreaterThanOrEqual(600); // the server's clock, not the phone's 5 seconds
  });

  it('copies a kept trip to the archive in the main database, and archives flagged trips before deleting old points', async () => {
    const kept = await drivenTrip();
    const support = await h.staff('support');
    await h.http().post(`/admin/console/trips/${kept.rideId}/keep-trail`).set(h.auth(support.token)).send({ reason: 'disputed' }).expect(200, { held: true, points: 21 });

    const flagged = await drivenTrip();
    await h.pool.query(`INSERT INTO trip_distance_checks (ride_id, claimed_m, trail_m, trail_points, flagged) VALUES ($1, 9000, 2000, 21, true)`, [flagged.rideId]);
    await trail.query(`UPDATE driver_location_points SET recorded_at = recorded_at - interval '8 days' WHERE driver_id = $1`, [flagged.driver.id]);
    await h.pool.query(`UPDATE ride_status_history SET created_at = created_at - interval '8 days' WHERE ride_id = $1`, [flagged.rideId]);
    await h.pool.query(`UPDATE rides SET created_at = created_at - interval '8 days' WHERE id = $1`, [flagged.rideId]);
    await h.app.get(LocationRetentionWorker).run(7);
    expect(await count(trail, POINTS, flagged.driver.id)).toBe(0);
    expect(await count(trail, POINTS, kept.driver.id)).toBe(21); // recent points stay
    const archived = (await h.pool.query(`SELECT * FROM archived_trip_trail($1)`, [flagged.rideId])).rows;
    expect(archived.length).toBe(21);
    expect(archived[0].reason).toBe('flagged');
  });
});
