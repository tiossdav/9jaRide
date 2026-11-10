import { randomUUID } from 'crypto';
import { bootApp } from './testing/harness.testing';

// The two lookups that used to read a whole table (migration 058). A table this small is always scanned in full by the planner, so the check turns sequential scans
// off for the one question and looks at the plan: the index has to be there, and has to fit the question the code really asks (its column order and its WHERE).
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('indexes for the busiest lookups', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ otpMode: 'test' }); }, 60_000);
  afterAll(() => h.close());

  const planOf = async (sql: string): Promise<string> => {
    const c = await h.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL enable_seqscan = off');
      const r = await c.query(`EXPLAIN ${sql}`);
      await c.query('ROLLBACK');
      return r.rows.map((x) => x['QUERY PLAN'] as string).join('\n');
    } finally { c.release(); }
  };

  it("a ride's latest status change is found through its index, not by reading every row", async () => {
    // the question rides.service and tracking.service ask
    const plan = await planOf(`SELECT created_at FROM ride_status_history WHERE ride_id = '${randomUUID()}' AND to_status = 'IN_TRANSIT' ORDER BY id DESC LIMIT 1`);
    expect(plan).toContain('ride_status_history_ride');
  });

  it("a wallet's money on hold is added up through the small index of active holds", async () => {
    // the question the wallet read asks (ledger.service)
    const plan = await planOf(`SELECT COALESCE(SUM(h.amount_kobo), 0) FROM wallet_holds h WHERE h.account_id = '${randomUUID()}' AND h.status = 'ACTIVE'`);
    expect(plan).toContain('wallet_holds_active');
  });
});
