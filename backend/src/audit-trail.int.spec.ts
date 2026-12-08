import { randomUUID } from 'crypto';
import { bootApp } from './testing/harness.testing';

// What the staff audit trail holds: who, in which role, from which client, what was asked (without secrets), what happened, including refusals;
// and that a money or role change is refused when it cannot be recorded.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('staff audit trail', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  const rows = async (staffId: string, wanted: number) => {
    for (let i = 0; i < 40; i++) {
      const { rows: r } = await h.pool.query(`SELECT * FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [staffId]);
      if (r.length >= wanted) return r;
      await new Promise((x) => setTimeout(x, 50));
    }
    return (await h.pool.query(`SELECT * FROM staff_audit_log WHERE staff_id = $1 ORDER BY id`, [staffId])).rows;
  };

  it('records the role, client, request id, target and outcome of a change, and keeps secrets out', async () => {
    const admin = await h.staff('admin');
    const email = `hire-${randomUUID()}@example.test`;
    const res = await h.http().post('/admin/team').set(h.auth(admin.token)).set('User-Agent', 'AuditTest/1.0').set('X-Request-Id', 'req-audit-0001')
      .send({ email, fullName: 'New Hire', role: 'support' }).expect(200);
    expect(res.headers['x-request-id']).toBe('req-audit-0001');
    const r = (await rows(admin.id, 2)).filter((x) => x.path === '/admin/team');
    // a critical action leaves two lines under one request id: the attempt, then the result
    expect(r.map((x) => x.outcome)).toEqual(['attempt', 'ok']);
    expect(r[1]).toMatchObject({ role: 'admin', user_agent: 'AuditTest/1.0', request_id: 'req-audit-0001', status_code: 200, method: 'POST' });
    expect(JSON.stringify(r[1].params)).not.toContain('temporaryPassword');
  });

  it('writes down a team member turned away for their role, and who they are', async () => {
    const support = await h.staff('support');
    await h.http().get('/admin/team').set(h.auth(support.token)).set('User-Agent', 'AuditTest/1.0').expect(403);
    const r = (await rows(support.id, 1)).filter((x) => x.outcome === 'denied');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ role: 'support', status_code: 403, path: '/admin/team', user_agent: 'AuditTest/1.0' });
  });

  it('generates a request id when none is given, and ignores an unsafe one', async () => {
    const a = await h.http().get('/health').set('X-Request-Id', 'bad id with spaces!');
    expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses a money or role change when it cannot be recorded, and changes nothing', async () => {
    const admin = await h.staff('admin');
    const other = await h.staff('support');
    // make every audit insert fail for the next call only
    await h.pool.query(`CREATE OR REPLACE FUNCTION audit_test_block() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'audit blocked for test'; END $$ LANGUAGE plpgsql`);
    await h.pool.query(`CREATE TRIGGER audit_test_block BEFORE INSERT ON staff_audit_log FOR EACH ROW EXECUTE FUNCTION audit_test_block()`);
    try {
      const res = await h.http().post(`/admin/team/${other.id}/role`).set(h.auth(admin.token)).send({ role: 'finance' }).expect(503);
      expect(res.body).toMatchObject({ code: 'audit_unavailable' });
    } finally {
      await h.pool.query(`DROP TRIGGER audit_test_block ON staff_audit_log`);
      await h.pool.query(`DROP FUNCTION audit_test_block()`);
    }
    const role = (await h.pool.query(`SELECT role FROM staff_users WHERE id = $1`, [other.id])).rows[0].role;
    expect(role).toBe('support'); // not changed
  });
});
