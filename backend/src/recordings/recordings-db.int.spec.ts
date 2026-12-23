import { randomBytes } from 'crypto';
import { RECORDING_POLICY_VERSION } from './recordings.policy';
import { EncryptedDbStorage } from './recordings.storage';
import { bootApp } from '../testing/harness.testing';

// The same recordings, kept in the database (RECORDINGS_STORAGE=db) for a host whose local files are wiped when it restarts.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const audioFile = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), randomBytes(400)]);

suite('trip audio kept in the database', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => {
    process.env.RECORDINGS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.RECORDINGS_STORAGE = 'db';
    process.env.RECORDINGS_DIR = '/nonexistent/recordings-must-not-be-used';
    h = await bootApp();
  }, 60_000);
  afterAll(async () => { await h.close(); delete process.env.RECORDINGS_ENCRYPTION_KEY; delete process.env.RECORDINGS_STORAGE; delete process.env.RECORDINGS_DIR; });

  it('stores only ciphertext, and puts, reads and destroys by key', async () => {
    const storage = new EncryptedDbStorage(h.pool, randomBytes(32));
    const plain = audioFile();
    await storage.put('t/one', plain);
    const stored = (await h.pool.query(`SELECT data FROM recording_blobs WHERE storage_key = 't/one'`)).rows[0].data as Buffer;
    expect(stored.includes(plain.subarray(8, 40))).toBe(false); // not the audio itself
    expect(await storage.get('t/one')).toEqual(plain);
    await expect(new EncryptedDbStorage(h.pool, randomBytes(32)).get('t/one')).rejects.toThrow(); // another key cannot open it
    await storage.destroy('t/one');
    await expect(storage.get('t/one')).rejects.toThrow('missing');
    await storage.destroy('t/one'); // already gone is fine
  });

  it('records, lists and plays a trip with no folder on disk', async () => {
    const rider = await h.login('rider', 'Db Rider');
    const driver = await h.login('driver', 'Db Driver');
    const rideId = await h.completedRide(rider.id, driver.id, 250_000);
    const arrivedAt = new Date(Date.now() - 30 * 60_000);
    await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, created_at) VALUES ($1, 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', $2, $3)`, [rideId, driver.id, arrivedAt]);
    await h.http().post('/driver/recording/consent').set(h.auth(driver.token)).send({ version: RECORDING_POLICY_VERSION }).expect(200);
    const original = audioFile();
    const startedAt = new Date(Date.now() - 20 * 60_000);
    const sent = await h.http().post(`/driver/rides/${rideId}/recordings`).set(h.auth(driver.token))
      .field('segmentNo', '0').field('startedAt', startedAt.toISOString()).field('endedAt', new Date(startedAt.getTime() + 600_000).toISOString())
      .attach('file', original, { filename: 'part.m4a', contentType: 'audio/mp4' }).expect(200);
    expect(sent.body.duplicate).toBe(false);
    const admin = await h.staff('admin');
    const row = (await h.pool.query(`SELECT id, storage_key FROM trip_recordings WHERE ride_id = $1`, [rideId])).rows[0];
    expect((await h.pool.query(`SELECT 1 FROM recording_blobs WHERE storage_key = $1`, [row.storage_key])).rowCount).toBe(1);
    const heard = await h.http().get(`/admin/recordings/${row.id}/audio`).set(h.auth(admin.token)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(Buffer.compare(heard.body as Buffer, original)).toBe(0);
  });
});
