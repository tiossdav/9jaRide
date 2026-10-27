import { randomBytes, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DispatchService } from './dispatch/dispatch.service';
import { RECORDING_POLICY_VERSION } from './recordings/recordings.policy';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The whole journey through the same HTTP calls the apps make: a rider signs up, tops up and books; a driver is approved, accepts, arrives
// (audio starts), drives and finishes; then staff look at all of it in the admin portal. Real Postgres, Valkey, encryption and files. The
// outside services (Termii, Paystack) are stand-ins that record what they were asked to send.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };
const audio = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), randomBytes(600)]);

suite('end to end: rider app, driver app and admin portal', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'e2e-'));
    process.env.RECORDINGS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.RECORDINGS_DIR = dir;
    h = await bootApp({ otpMode: 'test' }); // the fixed code 0000, as on a test phone
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('comfort', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
    await fs.rm(dir, { recursive: true, force: true });
    delete process.env.RECORDINGS_ENCRYPTION_KEY; delete process.env.RECORDINGS_DIR;
  });

  const phone = () => `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  async function signUp(role: 'rider' | 'driver', fullName: string, email?: string) {
    const p = phone();
    await h.http().post('/auth/otp/request').send({ phone: p, purpose: 'signup' }).expect(200);
    const ticket = (await h.http().post('/auth/otp/verify').send({ phone: p, code: '0000' }).expect(422)).body.registrationTicket as string;
    const done = (await h.http().post('/auth/register').send({ registrationTicket: ticket, role, fullName, ...(email ? { email } : {}) }).expect(200)).body;
    const me = (await h.http().get('/me').set(h.auth(done.accessToken)).expect(200)).body;
    return { phone: p, token: done.accessToken as string, id: me.id as string };
  }

  it('a rider and a driver complete a wallet trip and a cash trip, and the admin sees all of it', async () => {
    // ---- 1. the rider signs up (with an email), is welcomed, and cannot sign up twice with the same number
    const rider = await signUp('rider', 'ada obi', 'ada@example.com');
    await h.http().post('/auth/otp/request').send({ phone: rider.phone, purpose: 'signup' }).expect(409);
    const welcome = (await h.http().get('/me/messages').set(h.auth(rider.token)).expect(200)).body;
    expect(welcome.items).toHaveLength(1);
    expect(h.texts.some((t) => t.phone === rider.phone)).toBe(true);
    expect(h.emails.some((m) => m.to === 'ada@example.com')).toBe(true);

    // ---- 2. the driver signs up, applies with insurance, staff approve, the driver agrees to the audio notice and goes online
    const driver = await signUp('driver', 'Tunde Bello');
    await h.verifyEmail(driver.token, 'tunde@example.com');
    const application = {
      arrangement: 'own', vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: uniquePlate() },
      agreement: h.agreement('own'), personal: { ...h.personal(), email: 'tunde@example.com' }, documents: await h.ownerDocs(driver.token),
    };
    expect(application.documents.map((d: { kind: string }) => d.kind)).toContain('insurance');
    const sub = (await h.http().post('/driver/application').set(h.auth(driver.token)).send(application).expect(200)).body;
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${sub.id}/approve`).set(h.auth(support.token)).expect(204);
    const policy = (await h.http().get('/driver/recording/policy').set(h.auth(driver.token)).expect(200)).body;
    expect(policy).toMatchObject({ enabled: true, accepted: false });
    await h.http().post('/driver/recording/consent').set(h.auth(driver.token)).send({ version: RECORDING_POLICY_VERSION }).expect(200);
    const ping = () => h.http().post('/driver/location').set(h.auth(driver.token)).send({ lat: pickup.lat + 0.002, lng: pickup.lng + 0.002, accuracyM: 8 }).expect(204);
    await ping();

    // ---- 3. the rider tops up the wallet through Paystack; only a confirmed payment credits it
    const top = (await h.http().post('/wallet/topups').set(h.auth(rider.token)).send({ amountKobo: 500_000 }).expect(200)).body;
    expect((await h.http().get(`/wallet/topups/${top.reference}`).set(h.auth(rider.token)).expect(200)).body.state).toBe('pending');
    h.provider.txs.set(top.reference, { reference: top.reference, status: 'success', amountKobo: 500_000, requestedAmountKobo: 500_000, currency: 'NGN' });
    expect((await h.http().get(`/wallet/topups/${top.reference}`).set(h.auth(rider.token)).expect(200)).body.state).toBe('success');
    expect((await h.http().get('/wallet').set(h.auth(rider.token)).expect(200)).body.balanceKobo).toBe(500_000);

    // ---- 4. a trip paid from the wallet
    const book = async (method: 'wallet' | 'cash') => {
      const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'comfort', distanceM: 6000, durationS: 900 }).expect(200)).body;
      return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'comfort', paymentMethod: method, pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' }).expect(200)).body.rideId as string;
    };
    const offered = async (rideId: string) => {
      for (let i = 0; i < 40; i++) {
        await h.app.get(DispatchService).advance(rideId);
        if ((await h.pool.query(`SELECT 1 FROM ride_offers WHERE ride_id = $1`, [rideId])).rowCount) return;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('the ride was never offered to a driver');
    };
    const walletRide = await book('wallet');
    await offered(walletRide);
    expect((await h.http().get('/driver/offer').set(h.auth(driver.token)).expect(200)).body.offer).toMatchObject({ rideId: walletRide, paymentMethod: 'wallet' });
    await h.http().post(`/driver/rides/${walletRide}/accept`).set(h.auth(driver.token)).expect(200);
    const assigned = (await h.http().get(`/rides/${walletRide}`).set(h.auth(rider.token)).expect(200)).body;
    expect(assigned).toMatchObject({ status: 'DRIVER_ASSIGNED', driver: { name: 'Tunde Bello' } });
    expect(assigned.audioRecordingNotice).toMatch(/recorded/); // the rider is told before anything is recorded

    // audio is refused before the driver confirms arrival, and accepted after
    const piece = (n: number, started: Date) => h.http().post(`/driver/rides/${walletRide}/recordings`).set(h.auth(driver.token))
      .field('segmentNo', String(n)).field('startedAt', started.toISOString()).field('endedAt', new Date(started.getTime() + 60_000).toISOString()).attach('file', audio(), { filename: 'p.m4a', contentType: 'audio/mp4' });
    expect((await piece(0, new Date()).expect(403)).body.code).toBe('arrival_not_confirmed');
    await h.http().post(`/driver/rides/${walletRide}/arrive`).set(h.auth(driver.token)).expect(204);
    await piece(0, new Date()).expect(200);
    await h.http().post(`/driver/rides/${walletRide}/start`).set(h.auth(driver.token)).expect(204);
    expect((await h.http().get(`/rides/${walletRide}`).set(h.auth(rider.token)).expect(200)).body.status).toBe('IN_TRANSIT');
    await piece(1, new Date()).expect(200);

    const done = (await h.http().post(`/driver/rides/${walletRide}/complete`).set(h.auth(driver.token)).send({ distanceM: 6000, durationS: 900, waitingS: 0 }).expect(200)).body;
    expect(done).toMatchObject({ paymentMethod: 'wallet', paymentStatus: 'PAID' }); // the driver app shows Paid, with no cash to collect
    expect((await h.http().get('/wallet').set(h.auth(rider.token)).expect(200)).body.balanceKobo).toBe(500_000 - done.totalKobo);
    expect((await h.http().get('/wallet').set(h.auth(driver.token)).expect(200)).body.balanceKobo).toBeGreaterThan(0);
    const finished = (await h.http().get(`/rides/${walletRide}`).set(h.auth(rider.token)).expect(200)).body;
    expect(finished).toMatchObject({ status: 'TRIP_COMPLETED', paymentStatus: 'PAID', fareKobo: done.totalKobo });
    expect(finished.audioRecordingNotice).toBeNull(); // the trip is over
    await h.http().post(`/rides/${walletRide}/rating`).set(h.auth(rider.token)).send({ stars: 5, tags: ['Polite'] }).expect(200, { saved: true });
    await h.http().post(`/rides/${walletRide}/rating`).set(h.auth(driver.token)).send({ stars: 5 }).expect(403); // drivers do not rate riders

    // ---- 5. a cash trip: the driver collects the money, and the service charge comes out of their wallet
    await ping();
    const cashRide = await book('cash');
    await offered(cashRide);
    await h.http().post(`/driver/rides/${cashRide}/accept`).set(h.auth(driver.token)).expect(200);
    await h.http().post(`/driver/rides/${cashRide}/arrive`).set(h.auth(driver.token)).expect(204);
    await h.http().post(`/driver/rides/${cashRide}/start`).set(h.auth(driver.token)).expect(204);
    const cash = (await h.http().post(`/driver/rides/${cashRide}/complete`).set(h.auth(driver.token)).send({ distanceM: 6000, durationS: 900, waitingS: 0 }).expect(200)).body;
    expect(cash.paymentMethod).toBe('cash');
    expect((await h.http().get('/wallet').set(h.auth(rider.token)).expect(200)).body.balanceKobo).toBe(500_000 - done.totalKobo); // cash did not touch the wallet

    // ---- 6. the driver's debt view and inbox
    expect((await h.http().get('/driver/debt').set(h.auth(driver.token)).expect(200)).body).toMatchObject({ outstandingKobo: expect.any(Number), history: expect.any(Array) });
    expect((await h.http().get('/me/messages').set(h.auth(driver.token)).expect(200)).body.items.map((m: any) => m.title)).toContain('Welcome to 9jaRide Pro'); // "we received your application" is sent in the background, so which comes first is not fixed
    expect(h.emails.some((m) => m.to === 'tunde@example.com')).toBe(true);

    // ---- 7. the admin portal sees all of it
    const admin = await h.staff('admin');
    const dash = (await h.http().get('/admin/console/dashboard').set(h.auth(admin.token)).expect(200)).body;
    expect(dash.activity.total).toBeGreaterThanOrEqual(2);
    expect(dash.activity.completedToday).toBeGreaterThanOrEqual(2);
    expect(dash.tripsByMonth.find((m: { month: number }) => m.month === new Date().getMonth() + 1)).toMatchObject({ total: expect.any(Number), completed: expect.any(Number), cancelled: expect.any(Number) });
    expect(dash.revenueByMonth.length).toBeGreaterThan(0);
    expect(dash.finance).toHaveProperty('dailyTargetKobo');
    expect(dash.finance).toHaveProperty('awaitingApprovalKobo');

    const trips = (await h.http().get('/admin/console/trips').query({ search: 'Tunde' }).set(h.auth(admin.token)).expect(200)).body;
    expect(trips.items.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining([walletRide, cashRide]));

    const code = (await h.pool.query(`SELECT short_code FROM rides WHERE id = $1`, [walletRide])).rows[0].short_code as string;
    const recs = (await h.http().get('/admin/recordings').query({ search: code }).set(h.auth(admin.token)).expect(200)).body;
    expect(recs.items).toHaveLength(2);
    expect(recs.items[0]).toMatchObject({ tripCode: code, driver: { name: 'Tunde Bello' }, rider: { name: 'ada obi' } });
    await h.http().get(`/admin/recordings/${recs.items[0].id}/audio`).set(h.auth(admin.token)).expect(200);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM staff_audit_log WHERE staff_id = $1 AND params->>'action' = 'play'`, [admin.id])).rows[0].n).toBe(1);
    await h.http().get('/admin/recordings').set(h.auth(support.token)).expect(403); // ordinary staff cannot
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM trip_recordings WHERE ride_id = $1`, [cashRide])).rows[0].n).toBe(0); // the cash trip had no pieces sent

    await h.http().get('/admin/debts').set(h.auth(admin.token)).expect(200);
    await h.http().get('/admin/payouts').set(h.auth(admin.token)).expect(200);
    expect(await h.ledger.totalImbalanceKobo()).toBe(0); // every kobo accounted for
  }, 120_000);
});
