import 'dotenv/config';
import Redis from 'ioredis';
import { Client } from 'pg';

/**
 * ERASES THE LIVE DATA, for good: every rider and driver and everything they did (rides, wallets and the whole ledger, applications and their
 * documents and photos, messages, support, promo codes, fleet businesses and vehicles, sessions, the audit trail), and every staff login except the one
 * you name. There is no undo: take a Neon backup branch first unless you have decided you do not need one.
 *
 * It KEEPS the system's own set-up, which is configuration and not data: the database structure and its migration record, the car categories, the
 * prices (pricing_versions), the revenue, cancellation, service-area and vehicle-savings rules (setting_versions), the app settings, the vehicle
 * arrangements and the platform's own ledger accounts.
 *
 * Run it on the server with the MIGRATOR login (the application login is not allowed to empty tables):
 *   KEEP_STAFF=you@example.com npm run reset:production-data -- --dry-run
 *   KEEP_STAFF=you@example.com npm run reset:production-data -- --erase-production=<database host>
 * The first only counts what would go. The second needs the database host name typed after the equals sign, so it can only be run on purpose and
 * only against the database you meant. It stops, touching nothing, if the staff login you name does not exist (so you cannot lock yourself out).
 */
const KEEP_TABLES = new Set([
  'schema_migrations', 'spatial_ref_sys', 'vehicle_arrangements', 'asset_types', 'pricing_versions', 'setting_versions', 'app_config', 'ledger_accounts', 'staff_users',
]);

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const host = new URL(url).hostname;
  const keep = (process.env.KEEP_STAFF ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (keep.length === 0) throw new Error('Say which staff login to keep: KEEP_STAFF=you@example.com');
  const dry = process.argv.includes('--dry-run');
  const typed = process.argv.find((a) => a.startsWith('--erase-production='))?.split('=')[1];
  if (!dry && typed !== host) {
    console.log(`This ERASES the data in the database at "${host}". Nothing was changed.\nTo go ahead, run again with:  --erase-production=${host}\nTo only see what would be erased:  --dry-run`);
    process.exit(1);
  }

  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const present = (await db.query(`SELECT lower(email) AS email FROM staff_users WHERE lower(email) = ANY($1::text[])`, [keep])).rows.map((r) => r.email as string);
    const missing = keep.filter((e) => !present.includes(e));
    if (missing.length) throw new Error(`No staff login with the email ${missing.join(', ')}: nothing was changed. Check the spelling, so you are not locked out.`);

    const tables: string[] = (await db.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).rows.map((r) => r.tablename);
    const wipe = tables.filter((t) => !KEEP_TABLES.has(t));
    const counts: [string, number][] = [];
    for (const t of wipe) counts.push([t, Number((await db.query(`SELECT count(*)::bigint AS n FROM "${t}"`)).rows[0].n)]);
    const withRows = counts.filter(([, n]) => n > 0);
    console.log(`Database host: ${host}`);
    console.log(`Staff logins kept: ${keep.join(', ')}  (${(await db.query(`SELECT count(*)::int AS n FROM staff_users`)).rows[0].n - keep.length} other staff logins go)`);
    console.log(`Tables to empty: ${wipe.length}, of which ${withRows.length} hold rows:`);
    for (const [t, n] of withRows) console.log(`  ${t}: ${n}`);
    console.log(`Wallet accounts that go: ${(await db.query(`SELECT count(*)::int AS n FROM ledger_accounts WHERE code NOT LIKE 'platform:%'`)).rows[0].n}`);
    if (dry) { console.log('\nDry run: nothing was changed.'); return; }

    await db.query('BEGIN');
    // TRUNCATE leaves the row-level triggers that make the ledger and the audit log read-only alone, and takes every emptied table in one statement
    // so the links between them do not get in the way. The few kept tables that point at emptied ones are cleaned first.
    await db.query(`DELETE FROM staff_users WHERE lower(email) <> ALL($1::text[])`, [keep]);
    // (a failed statement would spoil the whole transaction, so the optional business link is only touched if the column exists)
    const hasBusiness = (await db.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'staff_users' AND column_name = 'business_id'`)).rowCount;
    await db.query(`UPDATE staff_users SET ${hasBusiness ? 'business_id = NULL, ' : ''}failed_logins = 0, locked_until = NULL`);
    await db.query(`TRUNCATE ${wipe.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`);
    const accounts = await db.query(`DELETE FROM ledger_accounts WHERE code NOT LIKE 'platform:%'`);
    await db.query('COMMIT');
    console.log(`\nErased. ${wipe.length} tables emptied, ${accounts.rowCount} wallet accounts removed. Kept staff: ${keep.join(', ')}.`);
  } catch (e) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    await db.end();
  }

  // live positions, ride offers, rate limits and "suspended" markers are not data worth keeping either: nobody they belong to exists now
  if (!dry && process.env.REDIS_URL) {
    const r = new Redis(process.env.REDIS_URL);
    try { await r.flushdb(); console.log('The cache (live positions, offers, limits) was emptied too.'); } finally { r.disconnect(); }
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
