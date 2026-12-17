import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { forgetTypes } from './catalog/passenger-types';
import { REDIS } from './common/infra.module';
import { bootApp, uniquePlate } from './testing/harness.testing';

// Categories paused: nobody picks a type. The rider books and the driver signs up without one, and the one built-in ride is used underneath.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('categories paused', () => {
  jest.setTimeout(120_000);
  let h: Awaited<ReturnType<typeof bootApp>>;
  let admin: { token: string };
  let wereOn: string[] = [];
  const spot = () => ({ lat: 4.8 + Math.random() / 5, lng: 7.0 + Math.random() / 5 });
  const forget = async () => forgetTypes(h.app.get(REDIS));

  const setType = (code: string, active: boolean) => h.http().patch(`/admin/asset-types/${code}`).set(h.auth(admin.token)).send({ active });
  const pause = (paused: boolean, switchOn?: string[]) => h.http().post('/admin/asset-types/pause').set(h.auth(admin.token)).send({ paused, switchOn });
  const state = async () => (await h.http().get('/admin/asset-types/pause').set(h.auth(admin.token)).expect(200)).body as { paused: boolean; rideFeesReady: boolean };
  const generalFees = () => h.pool.query(
    `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, created_by, approved_by, approved_at)
     VALUES ('general', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, $1, $2, now())`,
    [randomUUID(), randomUUID()],
  );

  beforeAll(async () => {
    h = await bootApp();
    admin = await h.staff('admin');
    wereOn = (await h.pool.query(`SELECT code FROM asset_types WHERE active AND NOT system`)).rows.map((r) => r.code);
    for (const code of ['regular', 'comfort']) {
      await h.pool.query(
        `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, created_by, approved_by, approved_at)
         VALUES ($1, now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, $2, $3, now())`,
        [code, randomUUID(), randomUUID()],
      );
    }
  }, 60_000);
  afterAll(async () => {
    await h.pool.query(`UPDATE category_pause SET paused = false`);
    await h.pool.query(`UPDATE asset_types SET active = (code = ANY($1)) WHERE NOT system`, [wereOn]);
    await h.pool.query(`UPDATE asset_types SET active = false WHERE system`);
    await forget();
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function apply(vehicle: Record<string, unknown>) {
    const driver = await h.login('driver');
    const res = await h.http().post('/driver/application').set(h.auth(driver.token)).send({
      arrangement: 'own', vehicle: { make: 'Toyota', colour: 'Blue', plate: uniquePlate(), ...vehicle }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    });
    return { driver, res };
  }
  const approve = (id: string) => h.http().post(`/admin/driver-applications/${id}/approve`).set(h.auth(admin.token)).send({}).expect(204);
  const vehicle = async (id: string) => (await h.pool.query(`SELECT category FROM vehicles WHERE driver_id = $1 AND active`, [id])).rows[0].category as string;
  const offeredTo = async (rideId: string) => {
    for (let i = 0; i < 20; i++) {
      await h.app.get(DispatchService).advance(rideId);
      const { rows } = await h.pool.query(`SELECT driver_id FROM ride_offers WHERE ride_id = $1`, [rideId]);
      if (rows.length) return rows[0].driver_id as string;
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  };
  async function bookWithoutCategory(pickup: { lat: number; lng: number }, extra: Record<string, unknown> = {}) {
    const rider = await h.login('rider');
    await h.fund(rider.id, 50_000_000);
    const dropoff = { lat: pickup.lat + 0.05, lng: pickup.lng + 0.05 };
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ distanceM: 6000, durationS: 900, ...extra }).expect(200)).body;
    const rideId = (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key())
      .send({ quoteId: q.quoteId, paymentMethod: 'wallet', pickup, dropoff, pickupAddress: 'A', dropoffAddress: 'B', ...extra }).expect(200)).body.rideId as string;
    return { rideId, rider };
  }

  it('will not pause while a category is on or Ride has no fees, and only an admin can', async () => {
    await h.pool.query(`UPDATE asset_types SET active = true WHERE code = 'regular'`); await forget();
    const early = await pause(true);
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('categories_still_on');

    await h.pool.query(`UPDATE asset_types SET active = false WHERE NOT system`); await forget();
    if (!(await state()).rideFeesReady) { // true on a fresh database; a database an earlier run used already has them
      const nofees = await pause(true);
      expect(nofees.status).toBe(409);
      expect(nofees.body.code).toBe('ride_fees_missing');
    }

    const support = await h.staff('support');
    await h.http().post('/admin/asset-types/pause').set(h.auth(support.token)).send({ paused: true }).expect(403);
    expect((await state()).paused).toBe(false);
  });

  it('works with no category at all: booking, sign-up, approval and older apps', async () => {
    await h.pool.query(`UPDATE asset_types SET active = true WHERE code = 'comfort'`); await forget();
    const early = await apply({ category: 'comfort' }); // registered before the pause
    await approve(early.res.body.id);
    await h.pool.query(`UPDATE asset_types SET active = false WHERE NOT system`); await forget();

    await generalFees();
    await pause(true).expect(204);
    expect(await state()).toMatchObject({ paused: true, rideFeesReady: true });

    // the one thing on offer is "Ride"
    expect((await h.http().get('/admin/asset-types').set(h.auth(admin.token)).expect(200)).body.map((t: { code: string }) => t.code)).not.toContain('general');
    const driverToken = early.driver.token;
    const types = (await h.http().get('/driver/application/arrangements').set(h.auth(driverToken)).expect(200)).body.categories;
    expect(types).toEqual([{ code: 'general', label: 'Ride' }]);

    // the driver registered as Comfort earlier still works, and gets a ride booked with no category
    const at = spot();
    await h.http().post('/driver/location').set(h.auth(driverToken)).send({ ...at, accuracyM: 8 }).expect(204);
    const { rideId } = await bookWithoutCategory(at);
    expect((await h.pool.query(`SELECT category FROM rides WHERE id = $1`, [rideId])).rows[0].category).toBe('general');
    expect(await offeredTo(rideId)).toBe(early.driver.id);

    // a new driver sends no category; an older app still sends "regular"
    const fresh = await apply({});
    expect(fresh.res.status).toBe(200);
    const oldApp = await apply({ category: 'regular' });
    expect(oldApp.res.status).toBe(200);
    for (const a of [fresh, oldApp]) {
      expect((await h.pool.query(`SELECT vehicle_category FROM driver_applications WHERE id = $1`, [a.res.body.id])).rows[0].vehicle_category).toBe('general');
      await approve(a.res.body.id);
      expect(await vehicle(a.driver.id)).toBe('general');
    }

    // an older rider app that still sends "regular" books the same ride
    const rider = await h.login('rider');
    const q = await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'regular', distanceM: 6000, durationS: 900 });
    expect(q.status).toBe(200);
  });

  it('keeps the categories out of the way while paused', async () => {
    expect((await setType('regular', true)).status).toBe(409);
    expect((await setType('general', false)).status).toBe(409);
    expect((await h.http().get('/rides/categories').set(h.auth((await h.login('rider')).token)).expect(200)).body).toEqual([{ code: 'general', label: 'Ride' }]);
  });

  it('resumes only by switching categories back on', async () => {
    expect((await pause(false)).status).toBe(400);
    expect((await pause(false, ['no_such_type'])).status).toBe(409); // nothing like it, so no fees in force
    await pause(false, ['regular']).expect(204);
    expect(await state()).toMatchObject({ paused: false });
    const on = (await h.http().get('/admin/asset-types/names').set(h.auth(admin.token)).expect(200)).body as { code: string; active: boolean }[];
    expect(on.filter((t) => t.active).map((t) => t.code)).toEqual(['regular']);

    // one category on: booking without a category still works; with two on it has to be chosen
    expect((await h.http().post('/rides/quote').set(h.auth((await h.login('rider')).token)).send({ distanceM: 6000, durationS: 900 })).status).toBe(200);
    await setType('comfort', true).expect(204);
    const rider = await h.login('rider');
    expect((await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ distanceM: 6000, durationS: 900 })).status).toBe(400);
  });
});
