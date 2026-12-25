import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { RECORDING_POLICY_VERSION } from './recordings.policy';
import { RecordingsService } from './recordings.service';
import { bootApp } from '../testing/harness.testing';

// Real Postgres, real encryption, real files in a temporary folder. Only runs with INTEGRATION=1 (see backend/README.md).
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const audioFile = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), randomBytes(400)]);

suite('trip audio recordings', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(join(tmpdir(), 'rec-int-'));
    process.env.RECORDINGS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.RECORDINGS_DIR = dir;
    h = await bootApp();
  }, 60_000);
  afterAll(async () => { await h.close(); await fs.rm(dir, { recursive: true, force: true }); delete process.env.RECORDINGS_ENCRYPTION_KEY; delete process.env.RECORDINGS_DIR; });

  /** A trip with a driver who has (or has not) confirmed arrival, written straight to the database. */
  async function trip(arrived: boolean) {
    const rider = await h.login('rider', 'Rec Rider');
    const driver = await h.login('driver', 'Rec Driver');
    const rideId = await h.completedRide(rider.id, driver.id, 250_000);
    const arrivedAt = new Date(Date.now() - 30 * 60_000);
    if (arrived) await h.pool.query(`INSERT INTO ride_status_history (ride_id, from_status, to_status, actor_id, created_at) VALUES ($1, 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', $2, $3)`, [rideId, driver.id, arrivedAt]);
    return { rider, driver, rideId, arrivedAt };
  }
  const send = (token: string, rideId: string, o: { segmentNo?: number; startedAt?: Date; endedAt?: Date; file?: Buffer | null } = {}) => {
    const startedAt = o.startedAt ?? new Date(Date.now() - 20 * 60_000);
    const r = h.http().post(`/driver/rides/${rideId}/recordings`).set(h.auth(token))
      .field('segmentNo', String(o.segmentNo ?? 0)).field('startedAt', startedAt.toISOString()).field('endedAt', (o.endedAt ?? new Date(startedAt.getTime() + 600_000)).toISOString());
    return o.file === null ? r : r.attach('file', o.file ?? audioFile(), { filename: 'part.m4a', contentType: 'audio/mp4' });
  };
  const agree = (token: string) => h.http().post('/driver/recording/consent').set(h.auth(token)).send({ version: RECORDING_POLICY_VERSION }).expect(200);

  it('asks the driver to agree to the current notice first, and refuses audio until they have', async () => {
    const t = await trip(true);
    const p = (await h.http().get('/driver/recording/policy').set(h.auth(t.driver.token)).expect(200)).body;
    expect(p).toMatchObject({ enabled: true, accepted: false, version: RECORDING_POLICY_VERSION });
    expect(p.text).toContain('trip begins');
    expect((await send(t.driver.token, t.rideId).expect(403)).body.code).toBe('recording_consent_required');
    await h.http().post('/driver/recording/consent').set(h.auth(t.driver.token)).send({ version: 'an-old-version' }).expect(400);
    expect((await agree(t.driver.token)).body.accepted).toBe(true);
    await send(t.driver.token, t.rideId).expect(200);
  });

  it('records only after arrival was explicitly confirmed, only for the driver of the trip, and only real audio', async () => {
    const noArrival = await trip(false);
    await agree(noArrival.driver.token);
    expect((await send(noArrival.driver.token, noArrival.rideId).expect(403)).body.code).toBe('arrival_not_confirmed'); // being near the pickup is not enough

    const t = await trip(true);
    await agree(t.driver.token);
    expect((await send(t.driver.token, t.rideId, { startedAt: new Date(t.arrivedAt.getTime() - 20 * 60_000) }).expect(403)).body.code).toBe('before_arrival');
    await send(t.driver.token, t.rideId, { file: Buffer.from('this is not audio at all') }).expect(400);
    await send(t.driver.token, t.rideId, { file: null }).expect(400);
    const other = await h.login('driver');
    await agree(other.token);
    await send(other.token, t.rideId).expect(404); // another driver cannot add to this trip
    await h.http().post(`/driver/rides/${t.rideId}/recordings`).expect(401);
    await h.http().post(`/driver/rides/${t.rideId}/recordings`).set(h.auth(t.rider.token)).expect(403); // riders cannot send audio
  });

  it('keeps the audio encrypted in private storage, with only details in the database, and a repeat never makes a second copy', async () => {
    const t = await trip(true);
    await agree(t.driver.token);
    const original = audioFile();
    const first = (await send(t.driver.token, t.rideId, { file: original }).expect(200)).body;
    expect(first.duplicate).toBe(false);
    const again = (await send(t.driver.token, t.rideId, { file: audioFile() }).expect(200)).body;
    expect(again).toEqual({ id: first.id, duplicate: true });
    const row = (await h.pool.query(`SELECT * FROM trip_recordings WHERE id = $1`, [first.id])).rows[0];
    expect(row).toMatchObject({ ride_id: t.rideId, driver_id: t.driver.id, rider_id: t.rider.id, segment_no: 0, status: 'AVAILABLE', consent_version: RECORDING_POLICY_VERSION });
    expect(Number(row.size_bytes)).toBe(original.length);
    expect(Object.values(row).some((v) => Buffer.isBuffer(v))).toBe(false); // no audio in any database column
    const onDisk = await fs.readFile(join(dir, row.storage_key));
    expect(onDisk.includes(original.subarray(20, 80))).toBe(false); // encrypted at rest
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM trip_recordings WHERE ride_id = $1`, [t.rideId])).rows[0].n).toBe(1);
  });

  it('lets only a super-admin search, listen and download, and writes each of those to the audit log', async () => {
    const t = await trip(true);
    await agree(t.driver.token);
    const original = audioFile();
    const { id } = (await send(t.driver.token, t.rideId, { file: original }).expect(200)).body;
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    const finance = await h.staff('finance');

    // nobody else gets in: strangers, riders, drivers, and the other staff roles
    await h.http().get('/admin/recordings').expect(401);
    for (const token of [t.driver.token, t.rider.token, support.token, finance.token]) {
      await h.http().get('/admin/recordings').set(h.auth(token)).expect(403);
      await h.http().get(`/admin/recordings/${id}/audio`).set(h.auth(token)).expect(403);
    }

    const code = (await h.pool.query(`SELECT short_code FROM rides WHERE id = $1`, [t.rideId])).rows[0].short_code as string;
    for (const search of [code, 'Rec Driver', t.rider.phone, t.rideId]) {
      const found = (await h.http().get('/admin/recordings').query({ search }).set(h.auth(admin.token)).expect(200)).body;
      expect(found.items.map((i: { id: string }) => i.id)).toContain(id);
    }
    const item = (await h.http().get('/admin/recordings').query({ search: code }).set(h.auth(admin.token)).expect(200)).body.items[0];
    expect(item).toMatchObject({ tripCode: code, status: 'AVAILABLE', driver: { name: 'Rec Driver' }, rider: { name: 'Rec Rider' } });
    expect(item.durationS).toBe(600);
    expect((await h.http().get('/admin/recordings').query({ search: 'nobody-by-this-name' }).set(h.auth(admin.token)).expect(200)).body.total).toBe(0);

    const played = await h.http().get(`/admin/recordings/${id}/audio`).set(h.auth(admin.token)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect((played.body as Buffer).equals(original)).toBe(true);
    expect(played.headers['cache-control']).toBe('no-store');
    expect(played.headers['content-disposition']).toContain('inline');
    const dl = await h.http().get(`/admin/recordings/${id}/audio?download=1`).set(h.auth(admin.token)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(dl.headers['content-disposition']).toContain('attachment');

    const log = (await h.pool.query(`SELECT params FROM staff_audit_log WHERE staff_id = $1 AND params->>'recordingId' = $2 ORDER BY id`, [admin.id, id])).rows.map((r) => r.params.action);
    expect(log).toEqual(['play', 'download']);
    await h.http().get(`/admin/recordings/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/audio`).set(h.auth(admin.token)).expect(404);
    expect((await h.pool.query(`SELECT count(*)::int AS n FROM staff_audit_log WHERE staff_id = $1 AND params->>'action' IN ('play','download')`, [admin.id])).rows[0].n).toBe(2); // a failed attempt is not logged as heard
  });

  it('ties a recording to an incident, and deletes expired ones except those tied to an incident', async () => {
    const t = await trip(true);
    await agree(t.driver.token);
    const a = (await send(t.driver.token, t.rideId, { segmentNo: 0 }).expect(200)).body.id as string;
    const b = (await send(t.driver.token, t.rideId, { segmentNo: 1 }).expect(200)).body.id as string;
    const admin = await h.staff('admin');
    const incident = `SOS-${randomBytes(4).toString('hex')}`; // new each run: the test database is not emptied between runs
    await h.http().post(`/admin/recordings/${a}/incident`).set(h.auth(admin.token)).send({ reference: incident }).expect(204);
    expect((await h.http().get('/admin/recordings').query({ search: incident }).set(h.auth(admin.token)).expect(200)).body.items.map((i: { id: string }) => i.id)).toEqual([a]);
    await h.http().post(`/admin/recordings/${a}/incident`).set(h.auth((await h.staff('support')).token)).send({ reference: 'x' }).expect(403);

    const keys = (await h.pool.query(`SELECT id, storage_key FROM trip_recordings WHERE id = ANY($1)`, [[a, b]])).rows;
    await h.pool.query(`UPDATE trip_recordings SET expires_at = now() - interval '1 day' WHERE id = ANY($1)`, [[a, b]]);
    expect(await h.app.get(RecordingsService).purgeExpired()).toBeGreaterThanOrEqual(1);
    const states = Object.fromEntries((await h.pool.query(`SELECT id, status FROM trip_recordings WHERE id = ANY($1)`, [[a, b]])).rows.map((r) => [r.id, r.status]));
    expect(states[a]).toBe('AVAILABLE'); // held for the incident
    expect(states[b]).toBe('DELETED');
    await expect(fs.stat(join(dir, keys.find((k) => k.id === b)!.storage_key))).rejects.toThrow(); // the file is really gone
    await fs.stat(join(dir, keys.find((k) => k.id === a)!.storage_key));
    await h.http().get(`/admin/recordings/${b}/audio`).set(h.auth(admin.token)).expect(410);
  });

  it('lists by trip when asked: every piece of a trip together, and the total counts trips', async () => {
    const t = await trip(true);
    await agree(t.driver.token);
    const ids: string[] = [];
    for (const segmentNo of [0, 1, 2]) ids.push((await send(t.driver.token, t.rideId, { segmentNo }).expect(200)).body.id as string);
    const admin = await h.staff('admin');
    const incident = `SOS-${randomBytes(4).toString('hex')}`;
    await h.http().post(`/admin/recordings/${ids[1]}/incident`).set(h.auth(admin.token)).send({ reference: incident }).expect(204);

    // as before, the list is one row per piece: searching an incident finds only the piece tied to it
    const flat = (await h.http().get('/admin/recordings').query({ search: incident }).set(h.auth(admin.token)).expect(200)).body;
    expect(flat.items.map((i: { id: string }) => i.id)).toEqual([ids[1]]);
    // by trip, the same search gives the trip once with all three pieces in order
    const byTrip = (await h.http().get('/admin/recordings').query({ search: incident, grouped: '1' }).set(h.auth(admin.token)).expect(200)).body;
    expect(byTrip.total).toBe(1);
    expect(byTrip.items.map((i: { id: string }) => i.id)).toEqual(ids);
    expect(byTrip.items.map((i: { segmentNo: number }) => i.segmentNo)).toEqual([0, 1, 2]);
    await h.http().get('/admin/recordings').query({ grouped: '2' }).set(h.auth(admin.token)).expect(400);
  });
});
