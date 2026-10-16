import 'dotenv/config';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Client } from 'pg';

const PSQL_META = String.fromCharCode(92); // a backslash: psql-only commands such as \set start with it

/**
 * Applies db/roles/03_app_grants.sql: gives the restricted application login exactly the rights it needs on the tables the
 * migrator owns, and stops with an error if a table has not been classified (see that file). Run after the migrations, on every
 * start, with the MIGRATOR login. Does nothing on a database that has no `jaride_app` role (a plain single-login setup).
 */
async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('MIGRATION_DATABASE_URL (or DATABASE_URL) is not set');
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    if (!(await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'jaride_app'`)).rowCount) {
      console.log('no jaride_app role on this database: grants skipped');
      return;
    }
    // the file is also used with psql, so drop psql-only lines such as \set
    const sql = readFileSync(join(process.cwd(), 'db', 'roles', '03_app_grants.sql'), 'utf8').split(/\r?\n/).filter((l) => !l.startsWith(PSQL_META)).join('\n');
    await db.query(sql);
    console.log('application grants applied');
  } finally {
    await db.end();
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
