import { randomUUID } from 'crypto';
import { retentionDays, LocationRetentionWorker } from './rides/location-retention.worker';
import { RidesService } from './rides/rides.service';
import { TrackingService } from './rides/tracking.service';
import { bootApp } from './testing/harness.testing';

// GPS: why readings are ignored, the route after the trip, how long points are kept, who looked, and trips ended far from the drop-off.
// Real HTTP, Postgres and Valkey. Skipped unless INTEGRATION=1.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const DAY = 86_400_000;

suite('GPS trails, retention and checks', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(async () => { await h.close(); });

  /** A finished trip whose status changes and ten GPS points all happened `daysAgo` days ago (the ride's drop-off is at 6.4 N, 3.4 E). */
  async function trip(daysAgo: number) {
    const rider = await h.login('rider'); const driver = await h.login('driver');
    const ride = await h.completedRide(rider.id, driver.id, 100_000);
    const t0 = Date.now() - daysAgo * DAY;
    await h.pool.query(`UPDATE rides SET created_at = $2 WHERE id = $1`, [ride, new Date(t0)]);
    for (const [s, off] of [['DRIVER_ASSIGNED', 0], ['IN_TRANSIT', 60_000], ['TRIP_COMPLETED', 300_000]] as const) {
      await h.pool.query(`INSERT INTO ride_status_history (ride_id, to_status, created_at) VALUES ($1, $2, $3)`, [ride, s, new Date(t0 + off)]);
    }
    for (let i = 0; i < 10; i++) {
      await h.pool.query(
        `INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m, speed_kmh) VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, 8, 30)`,
        [driver.id, new Date(t0 + 20_000 + i * 20_000), 3.3 + i * 0.01, 6.5 - i * 0.01]);
    }
    return { ride, rider, driver };
  }
  const live = async (driverId: string) => Number((await h.pool.query(`SELECT count(*)::int AS n FROM driver_location_points WHERE driver_id = $1`, [driverId])).rows[0].n);
  const trail = async (rideId: string) => (await h.http().get(`/admin/console/trips/${rideId}/trail`).set(h.auth((await h.staff('support')).token)).expect(200)).body;
  const clean = () => h.app.get(LocationRetentionWorker).run(7);

  it('reads the number of days to keep from the settings, seven by default, never less than one', () => {
    expect(retentionDays({})).toBe(7);
    expect(retentionDays({ LOCATION_RETENTION_DAYS: '14' })).toBe(14);
    expect(retentionDays({ LOCATION_RETENTION_DAYS: '0' })).toBe(7);
    expect(retentionDays({ LOCATION_RETENTION_DAYS: 'x' })).toBe(7);
  });

  it('deletes points older than seven days, keeps newer ones, and keeps the trail of a flagged trip, one with an SOS, and one staff kept', async () => {
    const old = await trip(10); const recent = await trip(1); const flagged = await trip(10); const sos = await trip(10); const kept = await trip(10);
    await h.pool.query(`INSERT INTO trip_distance_checks (ride_id, claimed_m, trail_m, trail_points, flagged) VALUES ($1, 9000, 1000, 10, true)`, [flagged.ride]);
    await h.pool.query(`INSERT INTO sos_events (idempotency_key, raised_by, raised_by_role, ride_id) VALUES ($1, $2, 'rider', $3)`, [randomUUID(), sos.rider.id, sos.ride]);
    const support = await h.staff('support');
    await h.http().post(`/admin/console/trips/${kept.ride}/keep-trail`).set(h.auth(support.token)).send({ reason: 'driver disputes the fare' }).expect(200, { held: true, points: 10 });

    expect(await clean()).toBeGreaterThanOrEqual(40); // the four old trips' points
    for (const t of [old, flagged, sos, kept]) expect(await live(t.driver.id)).toBe(0);
    expect(await live(recent.driver.id)).toBe(10);

    expect(await trail(old.ride)).toMatchObject({ source: 'none', total: 0 }); // nothing kept: cleared after seven days
    expect(await trail(recent.ride)).toMatchObject({ source: 'live', total: 10, held: false, retentionDays: 7 });
    expect(await trail(flagged.ride)).toMatchObject({ source: 'archive', reason: 'flagged', total: 10 });
    expect(await trail(sos.ride)).toMatchObject({ source: 'archive', reason: 'sos', total: 10 });
    expect(await trail(kept.ride)).toMatchObject({ source: 'archive', held: true, total: 10 });
    expect(await clean()).toBe(0); // a second run finds nothing more, and nothing is archived twice
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM trip_trail_archive WHERE ride_id = $1`, [flagged.ride])).rows[0].n).toBe(10);
  });

  it('archives a flagged trip\'s trail before deleting it even when the clean-up was off for days', async () => {
    const t = await trip(20);
    await h.pool.query(`INSERT INTO trip_distance_checks (ride_id, claimed_m, trail_m, trail_points, flagged) VALUES ($1, 9000, 1000, 10, true)`, [t.ride]);
    await clean();
    expect(await live(t.driver.id)).toBe(0);
    expect(await trail(t.ride)).toMatchObject({ source: 'archive', total: 10 });
  });

  it('shows the route of a recent trip with its start and end, and refuses anyone but support and admin; keeping needs a driver', async () => {
    const t = await trip(1);
    const finance = await h.staff('finance');
    await h.http().get(`/admin/console/trips/${t.ride}/trail`).expect(401);
    await h.http().get(`/admin/console/trips/${t.ride}/trail`).set(h.auth(finance.token)).expect(403);
    await h.http().post(`/admin/console/trips/${t.ride}/keep-trail`).set(h.auth(finance.token)).send({}).expect(403);
    const r = await trail(t.ride);
    expect(r.points).toHaveLength(10);
    expect(r.points[0]).toMatchObject({ accuracyM: 8, speedKmh: 30 });
    expect(r.pickup).toMatchObject({ lat: 6.5, lng: 3.3 });
    expect(r.dropoff).toMatchObject({ lat: 6.4, lng: 3.4 });
    await h.http().get(`/admin/console/trips/${randomUUID()}/trail`).set(h.auth((await h.staff('support')).token)).expect(404);
  });

  it('says why readings were ignored: standing still, a poor fix, a jump, a repeat', async () => {
    const rider = await h.login('rider'); const driver = await h.login('driver');
    const ride = await h.completedRide(rider.id, driver.id, 100_000);
    const start = Date.now() - 120_000;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT' WHERE id = $1`, [ride]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, to_status, created_at) VALUES ($1, 'IN_TRANSIT', $2)`, [ride, new Date(start - 5_000)]);
    const at = (s: number, lat: number, accuracyM = 10) => ({ lat, lng: 3.3, atMs: start + s * 1000, accuracyM });
    await h.app.get(TrackingService).record(driver.id, ride, [
      at(0, 6.5),            // the first good reading
      at(10, 6.501),         // about 111 m on: counted
      at(5, 6.5015),         // older than the last one kept: a repeat
      at(20, 6.50101),       // about a metre on: standing still
      at(25, 6.502, 80),     // a poor fix, worse than 50 m
      at(30, 7.5),           // 110 km in ten seconds: a jump
    ]);
    const t = (await h.http().get(`/admin/console/trips/${ride}`).set(h.auth((await h.staff('support')).token)).expect(200)).body;
    expect(t.tracking).toMatchObject({ acceptedPoints: 2, ignoredPoints: 4, ignoredBecause: { noise: 1, inaccurate: 1, jump: 1, duplicate: 1 } });
  });

  it('flags a trip ended far from its drop-off, and not one ended close to it', async () => {
    const rides = h.app.get(RidesService) as unknown as { checkTripDistance(r: string, d: string, claimed: number): Promise<void> };
    const point = (driverId: string, lng: number, lat: number) => h.pool.query(
      `INSERT INTO driver_location_points (driver_id, recorded_at, location, accuracy_m) VALUES ($1, now() - interval '20 seconds', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, 8)`, [driverId, lng, lat]);
    const far = await h.login('rider'); const farDriver = await h.login('driver');
    const farRide = await h.completedRide(far.id, farDriver.id, 100_000);
    await point(farDriver.id, 3.43, 6.4); // about 3.3 km short of the drop-off at 3.4 E, 6.4 N
    await rides.checkTripDistance(farRide, farDriver.id, 1000);
    const a = (await h.pool.query(`SELECT ended_far_m, flagged FROM trip_distance_checks WHERE ride_id = $1`, [farRide])).rows[0];
    expect(a.flagged).toBe(true);
    expect(a.ended_far_m).toBeGreaterThan(3000); expect(a.ended_far_m).toBeLessThan(3600);

    const near = await h.login('rider'); const nearDriver = await h.login('driver');
    const nearRide = await h.completedRide(near.id, nearDriver.id, 100_000);
    await point(nearDriver.id, 3.4005, 6.4);
    await rides.checkTripDistance(nearRide, nearDriver.id, 1000);
    const b = (await h.pool.query(`SELECT ended_far_m, flagged FROM trip_distance_checks WHERE ride_id = $1`, [nearRide])).rows[0];
    expect(b.flagged).toBe(false);
    expect(b.ended_far_m).toBeLessThan(100);
    // and the trip detail tells staff
    const detail = (await h.http().get(`/admin/console/trips/${farRide}`).set(h.auth((await h.staff('support')).token)).expect(200)).body;
    expect(detail.check).toMatchObject({ flagged: true });
    expect(detail.check.endedFarM).toBeGreaterThan(3000);
  });

  it('writes down who looked at where drivers are, once per person per fifteen minutes, and every look at a past route', async () => {
    const a = await h.staff('support'); const b = await h.staff('admin');
    const rows = async (id: string, path: string) => Number((await h.pool.query(`SELECT count(*)::int AS n FROM staff_audit_log WHERE staff_id = $1 AND path = $2`, [id, path])).rows[0].n);
    const get = (tok: string, path: string) => h.http().get(path).set(h.auth(tok)).expect(200);
    await get(a.token, '/admin/console/live-trips'); await get(a.token, '/admin/console/live-trips'); await get(a.token, '/admin/console/live-trips');
    expect(await rows(a.id, '/admin/console/live-trips')).toBe(1); // the page refreshes every 5 seconds, so a look is written once
    await get(b.token, '/admin/console/live-trips');
    expect(await rows(b.id, '/admin/console/live-trips')).toBe(1); // a different person is a different entry
    const t = await trip(1);
    await get(a.token, `/admin/console/trips/${t.ride}/trail`); await get(a.token, `/admin/console/trips/${t.ride}/trail`);
    expect(await rows(a.id, '/admin/console/trips/:id/trail')).toBe(2); // a past route is written every time it is opened
    process.env.LOCATION_VIEW_AUDIT_SECONDS = '1'; // the window is fifteen minutes (the log cannot be edited to move time along), so shorten it
    try {
      await new Promise((r) => setTimeout(r, 1200));
      await get(a.token, '/admin/console/live-trips');
      expect(await rows(a.id, '/admin/console/live-trips')).toBe(2); // once the window has passed it is written again
    } finally { delete process.env.LOCATION_VIEW_AUDIT_SECONDS; }
  });
});
