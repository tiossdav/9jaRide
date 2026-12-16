import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Feedback the support team should answer first: unhappy and urgent reports and ratings rise to the top and reach the bell; drivers can flag a rider for the team, privately.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
type Harness = Awaited<ReturnType<typeof bootApp>>;

suite('feedback: sentiment, unhappy ratings and flagging a rider', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
    // The test database is kept between runs and the queue shows 200 tickets at most: close what earlier runs left open.
    await h.pool.query(`UPDATE support_tickets SET status = 'RESOLVED', resolved_at = now() WHERE status <> 'RESOLVED'`);
  }, 60_000);
  afterAll(async () => { await h.close(); });

  /** A finished trip between a new rider and a new driver. */
  async function finished() {
    const rider = await h.login('rider', 'Feedback Rider');
    const driver = await h.login('driver', 'Feedback Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'TRIP_COMPLETED', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    return { rider, driver, rideId };
  }
  const ticket = async (key: string, raisedBy: string) => (await h.pool.query(`SELECT topic, message, sentiment, urgent, source, ride_id FROM support_tickets WHERE raised_by = $1 AND idempotency_key = $2`, [raisedBy, key])).rows[0];
  const report = (token: string, topic: string, message: string) => h.http().post('/support/tickets').set(h.auth(token)).set('Idempotency-Key', h.key()).send({ topic, message }).expect(200);

  it('reads each report, puts the unhappy and urgent ones first, and counts the ones that need an answer', async () => {
    const rider = await h.login('rider', 'Reporting Rider');
    const neutral = (await report(rider.token, 'app', 'The map showed my street wrongly yesterday')).body.id as string;
    const unhappy = (await report(rider.token, 'trip', 'The driver was rude and very late, terrible service')).body.id as string;
    const danger = (await report(rider.token, 'trip', 'He threatened me and I felt unsafe in the car')).body.id as string;
    const safety = (await report(rider.token, 'safety', 'Please call me about my trip')).body.id as string;
    const support = await h.staff('support');
    const q = (await h.http().get('/admin/support').set(h.auth(support.token)).expect(200)).body as { counts: { attention: number }; items: { id: string; sentiment: string; urgent: boolean }[] };
    const mine = q.items.filter((t) => [neutral, unhappy, danger, safety].includes(t.id));
    expect(Object.fromEntries(mine.map((t) => [t.id, [t.sentiment, t.urgent]]))).toEqual({
      [neutral]: ['neutral', false], [unhappy]: ['negative', false], [danger]: ['negative', true], [safety]: ['negative', true], // a safety report is always urgent
    });
    // urgent first, then unhappy, then the rest
    const order = mine.map((t) => t.id);
    expect(order.indexOf(danger)).toBeLessThan(order.indexOf(unhappy));
    expect(order.indexOf(safety)).toBeLessThan(order.indexOf(unhappy));
    expect(order.indexOf(unhappy)).toBeLessThan(order.indexOf(neutral));
    expect(q.counts.attention).toBeGreaterThanOrEqual(3);
  });

  it('sends only unhappy or urgent reports to the bell, and an urgent one is critical', async () => {
    const rider = await h.login('rider', 'Bell Rider');
    const quiet = (await report(rider.token, 'app', 'Please add a dark map option for the evening')).body.id as string;
    const bad = (await report(rider.token, 'trip', 'The driver cheated me and shouted at me')).body.id as string;
    const danger = (await report(rider.token, 'trip', 'The driver harassed me and would not let me out')).body.id as string;
    const support = await h.staff('support');
    const bell = (await h.http().get('/admin/console/notifications').query({ since: new Date(Date.now() - 3_600_000).toISOString() }).set(h.auth(support.token)).expect(200)).body as { items?: { id: string; severity: string }[] } | { id: string; severity: string }[];
    const items = Array.isArray(bell) ? bell : bell.items ?? [];
    const by = Object.fromEntries(items.map((n) => [n.id, n.severity]));
    expect(by[`ticket:${quiet}`]).toBeUndefined();
    expect(by[`ticket:${bad}`]).toBe('warning');
    expect(by[`ticket:${danger}`]).toBe('critical');
  });

  it('turns an unhappy rating into a ticket for the support team, and leaves a happy one alone', async () => {
    const low = await finished();
    await h.http().post(`/rides/${low.rideId}/rating`).set(h.auth(low.rider.token)).send({ stars: 1, tags: ['Unsafe driving'], comment: 'He drove like a madman' }).expect(200);
    expect(await ticket(`rating:${low.rideId}`, low.rider.id)).toMatchObject({ topic: 'trip', sentiment: 'negative', source: 'rating', ride_id: low.rideId, message: expect.stringContaining('Rated 1 star (Unsafe driving): He drove like a madman') });

    const words = await finished();
    await h.http().post(`/rides/${words.rideId}/rating`).set(h.auth(words.rider.token)).send({ stars: 4, tags: [], comment: 'Driver was rude and late though the car was fine' }).expect(200);
    expect((await ticket(`rating:${words.rideId}`, words.rider.id)).sentiment).toBe('negative'); // the words say it, whatever the stars

    const happy = await finished();
    await h.http().post(`/rides/${happy.rideId}/rating`).set(h.auth(happy.rider.token)).send({ stars: 5, tags: ['Polite'], comment: 'Lovely trip, thank you' }).expect(200);
    expect(await ticket(`rating:${happy.rideId}`, happy.rider.id)).toBeUndefined();
    await h.http().post(`/rides/${low.rideId}/rating`).set(h.auth(low.rider.token)).send({ stars: 1, tags: [], comment: 'again' }).expect(200); // a second rating changes nothing
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM support_tickets WHERE idempotency_key = $1`, [`rating:${low.rideId}`])).rows[0].n).toBe(1);
  });

  it('lets a driver flag the rider for the support team: urgent, kept, counted, once per trip, and private', async () => {
    const t = await finished();
    const flag = (token: string, body: object, id = t.rideId) => h.http().post(`/driver/rides/${id}/flag-rider`).set(h.auth(token)).send(body);
    await flag(t.driver.token, { reason: 'nonsense' }).expect(400);
    expect((await flag(t.driver.token, { reason: 'harassment', note: 'Kept asking for my number and would not stop' }).expect(200)).body).toEqual({ flagged: true });
    expect(await ticket(`flag:${t.rideId}`, t.driver.id)).toMatchObject({ topic: 'safety', urgent: true, sentiment: 'negative', source: 'rider_flag', message: expect.stringContaining('flagged by drivers 1 time') });
    expect((await flag(t.driver.token, { reason: 'insult' }).expect(200)).body).toEqual({ flagged: false }); // the same trip twice

    // the same rider on another trip: the count shows in the new ticket
    const again = await finished();
    await h.pool.query(`UPDATE rides SET rider_id = $2 WHERE id = $1`, [again.rideId, t.rider.id]);
    await flag(again.driver.token, { reason: 'confrontation' }, again.rideId).expect(200);
    expect((await ticket(`flag:${again.rideId}`, again.driver.id)).message).toContain('flagged by drivers 2 times');

    // only the driver of the trip can flag, and the rider hears nothing
    await flag((await h.login('driver', 'Someone Else')).token, { reason: 'insult' }).expect(404);
    await h.http().post(`/driver/rides/${t.rideId}/flag-rider`).set(h.auth(t.rider.token)).send({ reason: 'insult' }).expect(403);
    expect((await h.http().get('/support/tickets').set(h.auth(t.rider.token)).expect(200)).body).toEqual([]);
  });
});
