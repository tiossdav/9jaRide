import { DispatchService } from './dispatch/dispatch.service';
import { bootApp, uniquePlate } from './testing/harness.testing';

// "Heading out" and "Heading home": a driver gets orders near a saved place instead of near the phone, until they switch it off or go offline.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const here = { lat: 6.6018, lng: 3.3515 };   // Ikeja: where the phone is
const there = { lat: 6.4474, lng: 3.5654 };  // Lekki: roughly 25 km away, the place the driver is heading to

suite('heading out and heading home', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(async () => { await h.close(); });

  it('matches orders near the saved place while it is on, and near the phone again when it is off', async () => {
    const driver = await h.login('driver', 'Heading Driver');
    await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'regular', 'Toyota', 'Blue', $2)`, [driver.id, uniquePlate()]);
    const dispatch = h.app.get(DispatchService);
    const near = async (p: { lat: number; lng: number }) => (await dispatch.findCandidates('regular', p.lat, p.lng, 3, new Set())).some((c) => c.driverId === driver.id);
    const ping = () => h.http().post('/driver/location').set(h.auth(driver.token)).send({ ...here, accuracyM: 8 }).expect(204);
    const api = (m: 'get' | 'put' | 'post' | 'delete', path: string) => h.http()[m](path).set(h.auth(driver.token));

    await ping();
    expect(await near(here)).toBe(true);
    expect(await near(there)).toBe(false);

    expect((await api('get', '/driver/heading').expect(200)).body).toEqual({ out: null, home: null, active: null });
    await api('post', '/driver/heading/active').send({ kind: 'out' }).expect(400); // nothing saved yet
    await api('put', '/driver/heading/out').send({ label: 'Lekki Phase 1', lat: 51.5, lng: -0.12 }).expect(400); // outside the area 9jaRide serves
    const saved = (await api('put', '/driver/heading/out').send({ label: 'Lekki Phase 1', ...there }).expect(200)).body;
    expect(saved).toMatchObject({ out: { label: 'Lekki Phase 1' }, home: null, active: null });
    await api('put', '/driver/heading/home').send({ label: 'Ikeja GRA', ...here }).expect(200);
    await api('put', '/driver/heading/sideways').send({ label: 'x', ...here }).expect(400);

    await ping();
    expect(await near(there)).toBe(false); // saved but not switched on: nothing changes

    expect((await api('post', '/driver/heading/active').send({ kind: 'out' }).expect(200)).body.active).toBe('out');
    await ping();
    expect(await near(there)).toBe(true);   // orders near Lekki now reach this driver
    expect(await near(here)).toBe(false);   // and not the ones near the phone

    expect((await api('post', '/driver/heading/active').send({ kind: 'home' }).expect(200)).body.active).toBe('home'); // one at a time
    await ping();
    expect(await near(here)).toBe(true);

    await api('post', '/driver/heading/active').send({ kind: 'out' }).expect(200);
    await api('post', '/driver/offline').expect(204); // going offline ends it
    expect((await api('get', '/driver/heading').expect(200)).body.active).toBeNull();
    expect((await api('get', '/driver/heading').expect(200)).body.out).toMatchObject({ label: 'Lekki Phase 1' }); // the saved place stays

    await api('post', '/driver/heading/active').send({ kind: null }).expect(200);
    await api('delete', '/driver/heading/out').expect(200);
    expect((await api('get', '/driver/heading').expect(200)).body.out).toBeNull();
  });

  it('is for drivers only', async () => {
    const rider = await h.login('rider', 'Heading Rider');
    await h.http().get('/driver/heading').set(h.auth(rider.token)).expect(403);
    await h.http().get('/driver/heading').expect(401);
  });
});
