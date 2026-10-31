import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Driver performance: revenue against peers in the same area with similar hours, completion, cancellation, the rolling rating with its count, and safety judged apart.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
// Port Harcourt, far from where the other suites book, so nobody else lands in these drivers' area. Every pickup is inside one 0.1 degree cell, or the "area" would depend on chance.
const AREA = { lat: 4.82, lng: 7.03 };
const dropoff = { lat: 4.9, lng: 7.1 };
type Harness = Awaited<ReturnType<typeof bootApp>>;

suite('driver performance', () => {
  let h: Harness;
  let rider: { id: string; token: string };
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
    rider = await h.login('rider', 'Perf Rider');
  }, 60_000);
  afterAll(async () => { await h.close(); });

  const driver = async (name: string) => {
    const d = await h.login('driver', name);
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [d.id, uniquePlate()]);
    return d;
  };
  /** One ended ride of the driver's: completed (with a fare of `kobo` over `seconds`, and optionally rated) or cancelled by the driver. */
  async function ride(d: { id: string }, kind: 'done' | 'cancelled', o: { kobo?: number; seconds?: number; stars?: number } = {}) {
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    const id = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
      .send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup: { lat: AREA.lat + Math.random() * 0.01, lng: AREA.lng + Math.random() * 0.01 }, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = $2, driver_id = $3 WHERE id = $1`, [id, kind === 'done' ? 'TRIP_COMPLETED' : 'CANCELLED_BY_DRIVER', d.id]);
    if (kind === 'done') {
      await h.pool.query(`INSERT INTO ride_fares (ride_id, pricing_version_id, distance_m, duration_s, waiting_s, subtotal_kobo, rounding_kobo, tax_kobo, total_kobo, outside_quote_range)
                          SELECT id, pricing_version_id, 4000, $2, 0, $3, 0, 0, $3, false FROM rides WHERE id = $1`, [id, o.seconds ?? 1800, o.kobo ?? 60_000]);
      if (o.stars) await h.pool.query(`INSERT INTO ride_ratings (ride_id, rater_id, ratee_id, direction, stars, tags) VALUES ($1, $2, $3, 'rider_to_driver', $4, '{}')`, [id, rider.id, d.id, o.stars]);
    }
    return id;
  }

  it('compares like with like, judges each measure, and keeps safety apart', async () => {
    const peers = [await driver('Perf Peer B'), await driver('Perf Peer C'), await driver('Perf Peer D')];
    for (const p of peers) for (let i = 0; i < 10; i++) await ride(p, 'done'); // 60,000 kobo over 30 minutes each: 120,000 kobo an hour
    const low = await driver('Perf Low A');
    for (let i = 0; i < 10; i++) await ride(low, 'done', { kobo: 20_000, stars: 3 }); // same hours, a third of the money
    for (let i = 0; i < 3; i++) await ride(low, 'cancelled');
    const good = await driver('Perf Good E');
    for (let i = 0; i < 10; i++) await ride(good, 'done', { stars: 5 });
    const unsafe = await driver('Perf Unsafe F');
    const sosRide = await ride(unsafe, 'done');
    await h.pool.query(`INSERT INTO sos_events (idempotency_key, raised_by, raised_by_role, ride_id) VALUES ($1, $2, 'rider', $3)`, [randomUUID(), rider.id, sosRide]);

    const admin = await h.staff('admin');
    const list = (await h.http().get('/admin/performance').query({ period: 'month', search: 'Perf ' }).set(h.auth(admin.token)).expect(200)).body as any[];
    const by = (name: string) => list.find((d) => d.driver.name === name)!;

    const a = by('Perf Low A');
    expect(a.revenue).toMatchObject({ kobo: 200_000, trips: 10, hoursOnTrips: 5, perHourKobo: 40_000 });
    expect(a.revenue.peers).toBeGreaterThanOrEqual(4); // B, C, D and E work similar hours in the same area
    expect(a.revenue.vsPeers).toBeLessThan(0.5);
    expect(a.completion).toMatchObject({ completed: 10, accepted: 13 });
    expect(a.cancellation).toMatchObject({ cancelled: 3 });
    expect(a.rating).toEqual({ average: 3, count: 10 });
    expect(a.measures).toMatchObject({ revenue: 'poor', completion: 'watch', cancellation: 'poor', rating: 'poor', safety: 'good' });
    expect(a.overall).toBe('poor');

    const e = by('Perf Good E');
    expect(e.rating).toEqual({ average: 5, count: 10 });
    expect(e.measures).toMatchObject({ revenue: 'good', completion: 'good', cancellation: 'good', rating: 'good', safety: 'good' });
    expect(e.overall).toBe('good');

    // a driver with one trip is not judged on it, but a critical safety issue is never hidden
    const f = by('Perf Unsafe F');
    expect(f.measures).toMatchObject({ completion: 'unknown', cancellation: 'unknown', rating: 'unknown', safety: 'poor' });
    expect(f.safety.critical).toBe(true);
    expect(f.safety.reasons.join(' ')).toContain('1 SOS alert');
    expect(f.overall).toBe('poor');
    expect(e.safety.critical).toBe(false);

    // one driver, with the trend behind it
    const d = (await h.http().get(`/admin/performance/${low.id}`).query({ period: 'week' }).set(h.auth(admin.token)).expect(200)).body;
    expect(d.series.at(-1)).toMatchObject({ completed: 10, cancelled: 3, revenueKobo: 200_000 });
  });

  it('is for staff only, and says so when a driver has no trips', async () => {
    const support = await h.staff('support');
    const finance = await h.staff('finance');
    await h.http().get('/admin/performance').expect(401);
    await h.http().get('/admin/performance').set(h.auth(rider.token)).expect(403);
    await h.http().get('/admin/performance').set(h.auth(support.token)).expect(200);
    await h.http().get('/admin/performance').set(h.auth(finance.token)).expect(200);
    await h.http().get(`/admin/performance/${randomUUID()}`).set(h.auth(support.token)).expect(404);
    await h.http().get('/admin/performance').query({ period: 'year' }).set(h.auth(support.token)).expect(400);
  });
});
