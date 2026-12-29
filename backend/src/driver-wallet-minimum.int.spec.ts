import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { keys } from './dispatch/dispatch.types';
import { bootApp, uniquePlate } from './testing/harness.testing';

// A driver must hold at least ₦1,000 in their wallet before EVERY trip offer, not only when going online: a cash trip's commission can take the wallet
// below it while they are online, and from then on matching skips them until they top up.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
// Kano, far from the places the other suites book rides, so no other suite's ride or driver meets this one.
const pickup = { lat: 12.0022, lng: 8.592 };

suite('driver wallet minimum before every trip offer', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  const before = process.env.MIN_ONLINE_BALANCE_KOBO;
  const riders: string[] = [];
  const drivers: string[] = [];
  beforeAll(async () => {
    h = await bootApp();
    process.env.MIN_ONLINE_BALANCE_KOBO = '100000'; // after bootApp, which defaults it to 0 for the other suites
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    if (before === undefined) delete process.env.MIN_ONLINE_BALANCE_KOBO; else process.env.MIN_ONLINE_BALANCE_KOBO = before;
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE rider_id = ANY($1::uuid[]) AND status = 'SEARCHING_DRIVER'`, [riders]);
    const redis = h.app.get(DispatchService)['redis'];
    for (const id of drivers) await redis.multi().del(keys.driverState(id)).del(keys.driverOffer(id)).zrem(keys.geo('package'), id).exec();
    await h.close();
  });

  it('skips a driver below ₦1,000 and offers them the trip once they top up', async () => {
    const rider = await h.login('rider', 'Kano Rider');
    riders.push(rider.id);
    const driver = await h.login('driver', 'Kano Driver');
    drivers.push(driver.id);
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    // online with enough, then a debt takes the wallet below the minimum while they are online (a cash trip's commission does this)
    await h.fund(driver.id, 120_000);
    await h.http().post('/driver/online').set(h.auth(driver.token)).expect(204);
    await h.ledger.withTransaction((c) => h.ledger.post(c, { kind: 'test_debt', reference: 'debt', idempotencyKey: `debt-${randomUUID()}`, postings: [{ account: `wallet:${driver.id}`, amountKobo: -50_000 }, { account: 'platform:commission', amountKobo: 50_000 }] }));
    expect(await h.wallet(driver.id)).toBe(70_000);
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);

    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff: { lat: pickup.lat + 0.03, lng: pickup.lng }, pickupAddress: 'Kano', dropoffAddress: 'Somewhere' }).expect(200)).body.rideId as string;
    const offered = async (tries: number) => {
      for (let i = 0; i < tries; i++) {
        await h.app.get(DispatchService).advance(rideId);
        if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1 AND driver_id = $2`, [rideId, driver.id])).rowCount) return true;
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    };
    expect(await offered(8)).toBe(false);

    await h.fund(driver.id, 30_000); // back to exactly ₦1,000
    expect(await offered(32)).toBe(true);
  }, 30_000);
});
