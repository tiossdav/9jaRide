import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// A driver says the cash for a finished trip was not handed over. Real Postgres and Valkey, the same HTTP calls the apps and the admin portal make.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
const MEASURED = { distanceM: 6000, durationS: 900, waitingS: 0 };

suite('cash not received', () => {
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

  async function approvedDriver() {
    const driver = await h.login('driver', 'Cash Driver');
    const admin = await h.staff('admin');
    const body = { arrangement: 'own', vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(driver.token) };
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send(body).expect(200)).body;
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(admin.token)).send({}).expect(204);
    return driver;
  }

  /** A driver still paying for their own car: part of every trip is set aside in their savings. */
  async function savingsDriver() {
    const driver = await h.login('driver', 'Savings Driver');
    const admin = await h.staff('admin');
    const body = { arrangement: 'own_payment_plan', vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own_payment_plan'), personal: h.personal(), documents: await h.ownerDocs(driver.token), deductionBps: 2000, payment: { outstandingKobo: 200_000_000 } };
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send(body).expect(200)).body;
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(admin.token)).send({ savings: { outstandingKobo: 200_000_000, bps: 2000 } }).expect(204);
    await h.http().post('/driver/vehicle-savings/accept').set(h.auth(driver.token)).expect(200);
    return driver;
  }

  async function cashTrip(rider: { id: string; token: string }, driver: { token: string }) {
    await h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200)).body.rideId as string;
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

  const report = (token: string, rideId: string, key = h.key()) => h.http().post(`/driver/rides/${rideId}/cash-not-received`).set(h.auth(token)).set('Idempotency-Key', key).send({ message: 'The rider did not give me the cash' });

  it('takes the trip\'s money back when the driver says the cash was not received, and keeps it out of their earnings', async () => {
    const rider = await h.login('rider', 'Rider One');
    const driver = await approvedDriver();
    const before = { wallet: await h.wallet(driver.id), commission: await h.platform('platform:commission') };
    const { rideId } = await cashTrip(rider, driver);
    const after = { wallet: await h.wallet(driver.id), commission: await h.platform('platform:commission') };
    expect(after.wallet).toBeLessThan(before.wallet); // the fees were charged when the trip ended
    expect((await h.http().get('/driver/trips').set(h.auth(driver.token)).expect(200)).body.today.trips).toBe(1);

    const key = h.key();
    const first = (await report(driver.token, rideId, key).expect(200)).body;
    expect(first.status).toBe('OPEN');
    expect(first.ticketCode).toBeTruthy();
    expect(await h.wallet(driver.id)).toBe(before.wallet); // the fees are back
    expect(await h.platform('platform:commission')).toBe(before.commission);
    expect((await h.pool.query(`SELECT payment_status FROM rides WHERE id = $1`, [rideId])).rows[0].payment_status).toBe('UNPAID');
    const ticket = (await h.pool.query(`SELECT ride_id, topic, raised_by FROM support_tickets WHERE ride_id = $1`, [rideId])).rows;
    expect(ticket).toHaveLength(1);
    expect(ticket[0].raised_by).toBe(driver.id);

    // saying it again (a double tap, a retry) changes nothing
    await report(driver.token, rideId, key).expect(200);
    await report(driver.token, rideId).expect(200);
    expect(await h.wallet(driver.id)).toBe(before.wallet);

    const trips = (await h.http().get('/driver/trips').set(h.auth(driver.token)).expect(200)).body;
    expect(trips.items.find((t: { id: string }) => t.id === rideId)).toMatchObject({ paymentNotReceived: true, cashIssue: 'OPEN' });
    expect(trips.today.trips).toBe(0); // out of today's totals while it waits
    expect((await h.http().get('/driver/earnings').set(h.auth(driver.token)).expect(200)).body.trips).toBe(0); // and out of the day's earnings
    // staff see it, and the admin bell holds it open
    const support = await h.staff('support');
    const list = (await h.http().get('/admin/cash-issues').set(h.auth(support.token)).expect(200)).body.items;
    expect(list.find((i: { rideId: string }) => i.rideId === rideId)).toMatchObject({ status: 'OPEN' });
    const bell = (await h.http().get('/admin/console/notification-center').set(h.auth(support.token)).expect(200)).body;
    expect(bell.open.some((n: { id: string }) => n.id === `cash:${rideId}`)).toBe(true);
  });

  it('puts the money back, exactly, when the driver later confirms the cash arrived', async () => {
    const rider = await h.login('rider', 'Rider Two');
    const driver = await approvedDriver();
    const { rideId } = await cashTrip(rider, driver);
    const settled = { wallet: await h.wallet(driver.id), commission: await h.platform('platform:commission') };
    await report(driver.token, rideId).expect(200);
    expect(await h.wallet(driver.id)).toBeGreaterThan(settled.wallet);

    const res = (await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(200)).body;
    expect(res.status).toBe('RECEIVED');
    expect(await h.wallet(driver.id)).toBe(settled.wallet);
    expect(await h.platform('platform:commission')).toBe(settled.commission);
    expect((await h.pool.query(`SELECT payment_status FROM rides WHERE id = $1`, [rideId])).rows[0].payment_status).toBe('PAID');
    await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(200); // again: nothing moves
    expect(await h.wallet(driver.id)).toBe(settled.wallet);
    expect((await h.pool.query(`SELECT status FROM support_tickets WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('RESOLVED');
    const trips = (await h.http().get('/driver/trips').set(h.auth(driver.token)).expect(200)).body;
    expect(trips.items.find((t: { id: string }) => t.id === rideId)).toMatchObject({ paymentNotReceived: false, cashIssue: 'RECEIVED' });
  });

  it('bills the rider, and pays the driver, once a different person approves', async () => {
    const rider = await h.login('rider', 'Rider Three');
    const driver = await approvedDriver();
    const start = { wallet: await h.wallet(driver.id), commission: await h.platform('platform:commission') };
    const { rideId, done } = await cashTrip(rider, driver);
    const settled = { wallet: await h.wallet(driver.id), commission: await h.platform('platform:commission') };
    await report(driver.token, rideId).expect(200);

    const support = await h.staff('support');
    const finance = await h.staff('finance');
    await h.http().post(`/admin/cash-issues/${rideId}/bill`).set(h.auth(support.token)).send({ reason: 'Rider confirmed on the phone that they did not pay' }).expect(204);
    // nothing has moved yet
    expect(await h.wallet(rider.id)).toBe(0);
    expect(await h.wallet(driver.id)).toBe(start.wallet);
    // the person who asked cannot approve (finance can see and approve; support asked)
    await h.http().post(`/admin/cash-issues/${rideId}/approve`).set(h.auth(support.token)).expect(403);

    const approved = (await h.http().post(`/admin/cash-issues/${rideId}/approve`).set(h.auth(finance.token)).expect(200)).body;
    expect(approved.riderOwesKobo).toBe(done.totalKobo);
    expect(await h.wallet(rider.id)).toBe(-done.totalKobo); // the rider owes the fare
    // the driver ends with their normal earnings and the platform with its commission, as on any trip
    expect(await h.wallet(driver.id)).toBe(start.wallet + done.driverEarnKobo);
    expect(await h.platform('platform:commission')).toBe(settled.commission);
    expect((await h.pool.query(`SELECT status FROM ride_cash_issues WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('BILLED');
    expect((await h.pool.query(`SELECT status FROM support_tickets WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('RESOLVED');
    await h.http().post(`/admin/cash-issues/${rideId}/approve`).set(h.auth(finance.token)).expect(200); // again: nothing moves twice
    expect(await h.wallet(rider.id)).toBe(-done.totalKobo);

    // settled: the driver can no longer say "received" and be paid twice
    await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(409);
    // and the rider cannot book until the debt is cleared
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const blocked = await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('rider_owes');
    await h.fund(rider.id, done.totalKobo + 1000);
    await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200);
  });

  it('stops the rider booking the moment the trip is reported, lets them pay it in the app, and then settles everything once', async () => {
    const rider = await h.login('rider', 'Rider Online');
    const driver = await approvedDriver();
    const { rideId, done } = await cashTrip(rider, driver);
    const driverBefore = await h.wallet(driver.id);
    await report(driver.token, rideId).expect(200);
    const afterReport = await h.wallet(driver.id);
    const commissionAfterReport = await h.platform('platform:commission');

    // told at once, and blocked at once
    const notices = (await h.pool.query(`SELECT title, body FROM user_messages WHERE user_id = $1 AND kind = 'trip_payment'`, [rider.id])).rows;
    expect(notices).toHaveLength(1);
    expect(notices[0].body).toContain('cannot request another trip');
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 }).expect(200)).body;
    const book = () => h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'regular', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' });
    const blocked = await book();
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ code: 'rider_owes', owedKobo: done.totalKobo });

    // the rider sees what they owe
    const owed = (await h.http().get('/rider/owed').set(h.auth(rider.token)).expect(200)).body;
    expect(owed.totalKobo).toBe(done.totalKobo);
    expect(owed.items[0]).toMatchObject({ rideId, amountKobo: done.totalKobo });
    await h.http().get('/rider/owed').set(h.auth((await h.login('rider', 'Someone Else')).token)).expect(200).expect((r) => expect(r.body.totalKobo).toBe(0));

    // nothing is settled by starting to pay, only by a payment that really went through
    const pay = (await h.http().post(`/rider/owed/${rideId}/pay`).set(h.auth(rider.token)).expect(200)).body;
    expect(pay.amountKobo).toBe(done.totalKobo);
    expect((await h.http().get(`/wallet/topups/${pay.reference}`).set(h.auth(rider.token)).expect(200)).body.state).toBe('pending');
    expect(await h.wallet(driver.id)).toBe(afterReport);
    expect((await book()).status).toBe(409);

    h.provider.txs.set(pay.reference, { reference: pay.reference, status: 'success', amountKobo: done.totalKobo, requestedAmountKobo: done.totalKobo, currency: 'NGN' });
    expect((await h.http().get(`/wallet/topups/${pay.reference}`).set(h.auth(rider.token)).expect(200)).body.state).toBe('success');
    await h.http().get(`/wallet/topups/${pay.reference}`).set(h.auth(rider.token)).expect(200); // asked again: nothing moves twice

    expect(await h.wallet(rider.id)).toBe(0); // paid in, paid out
    expect(await h.wallet(driver.id)).toBeGreaterThan(afterReport); // the driver has their share
    expect(await h.platform('platform:commission')).toBeGreaterThan(commissionAfterReport);
    expect(driverBefore).toBeLessThan(await h.wallet(driver.id) + done.totalKobo);
    const row = (await h.pool.query(`SELECT status, settled_via, settled_method, paid_online_at, pay_reference FROM ride_cash_issues WHERE ride_id = $1`, [rideId])).rows[0];
    expect(row).toMatchObject({ status: 'BILLED', settled_via: 'rider_online', settled_method: 'paystack', pay_reference: pay.reference });
    expect(row.paid_online_at).toBeTruthy();
    expect((await h.pool.query(`SELECT status FROM support_tickets WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('RESOLVED');
    expect((await h.pool.query(`SELECT 1 FROM user_messages WHERE user_id = $1 AND title = 'Your trip has been paid'`, [driver.id])).rowCount).toBe(1);

    // a trip paid for in the app cannot be confirmed as collected, billed, or paid for again
    await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(409);
    await h.http().post(`/rider/owed/${rideId}/pay`).set(h.auth(rider.token)).expect(409);
    const support = await h.staff('support');
    await h.http().post(`/admin/cash-issues/${rideId}/received`).set(h.auth(support.token)).send({ note: 'checking' }).expect(409);
    expect((await h.http().get('/rider/owed').set(h.auth(rider.token)).expect(200)).body.totalKobo).toBe(0);
    await book().expect(200); // free to book again
    const item = (await h.http().get('/admin/cash-issues?status=resolved').set(h.auth(support.token)).expect(200)).body.items.find((x: { rideId: string }) => x.rideId === rideId);
    expect(item).toMatchObject({ settledVia: 'rider_online', settledMethod: 'paystack', paymentMethod: 'cash', paymentStatus: 'PAID' });
  });

  it('lets finance reject a bill, which puts the trip back to waiting; and refuses reports on trips that are not finished cash trips', async () => {
    const rider = await h.login('rider', 'Rider Four');
    const driver = await approvedDriver();
    const { rideId } = await cashTrip(rider, driver);
    await report(driver.token, rideId).expect(200);
    const support = await h.staff('support');
    const finance = await h.staff('finance');
    await h.http().post(`/admin/cash-issues/${rideId}/bill`).set(h.auth(support.token)).send({ reason: 'Rider says they paid in cash' }).expect(204);
    // while a bill is waiting, the driver cannot take the trip back as received
    await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(409);
    await h.http().post(`/admin/cash-issues/${rideId}/reject`).set(h.auth(finance.token)).send({ reason: 'Not enough proof' }).expect(204);
    expect((await h.pool.query(`SELECT status FROM ride_cash_issues WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('OPEN');
    await h.http().post(`/admin/cash-issues/${rideId}/received`).set(h.auth(support.token)).send({ note: 'Rider showed proof' }).expect(204);
    expect((await h.pool.query(`SELECT status FROM ride_cash_issues WHERE ride_id = $1`, [rideId])).rows[0].status).toBe('RECEIVED');

    // someone else's trip, and a trip that is not a finished cash trip
    const other = await approvedDriver();
    await report(other.token, rideId).expect(404);
    await report(driver.token, randomUUID()).expect(404);
  });

  it('also takes back and restores the part set aside for a vehicle payment plan', async () => {
    const rider = await h.login('rider', 'Rider Five');
    const driver = await savingsDriver();
    const savings = () => h.platform(`vehicle_savings:${driver.id}`);
    const { rideId } = await cashTrip(rider, driver);
    const settled = { wallet: await h.wallet(driver.id), saved: await savings() };
    expect(settled.saved).not.toBe(0);
    await report(driver.token, rideId).expect(200);
    expect(await savings()).toBe(0); // nothing is set aside from a trip nobody paid for
    await h.http().post(`/driver/rides/${rideId}/cash-received`).set(h.auth(driver.token)).expect(200);
    expect(await savings()).toBe(settled.saved);
    expect(await h.wallet(driver.id)).toBe(settled.wallet);
  });
});
