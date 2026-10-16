import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { SettlementService } from './fare/settlement.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The three vehicle categories settled from IDENTICAL trips: the platform service charge and the Lagos tax come out of the fare first and are the
// same for everyone; only then does a vehicle line apply, as a share of what is left. Real Postgres and Valkey, the same HTTP calls the apps make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
const MEASURED = { distanceM: 6000, durationS: 900, waitingS: 0 };

suite('driver earnings by vehicle category', () => {
  jest.setTimeout(240_000);
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => {
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('regular', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function trip(rider: { id: string; token: string }, driver: { token: string }) {
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: 'wallet', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200)).body.rideId as string;
    for (let i = 0; i < 40; i++) {
      await h.app.get(DispatchService).advance(rideId);
      if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1`, [rideId])).rowCount) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await h.http().post(`/driver/rides/${rideId}/accept`).set(h.auth(driver.token)).expect(200);
    await h.http().post(`/driver/rides/${rideId}/arrive`).set(h.auth(driver.token)).expect(204);
    await h.http().post(`/driver/rides/${rideId}/start`).set(h.auth(driver.token)).expect(204);
    const done = (await h.http().post(`/driver/rides/${rideId}/complete`).set(h.auth(driver.token)).send(MEASURED).expect(200)).body;
    return { rideId, done };
  }

  /** Every ledger entry of one trip, by account, as the books hold it. */
  async function entries(rideId: string) {
    const { rows } = await h.pool.query(
      `SELECT a.code, a.kind, e.amount_kobo FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id JOIN ledger_transactions t ON t.id = e.transaction_id
        WHERE t.idempotency_key = $1 ORDER BY e.id`, [`trip:${rideId}`],
    );
    return rows.map((r) => ({ code: r.code as string, kind: r.kind as string, kobo: Number(r.amount_kobo) }));
  }

  async function paymentPlanDriver(bps: number) {
    const driver = await h.login('driver', 'Category B Driver');
    const admin = await h.staff('admin');
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send({
      arrangement: 'own_payment_plan', deductionBps: bps, payment: { outstandingKobo: 500_000_000 }, vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own_payment_plan'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    }).expect(200)).body;
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(admin.token)).send({ savings: { outstandingKobo: 500_000_000, bps } }).expect(204);
    await h.http().post('/driver/vehicle-terms/accept').set(h.auth(driver.token)).send({}).expect(200);
    return driver;
  }

  async function ownCarDriver() {
    const driver = await h.login('driver', 'Category A Driver');
    const admin = await h.staff('admin');
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send({
      arrangement: 'own', vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    }).expect(200)).body;
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(admin.token)).send({}).expect(204);
    return driver;
  }

  /** A business vehicle with its own repayment terms ("tier"): the business's share of the driver's earnings, set by the business. */
  async function businessDriver(bps: number) {
    const driver = await h.login('driver', 'Category C Driver');
    const vehicleId = (await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate, arrangement) VALUES ($1, 'regular', 'Toyota', 'Blue', $2, 'business_vehicle') RETURNING id`, [driver.id, uniquePlate()])).rows[0].id;
    const ownerId = (await h.pool.query(`INSERT INTO vehicle_owners (kind, name) VALUES ('individual', $1) RETURNING id`, [`Fleet ${randomUUID().slice(0, 6)}`])).rows[0].id as string;
    await h.pool.query(`INSERT INTO vehicle_assignments (driver_id, vehicle_id, owner_id, deduction_bps, target_kobo, deduction_set_by, agreement_accepted_at) VALUES ($1, $2, $3, $4, 100000000, 'owner', now())`, [driver.id, vehicleId, ownerId, bps]);
    return { driver, ownerId };
  }

  it('divides one identical fare the same way for every category: service charge and tax first, then a share of what is left', async () => {
    const rider = await h.login('rider', 'Category Rider');
    await h.fund(rider.id, 50_000_000);
    const a = await ownCarDriver();
    const b = await paymentPlanDriver(2000);
    const c1 = await businessDriver(2000); // one business tier: 20%
    const c2 = await businessDriver(1000); // another tier: 10%

    const ta = await trip(rider, a);
    const tb = await trip(rider, b);
    const tc1 = await trip(rider, c1.driver);
    const tc2 = await trip(rider, c2.driver);
    const all = [ta, tb, tc1, tc2];

    // 1. the same gross trip, service charge and tax for everyone: these are platform-wide rules, never replaced by a vehicle line
    for (const t of all) {
      expect(t.done.totalKobo).toBe(ta.done.totalKobo);
      expect(t.done.taxKobo).toBe(ta.done.taxKobo);
      expect(t.done.serviceChargeKobo).toBe(ta.done.serviceChargeKobo);
      expect(t.done.serviceChargeKobo).toBe(t.done.commissionKobo); // one figure, two names for older apps
      // the driver's share is what is left after both, whatever the category
      expect(t.done.payoutBeforeVehicleKobo).toBe(t.done.totalKobo - t.done.taxKobo - t.done.serviceChargeKobo);
      expect(t.done.driverEarnKobo).toBe(t.done.payoutBeforeVehicleKobo);
      // the final payout is the driver's share less the vehicle line, and nothing else
      expect(t.done.netPayoutKobo).toBe(t.done.payoutBeforeVehicleKobo - (t.done.vehicle?.amountKobo ?? 0));
      expect(t.done.otherDeductions).toEqual([]);
    }
    const share = ta.done.payoutBeforeVehicleKobo as number;
    expect(share).toBeGreaterThan(0);

    // 2. category A: a fully paid car has no vehicle line at all
    expect(ta.done.vehicle).toBeNull();
    expect(ta.done.netPayoutKobo).toBe(share);

    // 3. category B: 20% of the share AFTER service charge and tax, never of the gross fare; kept in the driver's own savings, not platform revenue
    const cutB = Math.floor((share * 2000) / 10_000);
    expect(cutB).toBeGreaterThan(0);
    expect(Math.floor((ta.done.totalKobo * 2000) / 10_000)).not.toBe(cutB); // a calculation from the gross fare would give a different, wrong, number
    expect(tb.done.vehicle).toMatchObject({ kind: 'savings', label: 'Vehicle payment savings', percent: 20, amountKobo: cutB, cumulativeKobo: cutB, outstandingKobo: 500_000_000 - cutB });
    expect(tb.done.netPayoutKobo).toBe(share - cutB);

    // 4. category C: the repayment follows service charge and tax too, with each tier's own terms, and goes to the business
    const cutC1 = Math.floor((share * 2000) / 10_000);
    const cutC2 = Math.floor((share * 1000) / 10_000);
    expect(cutC1).not.toBe(cutC2);
    expect(tc1.done.vehicle).toMatchObject({ kind: 'business', label: 'Business vehicle repayment', percent: 20, amountKobo: cutC1, cumulativeKobo: cutC1, outstandingKobo: 100_000_000 - cutC1 });
    expect(tc2.done.vehicle).toMatchObject({ kind: 'business', percent: 10, amountKobo: cutC2 });
    expect(tc1.done.netPayoutKobo).toBe(share - cutC1);
    expect(tc2.done.netPayoutKobo).toBe(share - cutC2);

    // 5. the books: every deduction is its own entry, each trip adds up to exactly nothing, and the fare equals the payments out
    const fare = ta.done.totalKobo as number;
    const books = [await entries(ta.rideId), await entries(tb.rideId), await entries(tc1.rideId), await entries(tc2.rideId)];
    for (const e of books) {
      expect(e.reduce((n, x) => n + x.kobo, 0)).toBe(0);
      expect(e.find((x) => x.kind === 'wallet' && x.kobo < 0)!.kobo).toBe(-fare); // the rider paid the fare once
      expect(e.find((x) => x.code === 'platform:commission')!.kobo).toBe(ta.done.serviceChargeKobo); // the same service charge, untouched by any vehicle line
      expect(e.find((x) => x.code === 'platform:tax')!.kobo).toBe(ta.done.taxKobo);
    }
    const [bA, bB, bC1, bC2] = books;
    expect(bA.map((x) => x.kind).sort()).toEqual(['commission', 'tax', 'wallet', 'wallet']); // rider, driver, service charge, tax: no vehicle entry
    const vehicleEntry = (e: typeof bA, kind: string) => e.find((x) => x.kind === kind)!;
    expect(vehicleEntry(bB, 'vehicle_savings').kobo).toBe(cutB); // one separate entry, in an account that is not platform revenue
    expect(vehicleEntry(bC1, 'owner').kobo).toBe(cutC1);
    expect(vehicleEntry(bC2, 'owner').kobo).toBe(cutC2);
    expect(bB.find((x) => x.kind === 'wallet' && x.kobo > 0)!.kobo).toBe(share - cutB); // the driver wallet got the rest, once
    expect(bB.filter((x) => x.kind === 'vehicle_savings')).toHaveLength(1); // never counted twice

    // 6. the vehicle contribution is not revenue: the platform's own accounts are identical for every category
    for (const e of [bB, bC1, bC2]) expect(e.filter((x) => x.kind === 'commission' || x.kind === 'tax').map((x) => x.kobo)).toEqual(bA.filter((x) => x.kind === 'commission' || x.kind === 'tax').map((x) => x.kobo));

    // 7. the driver's trip list gives the same figures as the completion screen
    for (const [t, d] of [[ta, a], [tb, b], [tc1, c1.driver], [tc2, c2.driver]] as const) {
      const item = (await h.http().get('/driver/trips').set(h.auth(d.token)).expect(200)).body.items.find((i: { id: string }) => i.id === t.rideId);
      expect(item).toMatchObject({ serviceChargeKobo: t.done.serviceChargeKobo, taxKobo: t.done.taxKobo, payoutBeforeVehicleKobo: share, netPayoutKobo: t.done.netPayoutKobo, vehicle: t.done.vehicle ? { kind: t.done.vehicle.kind, amountKobo: t.done.vehicle.amountKobo } : null });
    }

    // 8. replaying the settlement cannot add or move a single kobo
    const before = JSON.stringify(books);
    for (const t of all) await h.app.get(SettlementService).settleCompletedTrip(t.rideId, MEASURED);
    expect(JSON.stringify([await entries(ta.rideId), await entries(tb.rideId), await entries(tc1.rideId), await entries(tc2.rideId)])).toBe(before);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_payment_contributions WHERE ride_id = ANY($1)`, [all.map((t) => t.rideId)])).rows[0].n).toBe(1);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_deductions WHERE ride_id = ANY($1)`, [all.map((t) => t.rideId)])).rows[0].n).toBe(2);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('keeps earlier trips as they were when the share changes, and applies the new share only to later trips', async () => {
    const rider = await h.login('rider', 'Category Rider');
    await h.fund(rider.id, 50_000_000);
    const b = await paymentPlanDriver(2000);
    const first = await trip(rider, b);
    const planId = (await h.pool.query(`SELECT id FROM vehicle_payment_plans WHERE driver_id = $1`, [b.id])).rows[0].id as string;
    const admin = await h.staff('admin');
    await h.http().post(`/admin/vehicle-savings/${planId}/terms`).set(h.auth(admin.token)).send({ bps: 1000, reason: 'driver asked for a lower share' }).expect(200);
    await h.http().post('/driver/vehicle-terms/accept').set(h.auth(b.token)).send({}).expect(200);
    const second = await trip(rider, b);
    expect(first.done.vehicle).toMatchObject({ percent: 20 });
    expect(second.done.vehicle).toMatchObject({ percent: 10, cumulativeKobo: first.done.vehicle.amountKobo + second.done.vehicle.amountKobo });
    // the first trip still shows what applied when it was settled
    const list = (await h.http().get('/driver/trips').set(h.auth(b.token)).expect(200)).body.items;
    expect(list.find((i: { id: string }) => i.id === first.rideId).vehicle).toMatchObject({ percent: 20, amountKobo: first.done.vehicle.amountKobo });
    expect(list.find((i: { id: string }) => i.id === second.rideId).vehicle).toMatchObject({ percent: 10 });
  });
});
