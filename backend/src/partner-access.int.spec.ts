import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { IS_PUBLIC, ROLES, SELF_SERVICE } from './auth/auth.types';
import { bootApp } from './testing/harness.testing';

// The business partner: a look-only team member who may read what an admin may read, and change nothing. They sign in the same way as anyone else on the team,
// and the server (not the screen) refuses everything else. The sweeps below try EVERY route of the real app as a partner, so a route added later cannot be
// open to them by accident.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

/** Pages a partner must be able to read: the lists and summaries an admin sees. */
const PARTNER_READS = [
  '/admin/console/dashboard', '/admin/console/trips/overview', '/admin/console/trips', '/admin/console/drivers', '/admin/console/customers',
  '/admin/console/vehicles', '/admin/console/revenue', '/admin/console/finance', '/admin/console/ledger', '/admin/console/activity', '/admin/team',
  '/admin/support', '/admin/driver-applications', '/admin/payouts', '/admin/stakeholders', '/admin/settings/revenue', '/admin/asset-types',
  '/admin/console/revenue/summary', '/admin/console/revenue/days', '/admin/console/wallet/transactions', '/admin/console/reconciliation/days', '/admin/console/payouts/summary?kind=driver',
];
/** Routes that an admin reads and a partner must NOT: a person's private details, documents, recordings, trails and full exports. */
const PARTNER_NEVER = [
  `/admin/console/people/${randomUUID()}`, `/admin/driver-applications/${randomUUID()}`, `/admin/riders/${randomUUID()}/kyc`, `/files/${randomUUID()}`,
  `/admin/console/trips/${randomUUID()}/trail`, '/admin/console/drivers.csv', '/admin/console/customers.csv', '/admin/console/trips.csv', '/admin/console/activity.csv',
  '/admin/recordings', `/admin/recordings/${randomUUID()}/audio`, `/rides/${randomUUID()}`,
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

  it('reads every page an admin reads, and the lists show names but never a bank account number in full', async () => {
    const p = await partner();
    for (const route of PARTNER_READS) {
      const res = await h.http().get(route).set(h.auth(p.token));
      expect([route, res.status]).toEqual([route, 200]);
    }
    const payouts = (await h.http().get('/admin/payouts').set(h.auth(p.token)).expect(200)).body as { accountNumber?: string }[];
    expect(payouts.every((r) => !r.accountNumber || /^\*{6}\d{4}$/.test(r.accountNumber))).toBe(true);
  });

  it('is refused the private details, documents, recordings, trails and exports an admin can open', async () => {
    const p = await partner();
    const admin = await h.staff('admin');
    for (const route of PARTNER_NEVER) {
      expect([route, (await h.http().get(route).set(h.auth(p.token))).status]).toEqual([route, 403]);
    }
    // and an admin is not refused them: the difference is the role, not a broken route
    expect((await h.http().get('/admin/console/drivers.csv').set(h.auth(admin.token))).status).toBe(200);
  });

  it('cannot change anything: every route that creates, edits, deletes, approves or pays is refused, whichever it is', async () => {
    const p = await partner();
    const discovery = h.app.get(DiscoveryService);
    const scanner = new MetadataScanner();
    const reflector = new Reflector();
    const verbs: Record<number, string> = { [RequestMethod.POST]: 'post', [RequestMethod.PUT]: 'put', [RequestMethod.DELETE]: 'delete', [RequestMethod.PATCH]: 'patch' };
    const reached: string[] = [];
    let tried = 0;
    for (const w of discovery.getControllers()) {
      const proto = w.metatype?.prototype;
      if (!proto) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, w.metatype!) ?? '');
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name];
        const method = Reflect.getMetadata(METHOD_METADATA, handler);
        if (method === undefined || !verbs[method]) continue;                        // reading is covered by the tests above and below
        const targets = [handler, w.metatype!];
        if (reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) continue;          // no sign-in needed: not a partner matter
        if (reflector.getAllAndOverride<boolean>(SELF_SERVICE, targets)) continue;       // their own sign-in: who am I, choose a password, sign out
        const path = ('/' + [base, String(Reflect.getMetadata(PATH_METADATA, handler) ?? '')].join('/')).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, () => randomUUID());
        const res = await (h.http() as any)[verbs[method]](path).set(h.auth(p.token)).send({});
        tried++;
        if (res.status !== 403) reached.push(`${verbs[method].toUpperCase()} ${path} -> ${res.status}`);
      }
    }
    expect(tried).toBeGreaterThan(100); // the sweep really did walk the app's write routes
    expect(reached).toEqual([]);
  }, 120_000);

  it('is refused every route that names no role (open to anyone signed in), and the only reads it gets are admin reads', async () => {
    const p = await partner();
    const discovery = h.app.get(DiscoveryService);
    const scanner = new MetadataScanner();
    const reflector = new Reflector();
    const wrong: string[] = [];
    for (const w of discovery.getControllers()) {
      const proto = w.metatype?.prototype;
      if (!proto) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, w.metatype!) ?? '');
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name];
        if (Reflect.getMetadata(METHOD_METADATA, handler) !== RequestMethod.GET) continue;
        const targets = [handler, w.metatype!];
        if (reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) || reflector.getAllAndOverride<boolean>(SELF_SERVICE, targets)) continue;
        const roles = reflector.getAllAndOverride<string[]>(ROLES, targets);
        if (roles?.includes('admin')) continue; // an admin read: allowed, or refused by name above
        const path = ('/' + [base, String(Reflect.getMetadata(PATH_METADATA, handler) ?? '')].join('/')).replace(/\/+/g, '/').replace(/\/$/, '').replace(/:[A-Za-z]+/g, () => randomUUID());
        const res = await h.http().get(path).set(h.auth(p.token));
        if (res.status !== 403) wrong.push(`GET ${path} -> ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 120_000);

  it('does not fill the activity log with reads, but does record a refused attempt to change something', async () => {
    const p = await partner();
    await h.http().get('/admin/console/revenue').set(h.auth(p.token)).expect(200);
    await h.http().get('/admin/console/drivers').set(h.auth(p.token)).expect(200);
    await h.http().post('/admin/team').set(h.auth(p.token)).send({}).expect(403);
    let rows: any[] = [];
    for (let i = 0; i < 40; i++) {
      rows = (await h.pool.query(`SELECT method, path, outcome FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [p.id])).rows;
      if (rows.some((r) => r.outcome === 'denied')) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(rows.filter((r) => r.method === 'GET' && r.outcome === 'ok')).toEqual([]);   // looking at a page is not an event
    expect(rows.find((r) => r.outcome === 'denied')).toMatchObject({ method: 'POST' });  // trying to change something is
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

  it('every address the admin pages ask for loads for a partner, except the few the screens hide from them', async () => {
    const p = await partner();
    // addresses a partner is refused on purpose; the portal does not offer them (links to a person or application are plain text, exports and the GPS trail are hidden)
    const HIDDEN = ['/admin/console/activity.csv', '/admin/console/customers.csv', '/admin/console/drivers.csv', '/admin/console/trips.csv', '/admin/console/people/:id', '/admin/console/people/:id/ratings', '/admin/console/people/:id/referrals',
      '/admin/driver-applications/:id', '/admin/console/trips/:id/trail', '/admin/recordings', '/admin/recordings/:id/audio', '/admin/riders/:id/kyc'];
    const dir = path.resolve(__dirname, '../../admin/src/pages');
    const refused: string[] = [];
    let asked = 0;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.tsx') && !x.includes('.test.'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      const found = new Set<string>();
      for (const m of src.matchAll(/[`'"](\/(?:admin|fleet|maps|me)[^`'"\s]*)[`'"]/g)) found.add(m[1].replace(/\$\{[^}]*\}/g, randomUUID()).split('?')[0]);
      for (const address of found) {
        const res = await h.http().get(address).set(h.auth(p.token));
        asked++;
        const name = address.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id');
        if (res.status === 403 && !HIDDEN.includes(name)) refused.push(`${f}: ${name}`);
      }
    }
    expect(asked).toBeGreaterThan(100);
    expect(refused).toEqual([]);
  }, 120_000);
});
