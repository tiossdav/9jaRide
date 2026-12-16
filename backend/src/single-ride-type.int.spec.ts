import { randomUUID } from 'crypto';
import { DispatchService } from './dispatch/dispatch.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The launch set-up: Regular and Comfort switched off and one new type on. Sign-up offers only the new type, and drivers already registered keep their
// records and get the new type's requests.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const SOLO = 'solo_spec';

suite('one ride type on offer', () => {
  jest.setTimeout(120_000);
  let h: Awaited<ReturnType<typeof bootApp>>;
  let admin: { token: string };
  let wereOn: string[] = [];
  const spot = () => ({ lat: 4.8 + Math.random() / 5, lng: 7.0 + Math.random() / 5 }); // away from drivers other specs leave on the map

  const setType = (code: string, active: boolean) => h.http().patch(`/admin/asset-types/${code}`).set(h.auth(admin.token)).send({ active }).expect(204);
  const onlySolo = async () => {
    await setType(SOLO, true);
    for (const code of wereOn) if (code !== 'package') await setType(code, false);
  };
  const asBefore = async () => {
    for (const code of wereOn) await setType(code, true);
    await setType(SOLO, false);
  };

  beforeAll(async () => {
    h = await bootApp();
    admin = await h.staff('admin');
    wereOn = (await h.pool.query(`SELECT code FROM asset_types WHERE active AND code <> $1`, [SOLO])).rows.map((r) => r.code);
    await h.pool.query(`INSERT INTO asset_types (code, label, active, sort_order) VALUES ($1, 'Solo Spec', false, 900) ON CONFLICT (code) DO NOTHING`, [SOLO]);
    for (const code of [SOLO, 'regular']) {
      await h.pool.query(
        `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, created_by, approved_by, approved_at)
         VALUES ($1, now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, $2, $3, now())`,
        [code, randomUUID(), randomUUID()],
      );
    }
  }, 60_000);
  afterAll(async () => {
    await asBefore();
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function apply(category: string) {
    const driver = await h.login('driver');
    const res = await h.http().post('/driver/application').set(h.auth(driver.token)).send({
      arrangement: 'own', vehicle: { category, make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(driver.token),
    });
    return { driver, res };
  }
  const approve = (id: string) => h.http().post(`/admin/driver-applications/${id}/approve`).set(h.auth(admin.token)).send({}).expect(204);
  const offered = async (token: string) => (await h.http().get('/driver/application/arrangements').set(h.auth(token)).expect(200)).body.categories as { code: string; label: string }[];
  const vehicle = async (id: string) => (await h.pool.query(`SELECT category FROM vehicles WHERE driver_id = $1 AND active`, [id])).rows[0].category as string;

  async function book(category: string, pickup: { lat: number; lng: number }) {
    const rider = await h.login('rider');
    await h.fund(rider.id, 50_000_000);
    const dropoff = { lat: pickup.lat + 0.05, lng: pickup.lng + 0.05 };
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category, distanceM: 6000, durationS: 900 }).expect(200)).body;
    return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category, paymentMethod: 'wallet', pickup, dropoff, pickupAddress: 'A', dropoffAddress: 'B' }).expect(200)).body.rideId as string;
  }
  const offeredTo = async (rideId: string) => {
    for (let i = 0; i < 20; i++) {
      await h.app.get(DispatchService).advance(rideId);
      const { rows } = await h.pool.query(`SELECT driver_id FROM ride_offers WHERE ride_id = $1`, [rideId]);
      if (rows.length) return rows[0].driver_id as string;
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  };

  it('offers sign-up only the new type, and keeps drivers already registered working as it', async () => {
    await asBefore();
    const early = await apply('comfort');
    await approve(early.res.body.id);
    const waiting = await apply('comfort'); // sent before the switch, not yet looked at
    expect((await offered(early.driver.token)).map((t) => t.code)).not.toContain('package');

    await onlySolo();

    expect(await offered(early.driver.token)).toEqual([{ code: SOLO, label: 'Solo Spec' }]);
    // the driver registered before: same record, new type's requests
    const at = spot();
    await h.http().post('/driver/location').set(h.auth(early.driver.token)).send({ ...at, accuracyM: 8 }).expect(204);
    expect(await offeredTo(await book(SOLO, at))).toBe(early.driver.id);
    expect(await vehicle(early.driver.id)).toBe('comfort');
    const profile = (await h.http().get('/driver/profile').set(h.auth(early.driver.token)).expect(200)).body;
    expect(profile.vehicle).toMatchObject({ category: 'comfort', categoryLabel: 'Solo Spec' });

    // an application that was waiting is approved as the new type
    await approve(waiting.res.body.id);
    expect(await vehicle(waiting.driver.id)).toBe(SOLO);

    // an app that has not been updated still sends the old type: the driver gets the one on offer
    const old = await apply('regular');
    expect(old.res.status).toBe(200);
    expect((await h.pool.query(`SELECT vehicle_category FROM driver_applications WHERE id = $1`, [old.res.body.id])).rows[0].vehicle_category).toBe(SOLO);
    for (const never of ['package', 'nothing_like_it']) {
      const bad = await apply(never);
      expect(bad.res.status).toBe(400);
      expect(bad.res.body.message).toBe('choose Solo Spec');
    }
  });

  it('still finds a driver for a ride booked before the old type was switched off', async () => {
    await asBefore();
    const early = await apply('comfort');
    await approve(early.res.body.id);
    const at = spot();
    const rideId = await book('regular', at);
    await onlySolo();
    await h.http().post('/driver/location').set(h.auth(early.driver.token)).send({ ...at, accuracyM: 8 }).expect(204);
    expect(await offeredTo(rideId)).toBe(early.driver.id);
  });
});
