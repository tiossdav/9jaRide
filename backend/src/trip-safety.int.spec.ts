import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { keys } from './dispatch/dispatch.types';
import { TripSafetyService } from './rides/trip-safety.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The safety net around a trip's time and fare: billing stops at arrival, an End trip saved offline keeps its own time, long stops are not billed, quiet phones
// and stuck drivers reach staff, the rider's phone backs up a silent driver, and a fare that cannot be trusted is priced at the quote.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;
const MIN = 60_000;

suite('trip safety net', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp({ tripLimits: true });
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  // reviews left open would show in the other suites' pop-up checks, which share this database
  afterAll(async () => { await h.pool.query(`UPDATE trip_reviews SET resolved_at = now(), resolution = 'test cleanup' WHERE resolved_at IS NULL`); await h.close(); });
  const redis = () => h.app.get(DispatchService)['redis'];
  const safety = () => h.app.get(TripSafetyService);

  /** A booked ride the driver started `startedAgoMin` minutes ago (quote: 4 km, 700 s). */
  async function trip(startedAgoMin: number) {
    const rider = await h.login('rider', 'Safety Rider');
    const driver = await h.login('driver', 'Safety Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - make_interval(secs => $2))`, [rideId, startedAgoMin * 60]);
    const complete = (body: Record<string, unknown> = {}) => h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM: 4000, durationS: 1200, waitingS: 0, ...body });
    const reviews = async (kind?: string) => (await h.pool.query(`SELECT kind, detail, resolved_at FROM trip_reviews WHERE ride_id = $1 ${kind ? `AND kind = '${kind}'` : ''}`, [rideId])).rows;
    return { rider, driver, rideId, complete, reviews };
  }
  const fare = async (rideId: string) => (await h.pool.query(`SELECT distance_m, duration_s FROM ride_fares WHERE ride_id = $1`, [rideId])).rows[0];

  it('stops billing at arrival, and puts a driver who then waited more than 5 minutes in front of staff with the proof', async () => {
    const t = await trip(20);
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, destination_arrived_at) VALUES ($1, now() - interval '10 minutes')`, [t.rideId]);
    const attempts = [Date.now() - 6 * MIN, Date.now() - 3 * MIN];
    await t.complete({ attempts }).expect(200);
    const f = await fare(t.rideId);
    expect(f.duration_s).toBeGreaterThanOrEqual(595); // 20 minutes since the start, arrived at minute 10: billed 10 minutes
    expect(f.duration_s).toBeLessThanOrEqual(605);
    const [r] = await t.reviews('destination_wait');
    expect(r.detail.failedAttempts).toHaveLength(2);
  });

  it('keeps the time of an End trip tap that was saved offline, and flags it when it reached the server late', async () => {
    const t = await trip(20);
    await t.complete({ endedAt: Date.now() - 5 * MIN }).expect(200);
    const f = await fare(t.rideId);
    expect(f.duration_s).toBeGreaterThanOrEqual(895); // started 20 minutes ago, ended 5 minutes ago
    expect(f.duration_s).toBeLessThanOrEqual(905);
    expect((await t.reviews('end_saved_late')).length).toBe(1);
    // a tap time in the future is not believed: the time runs to now
    const u = await trip(10);
    await u.complete({ endedAt: Date.now() + 60 * MIN }).expect(200);
    expect((await fare(u.rideId)).duration_s).toBeGreaterThanOrEqual(600);
    expect((await fare(u.rideId)).duration_s).toBeLessThanOrEqual(606);
  });

  it('does not bill the time the car stood still beyond 5 minutes', async () => {
    const t = await trip(20);
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, idle_s) VALUES ($1, 240)`, [t.rideId]);
    await t.complete().expect(200);
    const f = await fare(t.rideId);
    expect(f.duration_s).toBeGreaterThanOrEqual(1200 - 240 - 5);
    expect(f.duration_s).toBeLessThanOrEqual(1200 - 240 + 5);
  });

  it('tells staff when a car has not moved for 5 minutes, and clears it when it moves', async () => {
    const t = await trip(15);
    await redis().hset(keys.driverState(t.driver.id), { at: String(Date.now()), lat: '6.5', lng: '3.4', status: 'on_trip' });
    const now = Date.now();
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, trip_anchor) VALUES ($1, $2)`, [t.rideId, JSON.stringify({ lat: 6.5, lng: 3.4, atMs: now - 6 * MIN, stillMs: now - 20_000 })]);
    await safety().scan(now);
    expect((await t.reviews('no_movement')).filter((r) => !r.resolved_at)).toHaveLength(1);
    await h.pool.query(`UPDATE ride_tracking SET trip_anchor = $2 WHERE ride_id = $1`, [t.rideId, JSON.stringify({ lat: 6.51, lng: 3.41, atMs: now - 5_000 })]);
    await safety().scan(now);
    expect((await t.reviews('no_movement')).filter((r) => !r.resolved_at)).toHaveLength(0);
    await redis().del(keys.driverState(t.driver.id));
  });

  it('asks the rider\'s phone to report only when the driver\'s is silent, keeps what it sends, and tells staff who is reporting', async () => {
    const t = await trip(15);
    const rider = (body: object) => h.http().post(`/rides/${t.rideId}/rider-location`).set(h.auth(t.rider.token)).send(body);
    // the driver's phone is reporting: the rider's position is not collected
    await redis().hset(keys.driverState(t.driver.id), { at: String(Date.now()), lat: '6.5', lng: '3.4', status: 'on_trip' });
    expect((await rider({ lat: 6.49, lng: 3.39 }).expect(200)).body.kept).toBe(false);
    expect((await h.http().get(`/rides/${t.rideId}/driver-location`).set(h.auth(t.rider.token)).expect(200)).body.shareYourLocation).toBeUndefined();

    // it goes quiet: the rider's app is told to share, and its readings are kept
    await redis().del(keys.driverState(t.driver.id));
    const pos = (await h.http().get(`/rides/${t.rideId}/driver-location`).set(h.auth(t.rider.token)).expect(200)).body;
    expect(pos).toMatchObject({ shareYourLocation: true });
    expect((await rider({ lat: 6.49, lng: 3.39, accuracyM: 12 }).expect(200)).body.kept).toBe(true);
    await h.http().post(`/rides/${t.rideId}/rider-location`).set(h.auth((await h.login('rider', 'Someone Else')).token)).send({ lat: 6.49, lng: 3.39 }).expect(404); // not their trip

    // nobody is reporting: critical; once the rider's phone is, it is the backup instead
    await h.pool.query(`DELETE FROM rider_location_points WHERE ride_id = $1`, [t.rideId]);
    await redis().set(`ride:${t.rideId}:silent-since`, String(Date.now() - 400_000), 'EX', 3600); // the driver has been quiet for almost 7 minutes
    await safety().scan();
    expect((await t.reviews('both_silent')).filter((r) => !r.resolved_at)).toHaveLength(1);
    expect((await rider({ lat: 6.49, lng: 3.39 }).expect(200)).body.kept).toBe(true);
    await safety().scan();
    expect((await t.reviews('both_silent')).filter((r) => !r.resolved_at)).toHaveLength(0);
    expect((await t.reviews('rider_backup')).filter((r) => !r.resolved_at)).toHaveLength(1);
  });

  it('prices a trip at its quote when nobody\'s phone was reporting it, and tells staff', async () => {
    const t = await trip(30);
    await h.pool.query(`INSERT INTO trip_reviews (ride_id, kind) VALUES ($1, 'both_silent')`, [t.rideId]);
    await t.complete({ distanceM: 9000, durationS: 1800 }).expect(200);
    expect(await fare(t.rideId)).toMatchObject({ distance_m: 4000, duration_s: 700 }); // the quoted distance and time
    expect((await t.reviews('priced_at_quote')).length).toBe(1);
  });

  it('holds a fare far above the quote at the quote and puts it in front of staff, and leaves an ordinary trip alone', async () => {
    process.env.FARE_HOLD_MULTIPLIER = '1.5';
    try {
      const big = await trip(40);
      await big.complete({ distanceM: 30_000, durationS: 2400 }).expect(200); // 30 km against a 4 km quote
      expect(await fare(big.rideId)).toMatchObject({ distance_m: 4000, duration_s: 700 });
      expect((await big.reviews('fare_held')).length).toBe(1);

      const normal = await trip(12);
      await normal.complete({ distanceM: 4600, durationS: 720 }).expect(200);
      expect((await fare(normal.rideId)).distance_m).toBe(4600);
      expect((await normal.reviews('fare_held')).length).toBe(0);
    } finally { process.env.FARE_HOLD_MULTIPLIER = '0'; }
  });

  it('shows staff the open reviews and lets them resolve one with a note, and keeps everyone else out', async () => {
    const t = await trip(20);
    await safety().raise(t.rideId, 'destination_wait', { arrivedAt: new Date().toISOString() });
    const support = await h.staff('support');
    const finance = await h.staff('finance');
    await h.http().get('/admin/trip-reviews').set(h.auth(t.rider.token)).expect(403);
    await h.http().get('/admin/trip-reviews').set(h.auth(finance.token)).expect(403);
    const list = (await h.http().get('/admin/trip-reviews').set(h.auth(support.token)).expect(200)).body as { id: string; kind: string; severity: string; trip: { id: string } }[];
    const mine = list.find((r) => r.trip.id === t.rideId)!;
    expect(mine).toMatchObject({ kind: 'destination_wait', severity: 'critical' });
    // it also reaches the bell
    const bell = (await h.http().get('/admin/console/notifications').query({ since: new Date(Date.now() - 3_600_000).toISOString() }).set(h.auth(support.token)).expect(200)).body;
    expect(JSON.stringify(bell)).toContain(`review:${mine.id}`);
    await h.http().post(`/admin/trip-reviews/${mine.id}/resolve`).set(h.auth(support.token)).send({ note: 'x' }).expect(400);
    await h.http().post(`/admin/trip-reviews/${mine.id}/resolve`).set(h.auth(support.token)).send({ note: 'Spoke to the driver; the rider had left. Fare stands.' }).expect(204);
    await h.http().post(`/admin/trip-reviews/${mine.id}/resolve`).set(h.auth(support.token)).send({ note: 'again please' }).expect(404);
    expect(((await h.http().get('/admin/trip-reviews').set(h.auth(support.token)).expect(200)).body as { id: string }[]).map((r) => r.id)).not.toContain(mine.id);
    expect((await h.http().get('/admin/trip-reviews/count').set(h.auth(support.token)).expect(200)).body).toEqual({ open: expect.any(Number), critical: expect.any(Number) });
  });
});
