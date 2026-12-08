import { bootApp } from './testing/harness.testing';

// A rider's or driver's password and phones: set after the first code sign-in, usable only on a phone that has passed a code check, locked after
// repeated failures, reset by a code, and the owner can sign a phone out.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('rider and driver password', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  const GOOD = 'blue tomato 4821 river';
  /** Sign in with a code from a phone with this device id. */
  async function codeSignIn(phone: string, deviceId: string, deviceName = 'Test phone') {
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone }).expect(200);
    const r = await h.http().post('/auth/otp/verify').send({ phone, code: h.codes.get(phone), deviceId, deviceName }).expect(200);
    return r.body as { accessToken: string; refreshToken: string };
  }
  const passwordLogin = (phone: string, password: string, deviceId?: string) => h.http().post('/auth/password/login').send({ phone, password, deviceId });

  async function riderWithPassword() {
    const rider = await h.login('rider');
    const first = await codeSignIn(rider.phone, 'phone-A');
    await h.http().post('/auth/password/set').set(h.auth(first.accessToken)).send({ password: GOOD }).expect(204);
    return { rider, first };
  }

  it('lets a password be set after a code sign-in, and signs in with it on that same phone', async () => {
    const { rider } = await riderWithPassword();
    const me = await h.http().get('/me').set(h.auth(rider.token)).expect(200);
    expect(me.body.hasPassword).toBe(true);
    const r = await passwordLogin(rider.phone, GOOD, 'phone-A').expect(200);
    expect(r.body).toMatchObject({ role: 'rider', isNewUser: false });
    await h.http().get('/me').set(h.auth(r.body.accessToken)).expect(200);
  });

  it('asks for a code on a phone the account has not confirmed, even with the right password, and a device id alone proves nothing', async () => {
    const { rider } = await riderWithPassword();
    const other = await passwordLogin(rider.phone, GOOD, 'phone-B').expect(403);
    expect(other.body).toMatchObject({ code: 'otp_required' });
    await passwordLogin(rider.phone, GOOD).expect(403); // no device id at all
    // a known device id with the WRONG password is still refused
    await passwordLogin(rider.phone, 'not the password 123', 'phone-A').expect(401);
    // after a code on phone B, the password works there
    await codeSignIn(rider.phone, 'phone-B');
    await passwordLogin(rider.phone, GOOD, 'phone-B').expect(200);
  });

  it('answers the same for a wrong password, an unknown number and an account with no password', async () => {
    const { rider } = await riderWithPassword();
    const noPassword = await h.login('driver');
    const wrong = await passwordLogin(rider.phone, 'wrong password 999', 'phone-A').expect(401);
    const unknown = await passwordLogin('+2348099999999', 'wrong password 999', 'phone-A').expect(401);
    const none = await passwordLogin(noPassword.phone, 'wrong password 999', 'phone-A').expect(401);
    expect(wrong.body.message).toBe(unknown.body.message);
    expect(none.body.message).toBe(unknown.body.message);
  });

  it('locks the password after five wrong tries, while a code still works', async () => {
    const { rider } = await riderWithPassword();
    for (let i = 0; i < 5; i++) await passwordLogin(rider.phone, 'wrong password 999', 'phone-A').expect(401);
    const locked = await passwordLogin(rider.phone, GOOD, 'phone-A').expect(429);
    expect(locked.body).toMatchObject({ code: 'password_locked' });
    await codeSignIn(rider.phone, 'phone-A'); // the code route is not locked
  });

  it('refuses weak passwords, a second "first" password, and changes with the wrong current one', async () => {
    const rider = await h.login('rider');
    const s = await codeSignIn(rider.phone, 'phone-A');
    await h.http().post('/auth/password/set').set(h.auth(s.accessToken)).send({ password: 'short1' }).expect(400);
    await h.http().post('/auth/password/set').set(h.auth(s.accessToken)).send({ password: 'Password123' }).expect(400);
    await h.http().post('/auth/password/set').set(h.auth(s.accessToken)).send({ password: GOOD }).expect(204);
    await h.http().post('/auth/password/set').set(h.auth(s.accessToken)).send({ password: GOOD + 'x' }).expect(409);
    await h.http().post('/auth/password/change').set(h.auth(s.accessToken)).send({ currentPassword: 'nope nope 123', newPassword: 'another long one 5521' }).expect(401);
  });

  it('on a password change signs out the other phones and keeps the one in use', async () => {
    const rider = await h.login('rider');
    const a = await codeSignIn(rider.phone, 'phone-A');
    await h.http().post('/auth/password/set').set(h.auth(a.accessToken)).send({ password: GOOD }).expect(204);
    const b = await codeSignIn(rider.phone, 'phone-B', 'Second phone');
    await h.http().post('/auth/password/change').set(h.auth(b.accessToken)).send({ currentPassword: GOOD, newPassword: 'another long one 5521' }).expect(204);
    await h.http().post('/auth/refresh').send({ refreshToken: a.refreshToken }).expect(401); // phone A is signed out
    await h.http().post('/auth/refresh').send({ refreshToken: b.refreshToken }).expect(200); // phone B is not
    await passwordLogin(rider.phone, 'another long one 5521', 'phone-A').expect(403); // and phone A must confirm itself with a code again
  });

  it('lists the phones, marks the one in use, and signs one out', async () => {
    const rider = await h.login('rider');
    const a = await codeSignIn(rider.phone, 'phone-A', 'Old phone');
    const b = await codeSignIn(rider.phone, 'phone-B', 'New phone');
    const list = (await h.http().get('/auth/sessions').set(h.auth(b.accessToken)).expect(200)).body as { id: string; deviceName: string; current: boolean }[];
    const names = list.map((s) => s.deviceName);
    expect(names).toEqual(expect.arrayContaining(['Old phone', 'New phone']));
    expect(list.filter((s) => s.current).map((s) => s.deviceName)).toEqual(['New phone']);
    const old = list.find((s) => s.deviceName === 'Old phone')!;
    await h.http().post(`/auth/sessions/${old.id}/revoke`).set(h.auth(b.accessToken)).expect(204);
    await h.http().post('/auth/refresh').send({ refreshToken: a.refreshToken }).expect(401);
    const after = (await h.http().get('/auth/sessions').set(h.auth(b.accessToken)).expect(200)).body as { deviceName: string }[];
    expect(after.map((s) => s.deviceName)).not.toContain('Old phone'); // (the sign-up login, which sent no phone name, is listed too)
    expect(after.map((s) => s.deviceName)).toContain('New phone');
  });

  it('cannot sign out somebody else\'s phone', async () => {
    const mine = await h.login('rider');
    const theirs = await h.login('rider');
    await codeSignIn(theirs.phone, 'phone-T', 'Their phone');
    const t = await codeSignIn(theirs.phone, 'phone-T2', 'Their second');
    const theirList = (await h.http().get('/auth/sessions').set(h.auth(t.accessToken)).expect(200)).body as { id: string }[];
    await h.http().post(`/auth/sessions/${theirList[0].id}/revoke`).set(h.auth(mine.token)).expect(204); // answers the same, does nothing
    expect(((await h.http().get('/auth/sessions').set(h.auth(t.accessToken)).expect(200)).body as unknown[]).length).toBe(theirList.length);
  });

  it('resets a forgotten password with a code, signs everything else out, and keeps the role', async () => {
    const { rider, first } = await riderWithPassword();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: rider.phone }).expect(200);
    const r = await h.http().post('/auth/password/reset').send({ phone: rider.phone, code: h.codes.get(rider.phone), newPassword: 'a brand new one 7733', deviceId: 'phone-C' }).expect(200);
    expect(r.body.role).toBe('rider');
    await h.http().post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
    await passwordLogin(rider.phone, 'a brand new one 7733', 'phone-C').expect(200);
    await passwordLogin(rider.phone, GOOD, 'phone-C').expect(401);
  });

  it('does not let a password create an account or reach a staff route', async () => {
    await passwordLogin('+2348088888888', GOOD, 'phone-A').expect(401);
    const { rider } = await riderWithPassword();
    const r = await passwordLogin(rider.phone, GOOD, 'phone-A').expect(200);
    await h.http().get('/admin/team').set(h.auth(r.body.accessToken)).expect(403);
  });
});
