import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { SettlementService } from './fare/settlement.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// "My Car, Payment in Progress": a driver still paying for their own car sets aside an agreed share of what they earn, in a ledger account of
// their own that is not their spendable wallet. Real Postgres and Valkey, the same HTTP calls the apps and the admin portal make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
const MEASURED = { distanceM: 6000, durationS: 900, waitingS: 0 };

suite('vehicle payment savings (my car, payment in progress)', () => {
  jest.setTimeout(180_000);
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

  const savingsOf = async (driverId: string) => h.platform(`vehicle_savings:${driverId}`).catch(() => 0);
  const contributions = async (planId: string) => (await h.pool.query(`SELECT count(*)::int AS n, COALESCE(sum(amount_kobo), 0)::bigint AS total FROM vehicle_payment_contributions WHERE plan_id = $1`, [planId])).rows[0];

  /** A driver who applies for the given arrangement, is approved by an admin, and (unless told otherwise) accepts the plan. */
  async function driverOn(arrangement: 'own' | 'own_payment_plan' | 'business_vehicle', opts: { outstandingKobo?: number; askedBps?: number; approvedBps?: number; accept?: boolean } = {}) {
    const driver = await h.login('driver', 'Savings Driver');
    const admin = await h.staff('admin');
    const body: Record<string, unknown> = {
      arrangement, vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement(arrangement), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    };
    if (arrangement === 'own_payment_plan') Object.assign(body, { deductionBps: opts.askedBps ?? 2000, payment: { outstandingKobo: opts.outstandingKobo ?? 200_000_000 } });
    if (arrangement === 'business_vehicle') { body.vehicle = { category: 'regular' }; body.documents = (await h.ownerDocs(driver.token)).filter((d: { kind: string }) => ['selfie', 'drivers_licence', 'lassdri'].includes(d.kind)); }
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send(body).expect(200)).body;
    const approve = arrangement === 'own_payment_plan' ? { savings: { outstandingKobo: opts.outstandingKobo ?? 200_000_000, bps: opts.approvedBps ?? 2000 } } : {};
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(admin.token)).send(approve).expect(204);
    let planId: string | null = null;
    if (arrangement === 'own_payment_plan') {
      planId = (await h.pool.query(`SELECT id FROM vehicle_payment_plans WHERE driver_id = $1`, [driver.id])).rows[0].id as string;
      if (opts.accept !== false) await h.http().post('/driver/vehicle-savings/accept').set(h.auth(driver.token)).expect(200);
    }
    return { driver, admin, planId, applicationId: sub.id as string };
  }

  /** A full trip through the same calls the apps make, paid by wallet or cash. */
  async function trip(rider: { id: string; token: string }, driver: { token: string }, method: 'wallet' | 'cash') {
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: method, pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200)).body.rideId as string;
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

  it('offers "payment in progress" as its own choice and asks what is still owed', async () => {
    const driver = await h.login('driver');
    const items = (await h.http().get('/driver/application/arrangements').set(h.auth(driver.token)).expect(200)).body.items;
    expect(items.map((a: { code: string }) => a.code)).toEqual(['own', 'own_payment_plan', 'business_vehicle']);
    expect(items.find((a: { code: string }) => a.code === 'own_payment_plan')).toMatchObject({ asksForVehicle: true, asksForOwner: false, asksForPaymentDetails: true });

    const body = { arrangement: 'own_payment_plan', vehicle: { category: 'regular', make: 'Kia', colour: 'Red', plate: uniquePlate() }, agreement: h.agreement('own_payment_plan'), personal: h.personal(), documents: await h.ownerDocs(driver.token) };
    await h.http().post('/driver/application').set(h.auth(driver.token)).send({ ...body, deductionBps: 2000 }).expect(400); // no amount owed
    await h.http().post('/driver/application').set(h.auth(driver.token)).send({ ...body, payment: { outstandingKobo: 200_000_000 } }).expect(400); // no share
    await h.http().post('/driver/application').set(h.auth(driver.token)).send({ ...body, payment: { outstandingKobo: 200_000_000 }, deductionBps: 9500 }).expect(400); // more than 90%
    await h.http().post('/driver/application').set(h.auth(driver.token)).send({ ...body, payment: { outstandingKobo: 5 }, deductionBps: 2000 }).expect(400); // less than N1
    await h.http().post('/driver/application').set(h.auth(driver.token)).send({ ...body, payment: { outstandingKobo: 200_000_000 }, deductionBps: 2000 }).expect(200);
  });

  it('shows the application to staff with what the driver says they owe, and only an admin can approve the plan', async () => {
    const driver = await h.login('driver');
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send({
      arrangement: 'own_payment_plan', deductionBps: 1500, payment: { outstandingKobo: 150_000_000 }, vehicle: { category: 'regular', make: 'Kia', colour: 'Red', plate: uniquePlate() }, agreement: h.agreement('own_payment_plan'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    }).expect(200)).body;
    const support = await h.staff('support');
    const admin = await h.staff('admin');
    const seen = (await h.http().get(`/admin/driver-applications/${sub.id}`).set(h.auth(support.token)).expect(200)).body;
    expect(seen).toMatchObject({ arrangement: 'own_payment_plan', payment: { outstandingKobo: 150_000_000, requestedBps: 1500 } });
    const url = `/admin/driver-applications/${sub.id}/approve`;
    await h.http().post(url).set(h.auth(support.token)).send({}).expect(400); // the amount and share must be confirmed
    await h.http().post(url).set(h.auth(support.token)).send({ savings: { outstandingKobo: 150_000_000, bps: 1500 } }).expect(403); // and only an admin may
    await h.http().post(url).set(h.auth(admin.token)).send({ savings: { outstandingKobo: 150_000_000, bps: 9000 } }).expect(204); // a share sent by staff is ignored: the driver's own choice (15%) applies
    const plan = (await h.pool.query(`SELECT status, outstanding_kobo, bps, agreement_accepted_at FROM vehicle_payment_plans WHERE driver_id = $1`, [driver.id])).rows[0];
    expect(plan).toMatchObject({ status: 'awaiting_agreement', bps: 1500, agreement_accepted_at: null });
    expect(Number(plan.outstanding_kobo)).toBe(150_000_000);
    // "payment in progress" is the only arrangement that can carry a plan
    const other = await driverOn('own');
    const own = (await h.pool.query(`SELECT id FROM driver_applications WHERE id = $1`, [other.applicationId])).rows[0];
    expect(own).toBeTruthy();
    expect((await h.pool.query(`SELECT 1 FROM vehicle_payment_plans WHERE driver_id = $1`, [other.driver.id])).rowCount).toBe(0);
  });

  it('takes nothing until an administrator has approved the plan AND the driver has accepted it', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId } = await driverOn('own_payment_plan', { accept: false });
    // the driver sees the plan waiting for them, and the agreement step asks for it
    const view = (await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body;
    expect(view.plan).toMatchObject({ status: 'awaiting_agreement', needsAgreement: true, outstandingKobo: 200_000_000, savedKobo: 0, remainingKobo: 200_000_000, percent: 20 });
    const step = (await h.http().get('/driver/settlement').set(h.auth(driver.token)).expect(200)).body;
    expect(step).toMatchObject({ needsAgreement: true, terms: { kind: 'savings', percent: 20, canChange: true, setBy: 'driver', accepted: false } });
    await h.http().post('/driver/settlement/complete').set(h.auth(driver.token)).expect(409);
    // a trip before acceptance moves no money to savings
    const before = await trip(rider, driver, 'wallet');
    expect(before.done.vehicleDeductionKobo).toBe(0);
    expect(await savingsOf(driver.id)).toBe(0);
    expect((await contributions(planId!)).n).toBe(0);
    // the apps accept every agreement with this one call (a share sent with it is the driver's own choice and is agreed in the same step); accepting twice is harmless
    await h.http().post('/driver/vehicle-terms/accept').set(h.auth(driver.token)).send({ deductionBps: 2000 }).expect(200);
    expect((await h.pool.query(`SELECT bps, status FROM vehicle_payment_plans WHERE id = $1`, [planId])).rows[0]).toEqual({ bps: 2000, status: 'active' });
    const again = (await h.http().post('/driver/vehicle-savings/accept').set(h.auth(driver.token)).expect(200)).body;
    expect(again.plan).toMatchObject({ status: 'active', needsAgreement: false });
    await h.http().post('/driver/settlement/complete').set(h.auth(driver.token)).expect(204);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_payment_events WHERE plan_id = $1 AND kind = 'agreement_accepted'`, [planId])).rows[0].n).toBe(1);
  });

  it('sets the agreed share aside from every trip, keeps it apart from the wallet, and keeps the books balanced', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId } = await driverOn('own_payment_plan', { askedBps: 2000 });
    const wallet0 = await h.wallet(driver.id);

    // a wallet trip: the share is taken from the driver's earnings AFTER commission and tax, and the rest goes to the wallet
    const first = await trip(rider, driver, 'wallet');
    const cut1 = Math.floor((first.done.driverEarnKobo * 2000) / 10_000);
    expect(cut1).toBeGreaterThan(0);
    expect(first.done).toMatchObject({ vehicleDeductionKobo: cut1, driverKeepsKobo: first.done.driverEarnKobo - cut1 });
    expect(first.done.driverEarnKobo).toBe(first.done.totalKobo - first.done.taxKobo - first.done.bookingFeeKobo - first.done.commissionKobo); // the order of the maths: the platform's booking fee and the tax first
    expect(await savingsOf(driver.id)).toBe(cut1);
    expect((await h.wallet(driver.id)) - wallet0).toBe(first.done.driverEarnKobo - cut1);

    // a cash trip: the driver holds the cash, so the share and the service charge come out of their wallet
    const walletMid = await h.wallet(driver.id);
    const second = await trip(rider, driver, 'cash');
    const cut2 = Math.floor((second.done.driverEarnKobo * 2000) / 10_000);
    expect(second.done.vehicleDeductionKobo).toBe(cut2);
    expect((await h.wallet(driver.id)) - walletMid).toBe(-(second.done.commissionKobo + second.done.bookingFeeKobo + second.done.taxKobo + cut2));
    expect(await savingsOf(driver.id)).toBe(cut1 + cut2);

    // the driver's view: figures from the server, every contribution listed, and the wallet shown separately
    const view = (await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body;
    expect(view.plan).toMatchObject({ status: 'active', outstandingKobo: 200_000_000, savedKobo: cut1 + cut2, remainingKobo: 200_000_000 - cut1 - cut2, percent: 20 });
    expect(view.contributions.map((c: { amountKobo: number }) => c.amountKobo)).toEqual([cut2, cut1]); // newest first
    expect(view.contributions[0]).toMatchObject({ percent: 20, savedAfterKobo: cut1 + cut2, remainingAfterKobo: 200_000_000 - cut1 - cut2 });
    expect(view.explanation).toMatch(/cannot spend or withdraw/);
    expect((await h.http().get('/wallet').set(h.auth(driver.token)).expect(200)).body.balanceKobo).toBe(await h.wallet(driver.id)); // wallet excludes the savings
    expect(await h.wallet(driver.id)).not.toBe((await h.wallet(driver.id)) + (await savingsOf(driver.id)));
    // the trip list shows what was set aside, like any other vehicle share
    const trips = (await h.http().get('/driver/trips').set(h.auth(driver.token)).expect(200)).body;
    expect(trips.items.find((t: { id: string }) => t.id === first.rideId)).toMatchObject({ vehicleDeductionKobo: cut1, keptKobo: first.done.driverEarnKobo - cut1 });

    // the record: one row per trip, each tied to the ledger transaction that moved the money; the ledger and the plan agree
    const rows = (await h.pool.query(`SELECT c.*, t.idempotency_key FROM vehicle_payment_contributions c JOIN ledger_transactions t ON t.id = c.ledger_transaction_id WHERE c.plan_id = $1 ORDER BY c.id`, [planId])).rows;
    expect(rows.map((r) => r.idempotency_key)).toEqual([`trip:${first.rideId}`, `trip:${second.rideId}`]);
    expect(rows.map((r) => Number(r.amount_kobo))).toEqual([cut1, cut2]);
    const detail = (await h.http().get(`/admin/console/vehicle-savings/${planId}`).set(h.auth((await h.staff('finance')).token)).expect(200)).body;
    expect(detail.heldInLedgerKobo).toBe(cut1 + cut2);
    expect(detail.plan.savedKobo).toBe(detail.heldInLedgerKobo);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('can never take more than what is owed, stops by itself when it is paid, and tells the driver', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    // owes just enough for one and a half trips at 50%
    const probe = await driverOn('own_payment_plan', { outstandingKobo: 100_000_000, askedBps: 5000 });
    const p1 = await trip(rider, probe.driver, 'wallet');
    const oneTrip = p1.done.vehicleDeductionKobo as number;
    expect(oneTrip).toBeGreaterThan(0);
    await h.http().post(`/admin/vehicle-savings/${probe.planId}/cancel`).set(h.auth(probe.admin.token)).send({ reason: 'probe only' }).expect(200);

    const owed = oneTrip + Math.floor(oneTrip / 2);
    const { driver, planId, admin } = await driverOn('own_payment_plan', { outstandingKobo: owed, askedBps: 5000 });
    const a = await trip(rider, driver, 'wallet');
    expect(a.done.vehicleDeductionKobo).toBe(oneTrip);
    const b = await trip(rider, driver, 'cash');
    expect(b.done.vehicleDeductionKobo).toBe(owed - oneTrip); // only what was left, not the full share
    expect(await savingsOf(driver.id)).toBe(owed);
    let plan = (await h.pool.query(`SELECT status, completed_at FROM vehicle_payment_plans WHERE id = $1`, [planId])).rows[0];
    expect(plan.status).toBe('completed');
    expect(plan.completed_at).not.toBeNull();
    // later trips take nothing and the history stays
    const c = await trip(rider, driver, 'wallet');
    expect(c.done.vehicleDeductionKobo).toBe(0);
    expect(c.done.driverKeepsKobo).toBe(c.done.driverEarnKobo);
    expect(await savingsOf(driver.id)).toBe(owed);
    expect((await contributions(planId!)).n).toBe(2);
    // the driver is told once, in their inbox, and sees the plan as completed with nothing left to pay
    const inbox = (await h.http().get('/me/messages').set(h.auth(driver.token)).expect(200)).body.items;
    expect(inbox.filter((m: { title: string }) => m.title === 'Your vehicle payment plan is complete')).toHaveLength(1);
    const view = (await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body;
    expect(view.plan).toMatchObject({ status: 'completed', savedKobo: owed, remainingKobo: 0, percentPaid: 100 });
    const events = (await h.http().get(`/admin/console/vehicle-savings/${planId}`).set(h.auth(admin.token)).expect(200)).body.events.map((e: { kind: string }) => e.kind);
    expect(events).toEqual(['approved', 'agreement_accepted', 'completed']);
    // a finished plan is final: it cannot be changed or reopened, even by an admin or the database
    await h.http().post(`/admin/vehicle-savings/${planId}/resume`).set(h.auth(admin.token)).send({ reason: 'try to reopen' }).expect(409);
    await expect(h.pool.query(`UPDATE vehicle_payment_plans SET status = 'active' WHERE id = $1`, [planId])).rejects.toThrow();
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('records a trip once however many times it is settled, retried or replayed', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId } = await driverOn('own_payment_plan', { askedBps: 2000 });
    const t = await trip(rider, driver, 'wallet');
    const cut = t.done.vehicleDeductionKobo as number;
    const settle = h.app.get(SettlementService);
    for (let i = 0; i < 3; i++) await settle.settleCompletedTrip(t.rideId, MEASURED); // a retry after a crash, a repeated request, a replay
    await Promise.all([settle.settleCompletedTrip(t.rideId, MEASURED), settle.settleCompletedTrip(t.rideId, MEASURED)]); // and two at once
    expect((await contributions(planId!)).n).toBe(1);
    expect(await savingsOf(driver.id)).toBe(cut);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM ledger_transactions WHERE idempotency_key = $1`, [`trip:${t.rideId}`])).rows[0].n).toBe(1);
    // and the database refuses a second row for the same trip, whatever writes it
    await expect(h.pool.query(
      `INSERT INTO vehicle_payment_contributions (plan_id, driver_id, ride_id, ledger_transaction_id, bps, driver_share_kobo, amount_kobo, saved_after_kobo, remaining_after_kobo)
       SELECT plan_id, driver_id, ride_id, ledger_transaction_id, bps, driver_share_kobo, amount_kobo, saved_after_kobo, remaining_after_kobo FROM vehicle_payment_contributions WHERE plan_id = $1`, [planId],
    )).rejects.toThrow(/duplicate|unique/i);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0);
  });

  it('takes nothing from a driver whose car is fully paid, or from a business vehicle driver', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const own = await driverOn('own');
    const t = await trip(rider, own.driver, 'wallet');
    expect(t.done).toMatchObject({ vehicleDeductionKobo: 0, driverKeepsKobo: t.done.driverEarnKobo });
    expect(await h.wallet(own.driver.id)).toBe(t.done.driverEarnKobo);
    expect(await savingsOf(own.driver.id)).toBe(0);
    expect((await h.pool.query(`SELECT 1 FROM ledger_accounts WHERE code = $1`, [`vehicle_savings:${own.driver.id}`])).rowCount).toBe(0);

    // a business vehicle keeps its own arrangement (its share goes to the business, never to savings)
    const biz = await h.login('driver', 'Business Driver');
    const vehicleId = (await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate, arrangement) VALUES ($1, 'regular', 'Toyota', 'Blue', $2, 'business_vehicle') RETURNING id`, [biz.id, uniquePlate()])).rows[0].id;
    const ownerId = (await h.pool.query(`INSERT INTO vehicle_owners (kind, name) VALUES ('individual', 'Fleet Co') RETURNING id`)).rows[0].id;
    await h.pool.query(`INSERT INTO vehicle_assignments (driver_id, vehicle_id, owner_id, deduction_bps, target_kobo, deduction_set_by, agreement_accepted_at) VALUES ($1, $2, $3, 2000, 100000000, 'owner', now())`, [biz.id, vehicleId, ownerId]);
    const bt = await trip(rider, biz, 'wallet');
    const cut = Math.floor((bt.done.driverEarnKobo * 2000) / 10_000);
    expect(bt.done.vehicleDeductionKobo).toBe(cut);
    expect(await h.platform(`owner:${ownerId}`)).toBe(cut);
    expect(await savingsOf(biz.id)).toBe(0);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM vehicle_payment_contributions WHERE driver_id = $1`, [biz.id])).rows[0].n).toBe(0);
  });

  it('lets the driver choose their own share (0% to 50%) and agree after every change; an admin can only correct the amount owed', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId, admin } = await driverOn('own_payment_plan');
    const finance = await h.staff('finance');
    const support = await h.staff('support');
    const url = `/admin/vehicle-savings/${planId}/terms`;
    await h.http().post(url).set(h.auth(finance.token)).send({ outstandingKobo: 300_000_000, reason: 'driver asked' }).expect(403);
    await h.http().post(url).set(h.auth(support.token)).send({ outstandingKobo: 300_000_000, reason: 'driver asked' }).expect(403);
    await h.http().post(url).set(h.auth(driver.token)).send({ outstandingKobo: 300_000_000, reason: 'i would like less' }).expect(403); // the amount is not the driver's to change
    await h.http().post(url).set(h.auth(admin.token)).send({ bps: 1000, reason: 'staff cannot set the share' }).expect(400); // the share is the driver's
    await h.http().post(url).set(h.auth(admin.token)).send({ reason: 'nothing to change' }).expect(400);
    await h.http().post(url).set(h.auth(admin.token)).send({ outstandingKobo: 300_000_000 }).expect(400); // a reason is required

    const first = await trip(rider, driver, 'wallet');
    expect(first.done.vehicleDeductionKobo).toBe(Math.floor((first.done.driverEarnKobo * 2000) / 10_000)); // 20%
    // the driver changes their own share, but only by agreeing, and only from 0% to 50%
    const share = '/driver/vehicle-savings/share';
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 1000 }).expect(400); // no agreement
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 1000, agree: false }).expect(400);
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 5001, agree: true }).expect(400); // above 50%
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: -1, agree: true }).expect(400);
    await h.http().post(share).set(h.auth(rider.token)).send({ bps: 1000, agree: true }).expect(403);
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 2000, agree: true }).expect(400); // already their share
    const changed = (await h.http().post(share).set(h.auth(driver.token)).send({ bps: 1000, agree: true }).expect(200)).body;
    expect(changed.plan).toMatchObject({ status: 'active', percent: 10 });
    const next = await trip(rider, driver, 'wallet');
    expect(next.done.vehicleDeductionKobo).toBe(Math.floor((next.done.driverEarnKobo * 1000) / 10_000)); // now 10%
    // 0% sets nothing aside, and 50% is allowed
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 0, agree: true }).expect(200);
    expect((await trip(rider, driver, 'wallet')).done.vehicleDeductionKobo).toBe(0);
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 5000, agree: true }).expect(200);
    // past contributions are history: they keep the share that applied then
    const shares = (await h.pool.query(`SELECT bps FROM vehicle_payment_contributions WHERE plan_id = $1 ORDER BY id`, [planId])).rows.map((r) => r.bps);
    expect(shares).toEqual([2000, 1000]);
    // the audit trail says who changed what, with the old and new values
    const events = (await h.http().get(`/admin/console/vehicle-savings/${planId}`).set(h.auth(finance.token)).expect(200)).body.events;
    expect(events.filter((e: { kind: string }) => e.kind === 'share_changed')).toHaveLength(3);
    expect(events.find((e: { kind: string }) => e.kind === 'share_changed')).toMatchObject({ detail: { before: { bps: expect.any(Number) }, after: { bps: expect.any(Number) } } });
    // the apps' existing "change my share" call works for a car being paid for: the new share applies once the driver agrees to it again
    await h.http().post(share).set(h.auth(driver.token)).send({ bps: 2000, agree: true }).expect(200);
    await h.http().put('/driver/vehicle-terms').set(h.auth(driver.token)).send({ deductionBps: 3000 }).expect(204);
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body.plan).toMatchObject({ status: 'awaiting_agreement', percent: 30 });
    await h.http().put('/driver/vehicle-terms').set(h.auth(driver.token)).send({ deductionBps: 6000 }).expect(400); // above 50%
    await h.http().post('/driver/vehicle-terms/accept').set(h.auth(driver.token)).send({}).expect(200);
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body.plan).toMatchObject({ status: 'active', percent: 30 });
    // an admin can still correct what is owed; the driver must accept the new terms
    const saved = await savingsOf(driver.id);
    await h.http().post(url).set(h.auth(admin.token)).send({ outstandingKobo: saved, reason: 'figures were wrong' }).expect(400); // not less than is already set aside
    await h.http().post(url).set(h.auth(admin.token)).send({ outstandingKobo: 300_000_000, reason: 'figures were wrong' }).expect(200);
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body.plan).toMatchObject({ status: 'awaiting_agreement', needsAgreement: true, percent: 30 });
  });

  it('lets an admin suspend, resume, complete or cancel a plan, and takes nothing while it is not running', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId, admin } = await driverOn('own_payment_plan', { askedBps: 2000 });
    const act = (what: string, reason = 'for the test') => h.http().post(`/admin/vehicle-savings/${planId}/${what}`).set(h.auth(admin.token)).send({ reason });
    await act('resume').expect(409); // only a suspended plan can be resumed
    await act('suspend').expect(200);
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body.plan.status).toBe('suspended');
    const none = await trip(rider, driver, 'wallet');
    expect(none.done.vehicleDeductionKobo).toBe(0);
    await act('resume').expect(200);
    const some = await trip(rider, driver, 'wallet');
    expect(some.done.vehicleDeductionKobo).toBeGreaterThan(0);
    await act('complete', 'the balance was paid in cash at the dealer').expect(200); // settled some other way
    expect((await trip(rider, driver, 'wallet')).done.vehicleDeductionKobo).toBe(0);
    const detail = (await h.http().get(`/admin/console/vehicle-savings/${planId}`).set(h.auth(admin.token)).expect(200)).body;
    expect(detail.plan.status).toBe('completed');
    expect(detail.events.map((e: { kind: string }) => e.kind)).toEqual(['approved', 'agreement_accepted', 'suspended', 'resumed', 'completed']);
    expect(detail.contributions).toHaveLength(1); // the history is kept in full
    // a plan that was rejected can be replaced
    const other = await driverOn('own_payment_plan', { accept: false });
    await h.http().post(`/admin/vehicle-savings/${other.planId}/cancel`).set(h.auth(other.admin.token)).send({ reason: 'the amount was wrong' }).expect(200);
    expect((await h.pool.query(`SELECT status FROM vehicle_payment_plans WHERE id = $1`, [other.planId])).rows[0].status).toBe('cancelled');
  });

  it('keeps the savings out of reach: not withdrawable, not editable by the driver, not visible to other people', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId, admin } = await driverOn('own_payment_plan', { askedBps: 5000 });
    await trip(rider, driver, 'wallet');
    const saved = await savingsOf(driver.id);
    const wallet = await h.wallet(driver.id);
    expect(saved).toBeGreaterThan(0);
    // a payout larger than the wallet is refused even though wallet + savings would cover it
    const payout = (amountKobo: number) => h.http().post('/payouts').set(h.auth(driver.token)).set('Idempotency-Key', h.key()).send({ amountKobo, bankCode: '058', accountNumber: '0123456789', accountName: 'Savings Driver' });
    const res = await payout(wallet + saved);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await savingsOf(driver.id)).toBe(saved);
    expect(await h.wallet(driver.id)).toBe(wallet);
    // there is no way for the app to write the plan, the share or the savings
    for (const verb of ['put', 'patch', 'delete'] as const) await h.http()[verb]('/driver/vehicle-savings').set(h.auth(driver.token)).send({ bps: 100, savedKobo: 1 }).expect(404);
    await h.http().post('/driver/vehicle-savings/accept').set(h.auth(driver.token)).send({ bps: 100, outstandingKobo: 1 }).expect(200); // extra fields are ignored
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(driver.token)).expect(200)).body.plan).toMatchObject({ percent: 50, outstandingKobo: 200_000_000 });
    // other people cannot see or use any of it
    const stranger = await h.login('driver', 'Stranger');
    expect((await h.http().get('/driver/vehicle-savings').set(h.auth(stranger.token)).expect(200)).body).toMatchObject({ plan: null, contributions: [] });
    await h.http().get('/driver/vehicle-savings').set(h.auth(rider.token)).expect(403);
    await h.http().get(`/admin/console/vehicle-savings/${planId}`).set(h.auth(driver.token)).expect(403);
    await h.http().get('/admin/console/vehicle-savings').set(h.auth(driver.token)).expect(403);
    await h.http().get('/admin/console/vehicle-savings').set(h.auth((await h.staff('support')).token)).expect(403); // money detail: finance and admins only
    const list = (await h.http().get('/admin/console/vehicle-savings').set(h.auth((await h.staff('finance')).token)).expect(200)).body;
    expect(list.items.find((p: { id: string }) => p.id === planId)).toMatchObject({ status: 'active', savedKobo: saved, percent: 50 });
    expect(list.counts.savedKobo).toBeGreaterThanOrEqual(saved);
    await h.http().get(`/admin/console/vehicle-savings/${randomUUID()}`).set(h.auth(admin.token)).expect(404);
    // the finance overview counts it apart from the wallets
    const fin = (await h.http().get('/admin/console/finance').set(h.auth(admin.token)).expect(200)).body;
    expect(fin.vehicleSavingsKobo).toBeGreaterThanOrEqual(saved);
    expect(fin.platform.some((a: { kind: string }) => a.kind === 'vehicle_savings')).toBe(false);
  });

  it('is protected by the database itself: records cannot be rewritten, deleted or duplicated', async () => {
    const rider = await h.login('rider', 'Savings Rider');
    await h.fund(rider.id, 5_000_000);
    const { driver, planId } = await driverOn('own_payment_plan', { askedBps: 2000 });
    await trip(rider, driver, 'wallet');
    await expect(h.pool.query(`UPDATE vehicle_payment_contributions SET amount_kobo = 1 WHERE plan_id = $1`, [planId])).rejects.toThrow();
    await expect(h.pool.query(`DELETE FROM vehicle_payment_contributions WHERE plan_id = $1`, [planId])).rejects.toThrow();
    await expect(h.pool.query(`UPDATE vehicle_payment_events SET reason = 'edited' WHERE plan_id = $1`, [planId])).rejects.toThrow();
    await expect(h.pool.query(`DELETE FROM vehicle_payment_plans WHERE id = $1`, [planId])).rejects.toThrow();
    await expect(h.pool.query(`UPDATE vehicle_payment_plans SET driver_id = $2 WHERE id = $1`, [planId, rider.id])).rejects.toThrow();
    await expect(h.pool.query(`UPDATE vehicle_payment_plans SET bps = 9001 WHERE id = $1`, [planId])).rejects.toThrow(); // above the table's limit
    await expect(h.pool.query(`UPDATE vehicle_payment_plans SET agreement_accepted_at = NULL WHERE id = $1`, [planId])).rejects.toThrow(); // an active plan cannot lose its acceptance
    // a second live plan for one driver is refused
    const vehicle = (await h.pool.query(`SELECT vehicle_id, approved_by FROM vehicle_payment_plans WHERE id = $1`, [planId])).rows[0];
    await expect(h.pool.query(`INSERT INTO vehicle_payment_plans (driver_id, vehicle_id, outstanding_kobo, bps, approved_by) VALUES ($1, $2, 1000, 1000, $3)`, [driver.id, vehicle.vehicle_id, vehicle.approved_by])).rejects.toThrow(/unique|duplicate/i);
  });
});
