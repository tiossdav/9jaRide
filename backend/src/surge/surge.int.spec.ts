import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from '../testing/harness.testing';
import { computeFare } from '../fare/fare.calc';

// Pricing zones (shapes on the map): who may set one, that a second person must approve it, when one applies, that the price shown is the price charged, and that nobody dodges one by asking from somewhere else.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
type Harness = Awaited<ReturnType<typeof bootApp>>;
// far from everything else the tests book, so a zone here touches no other spec
const busy = { lat: 9.05, lng: 7.49 };
const quiet = { lat: 9.2, lng: 7.6 };
// a square about 2 km across round the point (0.01 degrees is about 1.1 km)
const around = (c: { lat: number; lng: number }, d = 0.01): [number, number][] => [[c.lat - d, c.lng - d], [c.lat - d, c.lng + d], [c.lat + d, c.lng + d], [c.lat + d, c.lng - d]];
const always = { days: [1, 2, 3, 4, 5, 6, 7], startMinute: 0, endMinute: 1440 };

it('raises the booking, distance and time fees themselves, with no line that names surge', () => {
  const rates = { baseKobo: 10_000, perKmKobo: 10_000, perMinuteKobo: 1_000, waitingPerMinuteKobo: 2_000, freeWaitingSeconds: 0, taxKobo: 5_000, roundingStepKobo: 100, estimateLowBps: 9000, estimateHighBps: 11000 };
  const trip = { distanceM: 10_000, durationS: 600, waitingS: 300 };
  const plain = computeFare(rates, trip);
  const surged = computeFare({ ...rates, surgeBps: 13_000 }, trip);
  expect(surged.totalKobo - plain.totalKobo).toBe((10_000 + 100_000 + 10_000) * 0.3); // waiting and tax are not raised
  expect(surged.lines.map((l) => l.kind)).toEqual(plain.lines.map((l) => l.kind));
});

suite('pricing zones', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(`DELETE FROM pricing_zones`);
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    await h.pool.query(`DELETE FROM pricing_zones`);
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });
  afterEach(async () => { await h.pool.query(`DELETE FROM pricing_zones`); });

  const area = (over: object = {}) => ({ name: 'Busy market', ...busy, boundary: around(busy), appliesTo: 'dropoff', multiplier: 1.3, ...always, ...over });
  const make = async (over: object = {}) => {
    const admin = await h.staff('admin');
    const second = await h.staff('admin');
    const zone = (await h.http().post('/admin/pricing-zones').set(h.auth(admin.token)).send(area(over)).expect(201)).body as { id: string };
    await h.http().post(`/admin/pricing-zones/${zone.id}/propose`).set(h.auth(admin.token)).expect(200);
    await h.http().post(`/admin/pricing-zones/${zone.id}/approve`).set(h.auth(second.token)).expect(200);
    return zone;
  };
  /** What the server noted on a quote, for staff: the rider is not told. */
  const surgeOf = async (quoteId: string) => (await h.pool.query(`SELECT surge_bps, surge_name FROM fare_quotes WHERE id = $1`, [quoteId])).rows[0];
  const quote = async (token: string, places: object) =>
    (await h.http().post('/rides/quote').set(h.auth(token)).send({ category: 'package', distanceM: 4000, durationS: 600, ...places }).expect(200)).body;
  const book = (token: string, quoteId: string, pickup: object, dropoff: object) =>
    h.http().post('/rides').set(h.auth(token)).set('Idempotency-Key', h.key()).send({ quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff });

  it('lets only an admin set one, within the ceiling, and refuses a bad shape', async () => {
    const support = await h.staff('support');
    const admin = await h.staff('admin');
    await h.http().post('/admin/pricing-zones').set(h.auth(support.token)).send(area()).expect(403);
    await h.http().post('/admin/pricing-zones').set(h.auth(admin.token)).send(area({ multiplier: 2 })).expect(400);
    const bow = [[9.04, 7.48], [9.06, 7.50], [9.06, 7.48], [9.04, 7.50]]; // the lines cross
    await h.http().post('/admin/pricing-zones').set(h.auth(admin.token)).send(area({ boundary: bow })).expect(400).expect((r) => expect(r.body.code).toBe('bad_shape'));
    await h.http().post('/admin/pricing-zones').set(h.auth(admin.token)).send(area({ boundary: around({ lat: 40, lng: -3 }) })).expect(400);
    await h.http().post('/admin/pricing-zones').set(h.auth(admin.token)).send(area({ boundary: around({ lat: 9.5, lng: 7.9 }) })).expect(400); // the point is outside the shape
    await make();
    const list = (await h.http().get('/admin/pricing-zones').set(h.auth(support.token)).expect(200)).body;
    expect(list.maxMultiplier).toBe(1.5);
    expect(list.zones).toEqual([expect.objectContaining({ name: 'Busy market', multiplier: 1.3, appliesTo: 'dropoff', state: 'live' })]);
  });

  it('goes live only when a different admin approves it, and any change puts it back to a draft', async () => {
    const one = await h.staff('admin');
    const two = await h.staff('admin');
    const zone = (await h.http().post('/admin/pricing-zones').set(h.auth(one.token)).send(area()).expect(201)).body;
    expect(zone.state).toBe('draft');
    await h.http().post(`/admin/pricing-zones/${zone.id}/approve`).set(h.auth(two.token)).expect(409); // not asked for yet
    await h.http().post(`/admin/pricing-zones/${zone.id}/propose`).set(h.auth(one.token)).expect(200);
    await h.http().post(`/admin/pricing-zones/${zone.id}/approve`).set(h.auth(one.token)).expect(403).expect((r) => expect(r.body.code).toBe('same_person'));
    const rider = await h.login('rider', 'Surge Rider');
    const before = await quote(rider.token, { pickup: quiet, dropoff: busy });
    expect((await surgeOf(before.quoteId)).surge_bps).toBe(10_000); // waiting for approval changes no price
    await h.http().post(`/admin/pricing-zones/${zone.id}/approve`).set(h.auth(two.token)).expect(200);
    expect((await surgeOf((await quote(rider.token, { pickup: quiet, dropoff: busy })).quoteId)).surge_bps).toBe(13_000);
    await h.http().delete(`/admin/pricing-zones/${zone.id}`).set(h.auth(one.token)).expect(409); // a live zone must be switched off first
    await h.http().put(`/admin/pricing-zones/${zone.id}`).set(h.auth(one.token)).send(area({ multiplier: 1.4 })).expect(200).expect((r) => expect(r.body.state).toBe('draft'));
    expect((await surgeOf((await quote(rider.token, { pickup: quiet, dropoff: busy })).quoteId)).surge_bps).toBe(10_000);
    await h.http().post(`/admin/pricing-zones/${zone.id}/propose`).set(h.auth(one.token)).expect(200);
    await h.http().post(`/admin/pricing-zones/${zone.id}/approve`).set(h.auth(two.token)).expect(200);
    await h.http().post(`/admin/pricing-zones/${zone.id}/off`).set(h.auth(one.token)).expect(200); // one person can stop it
    expect((await surgeOf((await quote(rider.token, { pickup: quiet, dropoff: busy })).quoteId)).surge_bps).toBe(10_000);
    await h.http().delete(`/admin/pricing-zones/${zone.id}`).set(h.auth(one.token)).expect(204);
  });

  it('prices a trip into the area higher, uses only the highest of overlapping areas, and leaves other trips alone', async () => {
    const rider = await h.login('rider', 'Surge Rider');
    const plain = await quote(rider.token, { pickup: quiet, dropoff: busy });
    await make();
    await make({ name: 'Wider area', boundary: around(busy, 0.05), multiplier: 1.2 });
    const into = await quote(rider.token, { pickup: quiet, dropoff: busy });
    expect(await surgeOf(into.quoteId)).toEqual({ surge_bps: 13_000, surge_name: 'Busy market' });
    expect(into.expectedKobo).toBeGreaterThan(plain.expectedKobo);
    expect(Object.keys(into).sort()).toEqual(['expectedKobo', 'expiresAt', 'highKobo', 'lowKobo', 'quoteId']); // nothing tells the rider it is surged
    expect((await quote(rider.token, { pickup: busy, dropoff: quiet })).expectedKobo).toBe(plain.expectedKobo); // only going there
    expect((await quote(rider.token, {})).expectedKobo).toBe(plain.expectedKobo); // an older app: no places, no surge in the quote
  });

  it('applies only on its days and hours', async () => {
    const rider = await h.login('rider', 'Surge Rider');
    const lagos = new Date(Date.now() + 3_600_000);
    const today = ((lagos.getUTCDay() + 6) % 7) + 1;
    const minute = lagos.getUTCHours() * 60 + lagos.getUTCMinutes();
    await make({ days: [(today % 7) + 1] });
    await make({ startMinute: (minute + 60) % 1440, endMinute: (minute + 120) % 1440 || 1440 });
    expect((await surgeOf((await quote(rider.token, { pickup: quiet, dropoff: busy })).quoteId)).surge_bps).toBe(10_000);
  });

  it('charges the price the rider was shown, even if the area is removed afterwards', async () => {
    const zone = await make();
    const rider = await h.login('rider', 'Surge Rider');
    const driver = await h.login('driver', 'Surge Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    // the area has to be inside where drivers work for a booking to start there, so the trip starts in Lagos and ends in the busy area
    const start = { lat: 6.5244, lng: 3.3792 };
    const q2 = await quote(rider.token, { pickup: start, dropoff: busy });
    const rideId = (await book(rider.token, q2.quoteId, start, busy).expect(200)).body.rideId as string;
    await h.pool.query(`DELETE FROM pricing_zones WHERE id = $1`, [zone.id]);
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    await h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM: 4000, durationS: 600, waitingS: 0 }).expect(200);
    const lines = (await h.pool.query(`SELECT kind, amount_kobo FROM ride_fare_lines WHERE ride_id = $1`, [rideId])).rows;
    const of = (kind: string) => Number(lines.find((l) => l.kind === kind)!.amount_kobo);
    expect(of('service')).toBe(20000 * 1.3);
    expect(Math.abs(of('distance') - 48000 * 1.3)).toBeLessThanOrEqual(500); // the rounding to ₦10 is folded into the distance or time fee
  });

  it('refuses a booking priced without the area it really goes to', async () => {
    await make();
    const rider = await h.login('rider', 'Surge Rider');
    const start = { lat: 6.5244, lng: 3.3792 };
    const elsewhere = await quote(rider.token, { pickup: start, dropoff: quiet });
    await book(rider.token, elsewhere.quoteId, start, busy).expect(422).expect((r) => expect(r.body.code).toBe('quote_invalid'));
  });
});
