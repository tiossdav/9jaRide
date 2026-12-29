import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The business rules of December 2026: the ₦1,000 wallet minimum to go online, the editable driver search radius, and tolls and car parks.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };

suite('business rules: wallet minimum, search radius, car parks', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.pool.query(`DELETE FROM toll_points WHERE name LIKE 'test %'`);
    await h.close();
  });

  it('needs at least ₦1,000 in the wallet every time a driver goes online', async () => {
    const before = process.env.MIN_ONLINE_BALANCE_KOBO;
    process.env.MIN_ONLINE_BALANCE_KOBO = '100000';
    try {
      const driver = await h.login('driver', 'Low Wallet');
      const refused = await h.http().post('/driver/online').set(h.auth(driver.token)).expect(409);
      expect(refused.body).toMatchObject({ code: 'wallet_too_low', minimumKobo: 100000 });
      await h.fund(driver.id, 99_999);
      await h.http().post('/driver/online').set(h.auth(driver.token)).expect(409); // one kobo short
      await h.fund(driver.id, 1);
      await h.http().post('/driver/online').set(h.auth(driver.token)).expect(204);
      // checked every time: once the wallet drops below the minimum (a cash trip's commission, say), going online again is refused until a top-up
      await h.ledger.withTransaction((c) => h.ledger.post(c, { kind: 'test_debt', reference: 'debt', idempotencyKey: `debt-${randomUUID()}`, postings: [{ account: `wallet:${driver.id}`, amountKobo: -150_000 }, { account: 'platform:commission', amountKobo: 150_000 }] }, { allowNegative: [`wallet:${driver.id}`] }));
      expect(await h.wallet(driver.id)).toBeLessThan(100_000);
      await h.http().post('/driver/online').set(h.auth(driver.token)).expect(409);
      // the app reads the minimum from the wallet so it can say how much to top up; riders are not told one
      expect((await h.http().get('/wallet').set(h.auth(driver.token)).expect(200)).body.minimumKobo).toBe(100000);
      const rider = await h.login('rider', 'No Minimum');
      expect((await h.http().get('/wallet').set(h.auth(rider.token)).expect(200)).body.minimumKobo).toBeUndefined();
      await h.fund(driver.id, 150_000);
      await h.http().post('/driver/online').set(h.auth(driver.token)).expect(204);
    } finally {
      if (before === undefined) delete process.env.MIN_ONLINE_BALANCE_KOBO; else process.env.MIN_ONLINE_BALANCE_KOBO = before;
    }
  });

  it('keeps the driver search radius as an approved setting: 3 km to begin with (migration 073), changed by one admin and approved by another', async () => {
    const admin = await h.staff('admin');
    const other = await h.staff('admin');
    expect((await h.http().get('/admin/settings/dispatch').set(h.auth(admin.token)).expect(200)).body.current.maxRadiusKm).toBeGreaterThanOrEqual(0.5);
    // far in the future so it never becomes the live setting of this shared test database; one version per start time
    const when = new Date(Date.UTC(2100, 0, 1) + Math.floor(Math.random() * 1e9)).toISOString();
    await h.http().post('/admin/settings/dispatch').set(h.auth(admin.token)).send({ value: { maxRadiusKm: 0.1 }, effectiveFrom: when }).expect(400);
    await h.http().post('/admin/settings/dispatch').set(h.auth(admin.token)).send({ value: { maxRadiusKm: 50 }, effectiveFrom: when }).expect(400);
    const v = (await h.http().post('/admin/settings/dispatch').set(h.auth(admin.token)).send({ value: { maxRadiusKm: 4 }, effectiveFrom: when }).expect(200)).body;
    await h.http().post(`/admin/settings/versions/${v.id}/approve`).set(h.auth(admin.token)).expect(409); // not by the person who proposed it
    await h.http().post(`/admin/settings/versions/${v.id}/approve`).set(h.auth(other.token)).expect(204);
    await h.http().delete(`/admin/settings/versions/${v.id}`).set(h.auth(other.token)).expect(409); // approved versions are never removed
  });

  it('adds a car park fee when the drop-off is inside a recorded car park, and pays it to the driver in full', async () => {
    const rider = await h.login('rider', 'Car Park Rider');
    const driver = await h.login('driver', 'Car Park Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    await h.fund(rider.id, 5_000_000);
    await h.pool.query(`INSERT INTO toll_points (name, kind, location, radius_m, amount_kobo, active) VALUES ('test mall car park', 'car_park', ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, 150, 20000, true)`, [dropoff.lng, dropoff.lat]);
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200)).body.rideId as string;
    for (let i = 0; i < 40; i++) {
      await h.app.get(DispatchService).advance(rideId);
      if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1`, [rideId])).rowCount) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await h.http().post(`/driver/rides/${rideId}/accept`).set(h.auth(driver.token)).expect(200);
    await h.http().post(`/driver/rides/${rideId}/arrive`).set(h.auth(driver.token)).expect(204);
    await h.http().post(`/driver/rides/${rideId}/start`).set(h.auth(driver.token)).expect(204);
    const before = process.env.MIN_ONLINE_BALANCE_KOBO;
    process.env.MIN_ONLINE_BALANCE_KOBO = '100000'; // a cash trip leaves the driver owing the platform: the result tells them to top up
    const done = (await h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send({ distanceM: 6000, durationS: 900, waitingS: 0 }).expect(200)).body;
    if (before === undefined) delete process.env.MIN_ONLINE_BALANCE_KOBO; else process.env.MIN_ONLINE_BALANCE_KOBO = before;
    expect(done).toMatchObject({ walletBelowMinimum: true, minimumWalletKobo: 100000 });
    expect(done.walletKobo).toBeLessThan(0);
    const lines = (await h.pool.query(`SELECT kind, label, amount_kobo FROM ride_fare_lines WHERE ride_id = $1 ORDER BY position`, [rideId])).rows;
    expect(lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Car park fee', 'LSG Tax']));
    expect(lines.some((l) => l.kind === 'rounding')).toBe(false);
    expect(Number(lines.find((l) => l.kind === 'parking')!.amount_kobo)).toBe(20_000);
    const fare = (await h.pool.query(`SELECT total_kobo, tax_kobo, toll_kobo, booking_kobo FROM ride_fares WHERE ride_id = $1`, [rideId])).rows[0];
    expect(Number(fare.toll_kobo)).toBe(20_000);
    // the booking fee is the platform's own, and the service charge is 10% of what is left after it, the tax and the car park fee
    const commission = Number((await h.pool.query(
      `SELECT -sum(e.amount_kobo)::bigint AS n FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id JOIN ledger_accounts a ON a.id = e.account_id
        WHERE t.idempotency_key = $1 AND a.code = 'platform:commission'`, [`trip:${rideId}`])).rows[0].n ?? 0);
    expect(Math.abs(commission)).toBe(Math.round(((Number(fare.total_kobo) - Number(fare.tax_kobo) - Number(fare.booking_kobo) - 20_000) * 1000) / 10_000));
    expect(Number(fare.booking_kobo)).toBeGreaterThan(0);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });
});
