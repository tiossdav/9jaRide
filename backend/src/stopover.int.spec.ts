import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { keys } from './dispatch/dispatch.types';
import { TripSafetyService } from './rides/trip-safety.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Stopover: the rider stops along the trip to get something. The first 90 seconds are free, then the waiting is paid by the minute; the trip's own per-minute charge pauses
// while the car is stopped; the rider can say "No", which stops the charge from then on and tells only the driver.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;
const MIN = 60_000;
const RATE = 5000; // 50 naira a minute of waiting

suite('stopover', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp({ tripLimits: true });
    // the same prices as the other suites, with the stopover rate set, and newer so that it is the one in force
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at, stopover_per_minute_kobo)
       VALUES ('package', now() - interval '1 hour' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now(), $3)`,
      [randomUUID(), randomUUID(), RATE],
    );
  }, 60_000);
  afterAll(async () => { await h.pool.query(`UPDATE trip_reviews SET resolved_at = now(), resolution = 'test cleanup' WHERE resolved_at IS NULL`); await h.close(); });
  const redis = () => h.app.get(DispatchService)['redis'];

  async function trip(startedAgoMin: number) {
    const rider = await h.login('rider', 'Stop Rider');
    const driver = await h.login('driver', 'Stop Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, created_at) VALUES ($1, 'DRIVER_ARRIVED', 'IN_TRANSIT', now() - make_interval(secs => $2))`, [rideId, startedAgoMin * 60]);
    const d = (m: 'get' | 'post', path: string) => h.http()[m](path).set(h.auth(driver.token));
    const r = (m: 'get' | 'post', path: string) => h.http()[m](path).set(h.auth(rider.token));
    const complete = (body: Record<string, unknown> = {}) => d('post', `/driver/rides/${rideId}/complete`).send({ distanceM: 4000, durationS: 1800, waitingS: 0, ...body });
    /** A stop that has ended, written straight into the record: from this many minutes ago to this many minutes ago. */
    const stop = (fromMinAgo: number, toMinAgo: number) =>
      h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at, ended_at) VALUES ($1, now() - make_interval(mins => $2), now() - make_interval(mins => $3))`, [rideId, fromMinAgo, toMinAgo]);
    return { rider, driver, rideId, d, r, complete, stop };
  }
  const fare = async (rideId: string) => (await h.pool.query(`SELECT duration_s, stopover_s, total_kobo FROM ride_fares WHERE ride_id = $1`, [rideId])).rows[0];
  const lines = async (rideId: string) => (await h.pool.query(`SELECT kind, label, amount_kobo FROM ride_fare_lines WHERE ride_id = $1`, [rideId])).rows;

  it('lets the driver start and end a stopover, shows it to the rider, and lets the rider say No, which only the driver hears', async () => {
    const t = await trip(10);
    expect((await t.d('get', '/driver/rides/active').expect(200)).body.ride.stopover).toMatchObject({ available: true, open: null });
    await t.d('post', `/driver/rides/${t.rideId}/stopover/start`).expect(204);
    await t.d('post', `/driver/rides/${t.rideId}/stopover/start`).expect(204); // a retried tap changes nothing
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM ride_stopovers WHERE ride_id = $1`, [t.rideId])).rows[0].n).toBe(1);

    const seen = (await t.r('get', `/rides/${t.rideId}/driver-location`).expect(200)).body.stopover;
    expect(seen).toMatchObject({ riderSaidNo: false, ratePerMinuteKobo: RATE });
    expect(new Date(seen.freeUntil).getTime() - new Date(seen.startedAt).getTime()).toBe(90_000);

    await t.r('post', `/rides/${t.rideId}/stopover/no`).expect(204);
    await t.r('post', `/rides/${t.rideId}/stopover/no`).expect(204); // a second No changes nothing
    expect((await t.d('get', '/driver/rides/active').expect(200)).body.ride.stopover.open).toMatchObject({ riderSaidNo: true }); // the driver is told
    expect(await h.pool.query(`SELECT 1 FROM trip_reviews WHERE ride_id = $1`, [t.rideId])).toMatchObject({ rowCount: 0 }); // and nobody on staff

    await t.d('post', `/driver/rides/${t.rideId}/stopover/end`).expect(204);
    expect((await t.d('get', '/driver/rides/active').expect(200)).body.ride.stopover.open).toBeNull();
    // only the people on the trip can touch it
    const other = await h.login('driver', 'Other Driver');
    await h.http().post(`/driver/rides/${t.rideId}/stopover/start`).set(h.auth(other.token)).expect(404);
    await h.http().post(`/rides/${t.rideId}/stopover/no`).set(h.auth((await h.login('rider', 'Other Rider')).token)).expect(404);
  });

  it('pays the waiting after the first 90 seconds at the set rate, and takes the stop out of the trip\'s own time', async () => {
    const t = await trip(30);
    await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at, ended_at) VALUES ($1, now() - interval '20 minutes', now() - interval '10 minutes')`, [t.rideId]); // 10 minutes stopped
    await t.complete().expect(200);
    const f = await fare(t.rideId);
    expect(f.stopover_s).toBe(510); // 600 s less the free 90 s
    expect(f.duration_s).toBeGreaterThanOrEqual(1195); // 30 minutes less the 10 stopped
    expect(f.duration_s).toBeLessThanOrEqual(1206);
    const stopLine = (await lines(t.rideId)).find((l) => l.kind === 'stopover')!;
    expect(stopLine).toMatchObject({ label: 'Stopover waiting', amount_kobo: String(Math.round((RATE * 510) / 60)) });
  });

  it('stops charging from the moment the rider says No, keeps what was counted before it, and charges nothing if it was within the free 90 seconds', async () => {
    const late = await trip(30);
    await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at, rider_said_no_at) VALUES ($1, now() - interval '20 minutes', now() - interval '17 minutes')`, [late.rideId]); // No after 3 minutes
    await late.complete().expect(200);
    const f = await fare(late.rideId);
    expect(f.stopover_s).toBe(90); // 180 s stopped, less the free 90 s; what happened after the No is ordinary trip time
    expect(f.duration_s).toBeGreaterThanOrEqual(1800 - 180 - 6);
    expect(f.duration_s).toBeLessThanOrEqual(1800 - 180 + 6);

    const early = await trip(30);
    await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at, rider_said_no_at) VALUES ($1, now() - interval '20 minutes', now() - interval '20 minutes' + interval '60 seconds')`, [early.rideId]);
    await early.complete().expect(200);
    expect((await fare(early.rideId)).stopover_s).toBe(0);
    expect((await lines(early.rideId)).find((l) => l.kind === 'stopover')).toBeUndefined(); // no line when there is nothing to charge
  });

  it('adds several stops together, ends one still open with the trip, and is not taken away by the fare guard', async () => {
    process.env.FARE_HOLD_MULTIPLIER = '1.5';
    try {
      const t = await trip(40);
      await t.stop(30, 25); // 5 minutes
      await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at) VALUES ($1, now() - interval '15 minutes')`, [t.rideId]); // still open: 15 minutes by the end
      await t.complete({ distanceM: 30_000, durationS: 2400 }).expect(200); // 30 km against a 4 km quote: the guard holds this fare at the quote
      const f = await fare(t.rideId);
      expect(f.stopover_s).toBe((300 - 90) + (900 - 90));
      expect((await lines(t.rideId)).some((l) => l.kind === 'stopover')).toBe(true); // the driver keeps the waiting money
      expect((await h.pool.query(`SELECT 1 FROM trip_reviews WHERE ride_id = $1 AND kind = 'fare_held'`, [t.rideId])).rowCount).toBe(1);
      expect((await h.pool.query(`SELECT count(*)::int AS n FROM ride_stopovers WHERE ride_id = $1 AND ended_at IS NULL`, [t.rideId])).rows[0].n).toBe(0);
    } finally { process.env.FARE_HOLD_MULTIPLIER = '0'; }
  });

  it('lets an admin set the stopover price with the other fees, and a new fee version that leaves it out charges nothing for stopovers', async () => {
    const admin = await h.staff('admin');
    const when = new Date(Date.now() + 3_600_000 * 24).toISOString();
    const body = { category: 'comfort', effectiveFrom: when, baseKobo: 20000, perKmKobo: 12000, perMinuteKobo: 1500, waitingPerMinuteKobo: 1000, freeWaitingSeconds: 120, taxKobo: 3000, roundingStepKobo: 1000, estimateLowBps: 8500, estimateHighBps: 11000 };
    const withPrice = (await h.http().post('/admin/console/pricing').set(h.auth(admin.token)).send({ ...body, stopoverPerMinuteKobo: 4200 }).expect(200)).body.id as string;
    const without = (await h.http().post('/admin/console/pricing').set(h.auth(admin.token)).send({ ...body, effectiveFrom: new Date(Date.now() + 3_600_000 * 25).toISOString() }).expect(200)).body.id as string;
    await h.http().post('/admin/console/pricing').set(h.auth(admin.token)).send({ ...body, effectiveFrom: new Date(Date.now() + 3_600_000 * 26).toISOString(), stopoverPerMinuteKobo: -5 }).expect(400);
    const list = (await h.http().get('/admin/console/pricing').set(h.auth(admin.token)).expect(200)).body as { id: string; stopoverPerMinuteKobo: number }[];
    expect(list.find((v) => v.id === withPrice)!.stopoverPerMinuteKobo).toBe(4200);
    expect(list.find((v) => v.id === without)!.stopoverPerMinuteKobo).toBe(0);
    await h.pool.query(`DELETE FROM pricing_versions WHERE id = ANY($1) AND approved_at IS NULL`, [[withPrice, without]]); // unapproved test proposals
  });

  it('shows the driver every part of a trip in their trip log: the fare line by line, the stopover and waiting time, and the way to the pickup', async () => {
    const t = await trip(30);
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, pickup_leg_m, trip_m) VALUES ($1, 1800, 4000)`, [t.rideId]);
    await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at, ended_at) VALUES ($1, now() - interval '20 minutes', now() - interval '10 minutes')`, [t.rideId]);
    await t.complete().expect(200);
    const item = (await t.d('get', '/driver/trips').expect(200)).body.items.find((i: { id: string }) => i.id === t.rideId);
    expect(item).toMatchObject({ stopoverS: 510, waitingS: 0, pickupDistanceM: 1800, distanceM: 4000, serviceRatePercent: 10 }); // the rate staff set, not worked out from the fare
    const labels = item.fareLines.map((l: { label: string }) => l.label);
    expect(labels).toEqual(expect.arrayContaining(['Booking Fee', 'Distance fee', 'Time fee', 'Stopover fee', 'Toll fee', 'LSG Tax']));
    expect(item.fareLines.reduce((n: number, l: { amountKobo: number }) => n + l.amountKobo, 0)).toBe(item.totalKobo); // the lines add up to what was charged
  });

  it('includes the stopover in the fare the rider sees so far, and does not ask "are you okay?" during one', async () => {
    const t = await trip(20);
    await h.pool.query(`INSERT INTO ride_tracking (ride_id, trip_m) VALUES ($1, 2000)`, [t.rideId]);
    const before = (await t.r('get', `/rides/${t.rideId}`).expect(200)).body.runningFareKobo as number;
    await h.pool.query(`INSERT INTO ride_stopovers (ride_id, started_at) VALUES ($1, now() - interval '10 minutes')`, [t.rideId]);
    const during = (await t.r('get', `/rides/${t.rideId}`).expect(200)).body.runningFareKobo as number;
    // 10 minutes stopped: the time charge for those minutes comes off, 510 s of waiting comes on
    expect(during).toBeGreaterThan(before - 15_000 + 40_000);
    expect(during).toBeLessThan(before + 45_000);

    const now = Date.now();
    await redis().hset(keys.driverState(t.driver.id), { at: String(now), lat: '6.5', lng: '3.4', status: 'on_trip' });
    await h.pool.query(`UPDATE ride_tracking SET trip_anchor = $2 WHERE ride_id = $1`, [t.rideId, JSON.stringify({ lat: 6.5, lng: 3.4, atMs: now - 8 * MIN, stillMs: now - 10_000 })]);
    await h.app.get(TripSafetyService).scan(now);
    expect((await h.pool.query(`SELECT 1 FROM trip_safety_checks WHERE ride_id = $1`, [t.rideId])).rowCount).toBe(0); // a stop is not a worry
    await redis().del(keys.driverState(t.driver.id));
  });
});
