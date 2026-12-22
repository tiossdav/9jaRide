import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// What a driver's wallet and day look like after a wallet trip and a cash trip: the wallet holds only digital money (a cash trip never adds to it, it only
// takes what the driver owes the platform), the day's earnings count BOTH trips, and nothing is counted twice when a completion is sent again.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
type Harness = Awaited<ReturnType<typeof bootApp>>;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };

suite('a wallet trip and a cash trip for one driver', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => { await h.close(); });

  /** One trip for this driver, booked and put in transit; the rider pays by `method`. */
  async function trip(driver: { id: string; token: string }, method: 'wallet' | 'cash') {
    const rider = await h.login('rider', 'Pay Rider');
    if (method === 'wallet') await h.fund(rider.id, 500_000);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
      .send({ quoteId: q.quoteId, category: 'package', paymentMethod: method, pickup, dropoff }).expect(200)).body.rideId as string;
    await h.pool.query(`UPDATE rides SET status = 'IN_TRANSIT', driver_id = $2 WHERE id = $1`, [rideId, driver.id]);
    const complete = () => h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM: 4000, durationS: 700, waitingS: 0 });
    return { rider, rideId, complete };
  }
  const today = async (driver: { token: string }) => (await h.http().get('/driver/trips').set(h.auth(driver.token)).expect(200)).body;

  it('puts only the wallet trip into the wallet, counts both in the day, and counts each once even when the completion is sent again', async () => {
    const driver = await h.login('driver', 'Pay Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2)`, [driver.id, uniquePlate()]);
    await h.fund(driver.id, 200_000); // ₦2,000 to begin with
    expect(await h.wallet(driver.id)).toBe(200_000);

    const paid = await trip(driver, 'wallet');
    const walletTrip = (await paid.complete().expect(200)).body;
    expect(walletTrip).toMatchObject({ paymentMethod: 'wallet', paymentStatus: 'PAID' });
    expect(await h.wallet(driver.id)).toBe(200_000 + walletTrip.driverEarnKobo); // credited what the driver earned from it
    expect(await h.wallet(paid.rider.id)).toBe(500_000 - walletTrip.totalKobo); // the rider paid the fare from the wallet

    const afterWalletTrip = await h.wallet(driver.id);
    const cash = await trip(driver, 'cash');
    const cashTrip = (await cash.complete().expect(200)).body;
    expect(cashTrip).toMatchObject({ paymentMethod: 'cash', paymentStatus: 'PAID' }); // recorded as paid in cash
    const owed = cashTrip.commissionKobo + cashTrip.bookingFeeKobo + cashTrip.taxKobo;
    expect(owed).toBeGreaterThan(0);
    // a cash trip never adds to the wallet: all that moves is what the driver owes the platform, and the rider's wallet is untouched
    expect(await h.wallet(driver.id)).toBe(afterWalletTrip - owed);
    expect(await h.wallet(driver.id)).toBeLessThanOrEqual(afterWalletTrip);
    expect(await h.wallet(cash.rider.id)).toBe(0);
    expect((await h.pool.query(`SELECT payment_method, payment_status FROM rides WHERE id = $1`, [cash.rideId])).rows[0]).toEqual({ payment_method: 'cash', payment_status: 'PAID' });

    // the day: both trips, cash and wallet, each once
    const day = (await today(driver)).today;
    expect(day.trips).toBe(2);
    expect(day.earnedKobo).toBe(walletTrip.driverEarnKobo + cashTrip.driverEarnKobo);

    // the completion sent again (a retry) moves no money and adds no trip
    const before = await h.wallet(driver.id);
    await paid.complete().expect(200);
    await cash.complete().expect(200);
    expect(await h.wallet(driver.id)).toBe(before);
    expect(await h.wallet(paid.rider.id)).toBe(500_000 - walletTrip.totalKobo);
    const again = (await today(driver)).today;
    expect(again.trips).toBe(2);
    expect(again.earnedKobo).toBe(day.earnedKobo);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM ride_fares WHERE ride_id = ANY($1)`, [[paid.rideId, cash.rideId]])).rows[0].n).toBe(2);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });
});
