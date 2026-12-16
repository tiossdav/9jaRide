import { randomUUID } from 'crypto';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { IS_PUBLIC, ROLES, SELF_SERVICE } from './auth/auth.types';
import { bootApp } from './testing/harness.testing';

// The business partner: a look-only team member. They sign in the same way as anyone else on the team, see totals and nothing that names a person, and the
// server (not the screen) refuses everything else. The sweep below tries EVERY route of the real app as a partner, so a route added later cannot be open to them by accident.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

/** The only routes a partner may read. Adding a route here is a decision about what partners may see: review what it returns first (totals only, no personal details). */
const PARTNER_MAY_READ = [
  'GET /admin/console/dashboard',
  'GET /admin/console/finance',
  'GET /admin/console/revenue',
  'GET /admin/console/trips/overview',
];

suite('partner access: read-only business partner', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  async function invitePartner(admin: { token: string }) {
    const email = `partner-${randomUUID()}@example.test`;
    const inv = (await h.http().post('/admin/team').set(h.auth(admin.token)).send({ email, fullName: 'Partner One', role: 'partner' }).expect(200)).body;
    return { email, id: inv.id as string, temporaryPassword: inv.temporaryPassword as string };
  }
  async function partner() {
    const admin = await h.staff('admin');
    const p = await invitePartner(admin);
    const s = await h.firstSignIn(p.email, p.temporaryPassword);
    return { ...p, admin, token: s.token, password: s.password, role: s.role };
  }

  it('is invited like anyone else, must choose a password first, and is a partner when signed in', async () => {
    const admin = await h.staff('admin');
    const p = await invitePartner(admin);
    const first = (await h.http().post('/auth/staff/login').send({ email: p.email, password: p.temporaryPassword }).expect(200)).body;
    expect(first).toMatchObject({ role: 'partner', mustChangePassword: true });
    await h.http().get('/me').set(h.auth(first.accessToken)).expect(200);
    const refused = await h.http().get('/admin/console/dashboard').set(h.auth(first.accessToken)).expect(403);
    expect(refused.body).toMatchObject({ code: 'password_change_required' });
    const s = await h.firstSignIn(p.email, p.temporaryPassword);
    expect(s.role).toBe('partner');
    await h.http().get('/admin/console/dashboard').set(h.auth(s.token)).expect(200);
  });

  it('cannot be given a business, and a business cannot be made a partner', async () => {
    const admin = await h.staff('admin');
    await h.http().post('/admin/team').set(h.auth(admin.token)).send({ email: `p-${randomUUID()}@example.test`, fullName: 'Partner Two', role: 'partner', businessId: randomUUID() }).expect(400);
  });

  it('reads the agreed totals, and the answers carry no personal details', async () => {
    const p = await partner();
    for (const route of PARTNER_MAY_READ) {
      const res = await h.http().get(route.replace('GET ', '')).set(h.auth(p.token)).expect(200);
      expect(JSON.stringify(res.body)).not.toMatch(/phone|e-?mail|\bnin\b|licen[cs]e|full_?name|password|token/i);
    }
    // the money overview names the company's own accounts only, never an owner's or a source's
    const money = (await h.http().get('/admin/console/finance').set(h.auth(p.token)).expect(200)).body;
    expect(money.platform.length).toBeGreaterThan(0);
    expect(money.platform.every((a: { code: string }) => a.code.startsWith('platform:'))).toBe(true);
    const full = (await h.http().get('/admin/console/finance').set(h.auth((await h.staff('finance')).token)).expect(200)).body;
    expect(full.platform.some((a: { code: string }) => !a.code.startsWith('platform:'))).toBe(true); // finance still sees everything
  });

  it('is refused on every other route of the real app, and on every route that changes anything', async () => {
    const p = await partner();
    const discovery = h.app.get(DiscoveryService);
    const scanner = new MetadataScanner();
    const reflector = new Reflector();
    const verbs: Record<number, string> = { [RequestMethod.GET]: 'get', [RequestMethod.POST]: 'post', [RequestMethod.PUT]: 'put', [RequestMethod.DELETE]: 'delete', [RequestMethod.PATCH]: 'patch' };
    const reached: string[] = [];
    let tried = 0;
    for (const w of discovery.getControllers()) {
      const proto = w.metatype?.prototype;
      if (!proto) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, w.metatype!) ?? '');
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name];
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined || !verbs[method]) continue;
        const targets = [handler, w.metatype!];
        if (reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) continue;          // no sign-in needed: not a partner matter
        if (reflector.getAllAndOverride<boolean>(SELF_SERVICE, targets)) continue;       // their own sign-in: who am I, choose a password, sign out
        const path = ('/' + [base, String(Reflect.getMetadata(PATH_METADATA, handler) ?? '')].join('/')).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, () => randomUUID());
        const res = await (h.http() as any)[verbs[method]](path).set(h.auth(p.token)).send({});
        tried++;
        if (res.status !== 403) reached.push(`${verbs[method].toUpperCase()} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')} -> ${res.status}`);
      }
    }
    expect(tried).toBeGreaterThan(150); // the sweep really did walk the app
    expect(reached.map((r) => r.split(' -> ')[0]).sort()).toEqual([...PARTNER_MAY_READ].sort());
    // and a route that names no role at all (open to anyone signed in) is closed to a partner too
    await h.http().get('/files/' + randomUUID()).set(h.auth(p.token)).expect(403);
    await h.http().get('/rides/' + randomUUID()).set(h.auth(p.token)).expect(403);
  }, 120_000);

  it('cannot change a thing on a route it may read: only GET is let through', async () => {
    const p = await partner();
    for (const route of PARTNER_MAY_READ) {
      const path = route.replace('GET ', '');
      // there is no such write route (404); and if one is ever added, the sweep above and the guard refuse it (403)
      for (const verb of ['post', 'put', 'patch', 'delete'] as const) {
        const res = await (h.http() as any)[verb](path).set(h.auth(p.token)).send({});
        expect([403, 404]).toContain(res.status);
      }
    }
  });

  it('has every look written to the audit trail, and every refusal too', async () => {
    const p = await partner();
    await h.http().get('/admin/console/revenue').set(h.auth(p.token)).expect(200);
    await h.http().get('/admin/console/drivers').set(h.auth(p.token)).expect(403);
    let rows: any[] = [];
    for (let i = 0; i < 40; i++) {
      rows = (await h.pool.query(`SELECT path, outcome, role FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [p.id])).rows;
      if (rows.some((r) => r.path.includes('revenue')) && rows.some((r) => r.outcome === 'denied')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(rows.find((r) => r.path.includes('revenue'))).toMatchObject({ role: 'partner' });
    expect(rows.find((r) => r.outcome === 'denied')).toBeTruthy();
  });

  it('is signed out at once when switched off or given another role, and a switched-off partner cannot sign in', async () => {
    const p = await partner();
    await h.http().get('/admin/console/dashboard').set(h.auth(p.token)).expect(200);
    await h.http().post(`/admin/team/${p.id}/role`).set(h.auth(p.admin.token)).send({ role: 'support' }).expect(204);
    await h.http().get('/admin/console/dashboard').set(h.auth(p.token)).expect(401);

    const q = await partner();
    await h.http().post(`/admin/team/${q.id}/active`).set(h.auth(q.admin.token)).send({ active: false }).expect(204);
    await h.http().get('/admin/console/dashboard').set(h.auth(q.token)).expect(401);
    await h.http().post('/auth/staff/login').send({ email: q.email, password: q.password }).expect(401);
  });

  it('does not touch support, finance or admin: they keep what they had, and support no longer downloads the full lists of people', async () => {
    const support = await h.staff('support');
    const finance = await h.staff('finance');
    const admin = await h.staff('admin');
    await h.http().get('/admin/support').set(h.auth(support.token)).expect(200);
    await h.http().get('/admin/console/trips').set(h.auth(support.token)).expect(200);
    await h.http().get('/admin/console/revenue').set(h.auth(finance.token)).expect(200);
    for (const csv of ['drivers.csv', 'customers.csv', 'trips.csv']) {
      await h.http().get(`/admin/console/${csv}`).set(h.auth(support.token)).expect(403);
      await h.http().get(`/admin/console/${csv}`).set(h.auth(finance.token)).expect(403);
      await h.http().get(`/admin/console/${csv}`).set(h.auth(admin.token)).expect(200);
    }
    // support still may not manage the team, change fees or settings, or approve money
    await h.http().get('/admin/team').set(h.auth(support.token)).expect(403);
    await h.http().post('/admin/team').set(h.auth(support.token)).send({ email: 'x@example.test', fullName: 'X Y', role: 'admin' }).expect(403);
    await h.http().post('/admin/console/pricing').set(h.auth(support.token)).send({}).expect(403);
    await h.http().post(`/admin/payouts/${randomUUID()}/approve`).set(h.auth(support.token)).expect(403);
    await h.http().post(`/admin/adjustments/${randomUUID()}/approve`).set(h.auth(support.token)).expect(403);
  });
});
