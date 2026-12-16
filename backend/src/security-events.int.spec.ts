import { randomUUID } from 'crypto';
import { TokensService } from './auth/tokens.service';
import { SecurityEventsService, RULES } from './security/security-events.service';
import { bootApp } from './testing/harness.testing';

// The rules that turn repeated odd behaviour into something a person can review, and that they only flag, ask for a code, or slow someone down.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('security events', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  const events = async (subjectId: string, kind?: string) =>
    (await h.pool.query(`SELECT * FROM security_events WHERE subject_id = $1 ${kind ? 'AND kind = $2' : ''} ORDER BY id`, kind ? [subjectId, kind] : [subjectId])).rows;
  const eventually = async <T>(fn: () => Promise<T[]>, n: number) => { for (let i = 0; i < 40; i++) { const r = await fn(); if (r.length >= n) return r; await new Promise((x) => setTimeout(x, 50)); } return fn(); };

  it('flags a team member locked out by wrong passwords, as high', async () => {
    const admin = await h.staff('admin');
    for (let i = 0; i < 5; i++) await h.http().post('/auth/staff/login').send({ email: admin.email, password: 'wrong password here' }).expect(401);
    const rows = await eventually(() => events(admin.id, 'staff_locked_out'), 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ severity: 'high', response: 'throttle', subject_kind: 'staff' });
  });

  it('flags a team member refused five times within ten minutes, and records nothing for a single slip', async () => {
    const support = await h.staff('support');
    await h.http().get('/admin/team').set(h.auth(support.token)).expect(403);
    expect(await events(support.id, 'staff_probing_routes')).toHaveLength(0);
    for (let i = 0; i < 4; i++) await h.http().get('/admin/team').set(h.auth(support.token)).expect(403);
    const rows = await eventually(() => events(support.id, 'staff_probing_routes'), 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].details).toMatchObject({ times: RULES.staffDeniedCount });
    for (let i = 0; i < 3; i++) await h.http().get('/admin/team').set(h.auth(support.token)).expect(403);
    expect(await events(support.id, 'staff_probing_routes')).toHaveLength(1); // one flag, not one per refusal
  });

  it('notes a locked password, and a correct password on a phone not yet confirmed (asking for a code)', async () => {
    const rider = await h.login('rider');
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: rider.phone }).expect(200);
    const s = (await h.http().post('/auth/otp/verify').send({ phone: rider.phone, code: h.codes.get(rider.phone), deviceId: 'dev-1' }).expect(200)).body;
    await h.http().post('/auth/password/set').set(h.auth(s.accessToken)).send({ password: 'blue tomato 4821 river' }).expect(204);
    await h.http().post('/auth/password/login').send({ phone: rider.phone, password: 'blue tomato 4821 river', deviceId: 'dev-new' }).expect(403);
    expect(await eventually(() => events(rider.id, 'password_on_new_phone'), 1)).toHaveLength(1);
    for (let i = 0; i < 5; i++) await h.http().post('/auth/password/login').send({ phone: rider.phone, password: 'wrong wrong 123', deviceId: 'dev-1' }).expect(401);
    const locked = await eventually(() => events(rider.id, 'password_locked'), 1);
    expect(locked[0]).toMatchObject({ severity: 'warn', response: 'throttle' });
    expect(JSON.stringify(locked[0])).not.toContain('blue tomato');
  });

  it('flags one account signing in on four or more phones in a day, once, and does not block it', async () => {
    const rider = await h.login('rider');
    const tokens = h.app.get(TokensService);
    // three phones already signed in today (set up directly, so the code limits are not what is being tested here), then a fourth with a code
    for (let i = 0; i < RULES.deviceSwitchCount - 1; i++) await tokens.startSession({ id: rider.id, kind: 'user', role: 'rider' }, undefined, { deviceId: `many-${i}-${randomUUID()}`, trusted: true });
    expect(await events(rider.id, 'rapid_device_switching')).toHaveLength(0);
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: rider.phone }).expect(200);
    const last = (await h.http().post('/auth/otp/verify').send({ phone: rider.phone, code: h.codes.get(rider.phone), deviceId: `many-last-${randomUUID()}` }).expect(200)).body;
    const rows = await eventually(() => events(rider.id, 'rapid_device_switching'), 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ severity: 'warn', response: 'flag' });
    await h.http().get('/me').set(h.auth(last.accessToken)).expect(200); // still signed in: flagged, not blocked
  });

  it('notes asking for codes too often, by address, and keeps the whole number out', async () => {
    const phone = h.newPhone();
    const ip = h.freshIp();
    let refused = 0;
    for (let i = 0; i < 30 && !refused; i++) refused = (await h.http().post('/auth/otp/request').set('X-Forwarded-For', ip).send({ phone })).status === 429 ? 1 : 0;
    expect(refused).toBe(1);
    const rows = await eventually(async () => (await h.pool.query(`SELECT * FROM security_events WHERE kind = 'otp_abuse' AND ip = $1`, [ip])).rows, 1);
    expect(rows[0]).toMatchObject({ severity: 'warn', response: 'throttle' });
    expect(JSON.stringify(rows[0])).not.toContain(phone);
  });

  it('lets only a super admin read them, and records who reviewed an event, once', async () => {
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    await h.http().get('/admin/security/events').set(h.auth(support.token)).expect(403);
    const sec = h.app.get(SecurityEventsService);
    await sec.record({ kind: 'test_signal', severity: 'warn', response: 'flag', subjectKind: 'ip', subjectId: '203.0.113.9', details: { password: 'hunter2', note: 'x' } });
    const list = (await h.http().get('/admin/security/events?reviewed=false&kind=test_signal').set(h.auth(admin.token)).expect(200)).body as { id: number; details: Record<string, unknown> }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list[0].details.password).toBe('[redacted]');
    await h.http().post(`/admin/security/events/${list[0].id}/review`).set(h.auth(admin.token)).send({ note: 'looked, harmless' }).expect(204);
    await h.http().post(`/admin/security/events/${list[0].id}/review`).set(h.auth(admin.token)).send({ note: 'again' }).expect(404);
    const done = (await h.http().get('/admin/security/events?reviewed=true&kind=test_signal').set(h.auth(admin.token)).expect(200)).body as { reviewedBy: string; reviewNote: string }[];
    expect(done[0]).toMatchObject({ reviewedBy: admin.id, reviewNote: 'looked, harmless' });
  });

  it('deletes events older than the retention period and keeps the rest', async () => {
    const sec = h.app.get(SecurityEventsService);
    const id = randomUUID();
    await h.pool.query(`INSERT INTO security_events (kind, severity, response, subject_kind, subject_id, created_at) VALUES ('old_signal', 'info', 'allow', 'ip', $1, now() - interval '200 days'), ('new_signal', 'info', 'allow', 'ip', $1, now())`, [id]);
    expect(await sec.purgeOld()).toBeGreaterThanOrEqual(1);
    expect((await h.pool.query(`SELECT 1 FROM security_events WHERE subject_id = $1 AND kind = 'old_signal'`, [id])).rowCount).toBe(0);
    expect((await h.pool.query(`SELECT 1 FROM security_events WHERE subject_id = $1 AND kind = 'new_signal'`, [id])).rowCount).toBe(1);
  });
});
