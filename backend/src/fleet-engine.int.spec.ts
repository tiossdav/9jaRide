import { generateKeyPairSync, randomUUID } from 'crypto';
import * as jwt from 'jsonwebtoken';
import { bootApp, uniquePlate } from './testing/harness.testing';

// The Fleet Engine tokens the apps ask for: a driver for their own vehicle, a rider for their own trip, and nothing for anyone else's. Real Postgres and Valkey.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const pickup = { lat: 6.5244, lng: 3.3792 };
const dropoff = { lat: 6.45, lng: 3.4 };

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const keyFile = (email: string, id: string, privateKey: string) => JSON.stringify({ type: 'service_account', client_email: email, private_key: privateKey, private_key_id: id });

suite('Fleet Engine tokens (HTTP)', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  const driverKeys = pair();
  const consumerKeys = pair();
  const saved = { d: process.env.FLEET_ENGINE_DRIVER_CREDENTIALS, c: process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS };

  beforeAll(async () => {
    process.env.FLEET_ENGINE_DRIVER_CREDENTIALS = keyFile('driver@p.iam.gserviceaccount.com', 'dk1', driverKeys.privateKey);
    process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS = keyFile('consumer@p.iam.gserviceaccount.com', 'ck1', consumerKeys.privateKey);
    h = await bootApp();
    await h.pool.query(
      `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, tax_kobo, created_by, approved_by, approved_at)
       VALUES ('package', now() - interval '1 day' - (random() * 1000000 || ' microseconds')::interval, 20000, 12000, 1500, 3000, $1, $2, now())`,
      [randomUUID(), randomUUID()],
    );
  }, 60_000);
  afterAll(async () => {
    if (saved.d === undefined) delete process.env.FLEET_ENGINE_DRIVER_CREDENTIALS; else process.env.FLEET_ENGINE_DRIVER_CREDENTIALS = saved.d;
    if (saved.c === undefined) delete process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS; else process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS = saved.c;
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_SYSTEM', cancel_reason = 'test cleanup' WHERE status = 'SEARCHING_DRIVER'`);
    await h.close();
  });

  async function book(rider: { token: string }) {
    const q = (await h.http().post('/rides/quote').set(h.auth(rider.token)).send({ category: 'package', distanceM: 4000, durationS: 700 }).expect(200)).body;
    return (await h.http().post('/rides').set(h.auth(rider.token)).set('Idempotency-Key', h.key()).send({ quoteId: q.quoteId, category: 'package', paymentMethod: 'cash', pickup, dropoff }).expect(200)).body.rideId as string;
  }

  it('gives a driver a token for their own active vehicle, signed by the driver account, and no one else', async () => {
    const driver = await h.login('driver', 'Token Driver');
    await h.http().get('/driver/fleet-engine/token').set(h.auth(driver.token)).expect(404); // no vehicle yet
    const vehicleId: string = (await h.pool.query(`INSERT INTO vehicles (driver_id, category, make, colour, plate) VALUES ($1, 'package', 'Honda', 'Red', $2) RETURNING id`, [driver.id, uniquePlate()])).rows[0].id;
    const res = await h.http().get('/driver/fleet-engine/token').set(h.auth(driver.token)).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({ vehicleId, expiresInSeconds: 3000 });
    const claims = jwt.verify(res.body.token, driverKeys.publicKey, { algorithms: ['RS256'], audience: 'https://fleetengine.googleapis.com/' }) as jwt.JwtPayload;
    expect(claims).toMatchObject({ iss: 'driver@p.iam.gserviceaccount.com', authorization: { vehicleid: vehicleId } });
    expect(() => jwt.verify(res.body.token, consumerKeys.publicKey, { algorithms: ['RS256'] })).toThrow(); // not signed by the consumer account
    await h.pool.query(`UPDATE vehicles SET suspended_at = now() WHERE id = $1`, [vehicleId]);
    await h.http().get('/driver/fleet-engine/token').set(h.auth(driver.token)).expect(404); // a suspended vehicle gets no live-tracking token
    await h.pool.query(`UPDATE vehicles SET suspended_at = NULL WHERE id = $1`, [vehicleId]);
    const rider = await h.login('rider', 'Token Rider');
    await h.http().get('/driver/fleet-engine/token').set(h.auth(rider.token)).expect(403);
    await h.http().get('/driver/fleet-engine/token').expect(401);
  });

  it('gives a rider a token for their own trip only, signed by the consumer account', async () => {
    const rider = await h.login('rider', 'Trip Rider');
    const other = await h.login('rider', 'Other Rider');
    const rideId = await book(rider);
    const res = await h.http().get(`/rides/${rideId}/fleet-engine/token`).set(h.auth(rider.token)).expect(200);
    expect(res.body).toMatchObject({ tripId: rideId });
    expect(jwt.verify(res.body.token, consumerKeys.publicKey, { algorithms: ['RS256'], audience: 'https://fleetengine.googleapis.com/' })).toMatchObject({ iss: 'consumer@p.iam.gserviceaccount.com', authorization: { tripid: rideId } });
    await h.http().get(`/rides/${rideId}/fleet-engine/token`).set(h.auth(other.token)).expect(404); // someone else's trip
    await h.http().get(`/rides/${randomUUID()}/fleet-engine/token`).set(h.auth(rider.token)).expect(404);
    await h.http().get('/rides/not-a-uuid/fleet-engine/token').set(h.auth(rider.token)).expect(400);
    const driver = await h.login('driver', 'Not A Rider');
    await h.http().get(`/rides/${rideId}/fleet-engine/token`).set(h.auth(driver.token)).expect(403);
  });

  it('gives no token for a trip that has ended', async () => {
    const rider = await h.login('rider', 'Ended Rider');
    const rideId = await book(rider);
    await h.pool.query(`UPDATE rides SET status = 'CANCELLED_BY_RIDER' WHERE id = $1`, [rideId]);
    await h.http().get(`/rides/${rideId}/fleet-engine/token`).set(h.auth(rider.token)).expect(404);
  });

  it('says "unavailable" and shows nothing about the keys when a service account is not set up', async () => {
    const rider = await h.login('rider', 'No Key Rider');
    const rideId = await book(rider);
    const was = process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS;
    delete process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS;
    try {
      const res = await h.http().get(`/rides/${rideId}/fleet-engine/token`).set(h.auth(rider.token)).expect(503);
      expect(res.body.code).toBe('fleet_engine_unavailable');
      expect(JSON.stringify(res.body)).not.toMatch(/PRIVATE KEY|client_email|iam\.gserviceaccount/);
    } finally {
      process.env.FLEET_ENGINE_CONSUMER_CREDENTIALS = was;
    }
  });
});
