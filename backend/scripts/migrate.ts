import "dotenv/config";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { Client } from "pg";

// Minimal forward-only migration runner: applies db/migrations/*.sql in name order, once each.
async function main() {
  // The migrator login (MIGRATION_DATABASE_URL) owns the tables; the running API uses a restricted login (DATABASE_URL), see docs/DB_ROLES.md.
  const connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add it to backend/.env or the process environment.",
    );
  }
  const client = new Client({ connectionString });
  await client.connect();
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  // One runner at a time: a second instance starting together waits here, then finds everything already applied.
  await client.query("SELECT pg_advisory_lock(727001)");
  const dir = join(__dirname, "..", "db", "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const done = await client.query(
      "SELECT 1 FROM schema_migrations WHERE name = $1",
      [file],
    );
    if (done.rowCount) continue;
    console.log(`applying ${file}`);
    await client.query("BEGIN");
    try {
      await client.query(readFileSync(join(dir, file), "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
        file,
      ]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
  }
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
