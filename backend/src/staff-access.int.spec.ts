import { randomUUID } from 'crypto';
import { bootApp, uniquePlate } from './testing/harness.testing';

// A team member's first sign-in, what happens at once when someone is switched off or signed out, and the trail their sign-ins leave.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('team access: first sign-in, switching off, signing out, audit trail', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  const login = (email: string, password: string) => h.http().post('/auth/staff/login').send({ email, password });
  async function invite(admin: { token: string }, role: 'support' | 'finance' | 'admin' | 'business', extra: object = {}) {
    const email = `new-${randomUUID()}@example.test`;
    const inv = (await h.http().post('/admin/team').set(h.auth(admin.token)).send({ email, fullName: 'New Hire', role, ...extra }).expect(200)).body;
    return { email, id: inv.id as string, temporaryPassword: inv.temporaryPassword as string };
  }
  /** The audit entries for one team member, waiting a moment for the (non-blocking) writes to land. */
  async function trail(staffId: string, wanted: number) {
    for (let i = 0; i < 40; i++) {
      const { rows } = await h.pool.query(`SELECT method, path, params, status_code, ip FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [staffId]);
      if (rows.length >= wanted) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    return (await h.pool.query(`SELECT method, path, params, status_code, ip FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [staffId])).rows;
  }

  describe('the one-time password', () => {
    it('lets a new team member see who they are and choose a password, and nothing else, until they have', async () => {
      const admin = await h.staff('admin');
      const hire = await invite(admin, 'support');
      const first = (await login(hire.email, hire.temporaryPassword).expect(200)).body;
      expect(first.mustChangePassword).toBe(true);

      const me = await h.http().get('/me').set(h.auth(first.accessToken)).expect(200);
      expect(me.body).toMatchObject({ role: 'support', mustChangePassword: true });
      // anything else is refused, however the role would otherwise allow it, and the answer says why
      const refused = await h.http().get('/admin/driver-applications').set(h.auth(first.accessToken)).expect(403);
      expect(refused.body).toMatchObject({ code: 'password_change_required' });
      await h.http().get('/admin/support').set(h.auth(first.accessToken)).expect(403);

      await h.http().post('/auth/staff/change-password').set(h.auth(first.accessToken)).send({ currentPassword: hire.temporaryPassword, newPassword: 'my own passphrase 77' }).expect(204);
      const next = (await login(hire.email, 'my own passphrase 77').expect(200)).body;
      expect(next.mustChangePassword).toBe(false);
      await h.http().get('/admin/driver-applications').set(h.auth(next.accessToken)).expect(200);
    });

    it('also holds for a refreshed token: renewing the sign-in does not skip choosing a password', async () => {
      const admin = await h.staff('admin');
      const hire = await invite(admin, 'finance');
      const first = (await login(hire.email, hire.temporaryPassword).expect(200)).body;
      const renewed = (await h.http().post('/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200)).body;
      await h.http().get('/admin/adjustments').set(h.auth(renewed.accessToken)).expect(403);
      await h.http().get('/me').set(h.auth(renewed.accessToken)).expect(200);
    });

    it('lets a business account choose its own password (it used to be turned away, which left it stuck at its first sign-in)', async () => {
      const admin = await h.staff('admin');
      const biz = (await h.http().post('/fleet/businesses').set(h.auth(admin.token)).send({ name: `Cabs ${randomUUID().slice(0, 6)}` }).expect(200)).body.id as string;
      const hire = await invite(admin, 'business', { businessId: biz });
      const first = (await login(hire.email, hire.temporaryPassword).expect(200)).body;
      await h.http().get('/fleet/vehicles').set(h.auth(first.accessToken)).expect(403); // not before
      await h.http().post('/auth/staff/change-password').set(h.auth(first.accessToken)).send({ currentPassword: hire.temporaryPassword, newPassword: 'fleet manager phrase 88' }).expect(204);
      const next = (await login(hire.email, 'fleet manager phrase 88').expect(200)).body;
      await h.http().get('/fleet/vehicles').set(h.auth(next.accessToken)).expect(200);
    });

    it('a reset puts a team member back on a one-time password, and their old access stops at once', async () => {
      const admin = await h.staff('admin');
      const other = await h.staff('support');
      await h.http().get('/admin/driver-applications').set(h.auth(other.token)).expect(200);
      const reset = (await h.http().post(`/admin/team/${other.id}/reset-password`).set(h.auth(admin.token)).expect(200)).body;
      await h.http().get('/admin/driver-applications').set(h.auth(other.token)).expect(401);
      const again = (await login(other.email, reset.temporaryPassword).expect(200)).body;
      await h.http().get('/admin/driver-applications').set(h.auth(again.accessToken)).expect(403);
    });
  });

  describe('ending access takes effect at once', () => {
    it('switching a team member off stops the access token they already hold, not only the next sign-in', async () => {
      const admin = await h.staff('admin');
      const member = await h.staff('support');
      await h.http().get('/admin/driver-applications').set(h.auth(member.token)).expect(200);
      await h.http().post(`/admin/team/${member.id}/active`).set(h.auth(admin.token)).send({ active: false }).expect(204);
      await h.http().get('/admin/driver-applications').set(h.auth(member.token)).expect(401);
      // and when they are switched back on they sign in afresh and it works
      await h.http().post(`/admin/team/${member.id}/active`).set(h.auth(admin.token)).send({ active: true }).expect(204);
      const back = (await login(member.email, member.password).expect(200)).body;
      await h.http().get('/admin/driver-applications').set(h.auth(back.accessToken)).expect(200);
    });

    it('a change of role applies at once: the old token no longer works, the new sign-in has the new role', async () => {
      const admin = await h.staff('admin');
      const member = await h.staff('support');
      await h.http().get('/admin/support').set(h.auth(member.token)).expect(200);
      await h.http().post(`/admin/team/${member.id}/role`).set(h.auth(admin.token)).send({ role: 'finance' }).expect(204);
      await h.http().get('/admin/support').set(h.auth(member.token)).expect(401);
      const finance = (await login(member.email, member.password).expect(200)).body;
      await h.http().get('/admin/support').set(h.auth(finance.accessToken)).expect(403); // finance is not on the support desk
      await h.http().get('/admin/payment-exceptions').set(h.auth(finance.accessToken)).expect(200);
    });

    it('signing out everywhere ends the access tokens too, for a rider or driver as well', async () => {
      const rider = await h.login('rider');
      await h.http().get('/me').set(h.auth(rider.token)).expect(200);
      await h.http().post('/auth/logout-all').set(h.auth(rider.token)).expect(204);
      await h.http().get('/me').set(h.auth(rider.token)).expect(401);
      await h.http().post('/auth/refresh').send({ refreshToken: rider.refresh }).expect(401); // the refresh token is gone as well
    });
  });

  describe('looking at private details leaves a trail too', () => {
    /** The staff member's entries that are about looking, not signing in, waiting a moment for the writes to land. */
    async function looks(staffId: string, wanted: number) {
      for (let i = 0; i < 40; i++) {
        const { rows } = await h.pool.query(`SELECT method, path, params FROM staff_audit_log WHERE staff_id = $1 AND path NOT LIKE '/auth/%' ORDER BY id`, [staffId]);
        if (rows.length >= wanted) return rows;
        await new Promise((r) => setTimeout(r, 50));
      }
      return (await h.pool.query(`SELECT method, path, params FROM staff_audit_log WHERE staff_id = $1 AND path NOT LIKE '/auth/%' ORDER BY id`, [staffId])).rows;
    }

    it('records a team member opening a driver\'s document, the whole application and the person\'s page, and not a driver reading their own file or a list', async () => {
      const driver = await h.login('driver');
      const docs = await h.ownerDocs(driver.token);
      const sub = await h.http().post('/driver/application').set(h.auth(driver.token))
        .send({ vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: docs }).expect(200);
      const licence = docs.find((d) => d.kind === 'drivers_licence')!;
      const support = await h.staff('support');

      await h.http().get('/admin/driver-applications').set(h.auth(support.token)).expect(200); // a list: not recorded
      const file = await h.http().get(`/files/${licence.fileId}`).set(h.auth(support.token)).expect(200);
      expect(file.headers['content-type']).toContain('image/png');
      expect(file.headers['cache-control']).toBe('private, max-age=600');
      await h.http().get(`/admin/driver-applications/${sub.body.id}`).set(h.auth(support.token)).expect(200);
      await h.http().get(`/admin/console/people/${driver.id}`).set(h.auth(support.token)).expect(200);

      const rows = await looks(support.id, 3);
      expect(rows.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /files/:id', 'GET /admin/driver-applications/:id', 'GET /admin/console/people/:id']);
      expect(rows[0].params.params.id).toBe(licence.fileId);
      expect(rows[1].params.params.id).toBe(sub.body.id);

      // the driver reading their own file leaves nothing in the team's trail
      const before = (await h.pool.query(`SELECT count(*)::int AS n FROM staff_audit_log WHERE staff_id = $1`, [driver.id])).rows[0].n;
      await h.http().get(`/files/${licence.fileId}`).set(h.auth(driver.token)).expect(200);
      await new Promise((r) => setTimeout(r, 200));
      expect((await h.pool.query(`SELECT count(*)::int AS n FROM staff_audit_log WHERE staff_id = $1`, [driver.id])).rows[0].n).toBe(before);
    });

    it('records a refused look as well, and still refuses it', async () => {
      const driver = await h.login('driver');
      const theirs = await h.upload(driver.token);
      const finance = await h.staff('finance'); // finance has no business reading driver documents
      await h.http().get(`/files/${theirs}`).set(h.auth(finance.token)).expect(403);
      const rows = await looks(finance.id, 1);
      expect(rows.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /files/:id']);
    });
  });

  describe('the trail', () => {
    it('records sign-ins, wrong passwords, the lock and password changes against the person, never the password', async () => {
      const admin = await h.staff('admin');
      const hire = await invite(admin, 'support');
      await login(hire.email, 'not the password at all').expect(401);
      await login(hire.email, hire.temporaryPassword).expect(200);
      const tok = (await login(hire.email, hire.temporaryPassword).expect(200)).body.accessToken;
      await h.http().post('/auth/staff/change-password').set(h.auth(tok)).send({ currentPassword: 'wrong current 1', newPassword: 'another strong phrase 5' }).expect(401);
      await h.http().post('/auth/staff/change-password').set(h.auth(tok)).send({ currentPassword: hire.temporaryPassword, newPassword: 'another strong phrase 5' }).expect(204);

      const rows = await trail(hire.id, 6);
      expect(rows.map((r) => `${r.path} ${r.status_code}`)).toEqual([
        '/auth/staff/login 401', '/auth/staff/login 200', '/auth/staff/login 200',
        '/auth/staff/change-password 401', '/auth/staff/change-password 204',
      ].slice(0, rows.length));
      expect(rows.length).toBeGreaterThanOrEqual(5);
      for (const r of rows) {
        expect(JSON.stringify(r)).not.toContain(hire.temporaryPassword);
        expect(JSON.stringify(r)).not.toContain('another strong phrase');
        expect(r.method).toBe('POST');
        expect(r.ip).toBeTruthy();
      }
    });

    it('records the lock after five wrong passwords', async () => {
      const admin = await h.staff('admin');
      const hire = await invite(admin, 'support');
      for (let i = 0; i < 5; i++) await login(hire.email, `wrong password number ${i}`).expect(401);
      await login(hire.email, hire.temporaryPassword).expect(429); // locked even with the right one
      const rows = await trail(hire.id, 6);
      expect(rows.map((r) => r.status_code)).toEqual([401, 401, 401, 401, 401, 429]);
    });
  });
});
