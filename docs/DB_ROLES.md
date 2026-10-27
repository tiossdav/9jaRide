# Database roles: from one superuser to a migrator and an application role

Status: **SQL written, tested on a scratch database, and rehearsed on a copy of production data (section 8) (`jaride_roletest`, a copy of the schema, in the local Docker Postgres). Nothing has been run on production. No credential has been changed.**

Files: [backend/db/roles/01_roles.sql](../backend/db/roles/01_roles.sql), [02_ownership_transfer.sql](../backend/db/roles/02_ownership_transfer.sql), [03_app_grants.sql](../backend/db/roles/03_app_grants.sql).

## 1. Finding: the application runs as a superuser (confirmed)

Read-only query on the live server, 13 Oct 2026:

```
select rolname, rolsuper from pg_roles ...   ->   jaride | t     (the only role)
```
`deploy/hostinger/docker-compose.yml` builds `DATABASE_URL` from `POSTGRES_USER: jaride`, which Docker's Postgres image creates as a superuser. The API, the migrations (`npm run migrate`) and the bootstrap script all connect with it. Consequences: a SQL injection or a bug could `ALTER TABLE ... DISABLE TRIGGER` on the append-only ledger, `TRUNCATE` anything, read the whole server's other databases through extensions, or `COPY ... PROGRAM` to run commands on the database host.

## 2. Target design

| | `jaride_migrator` | `jaride_app` |
|---|---|---|
| Purpose | Runs migrations, bootstrap, grants. Used only by the deploy step, never by the running API. | The running API. |
| Attributes | LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS, connection limit 5 | same, connection limit 60 |
| Database / schema | CONNECT; USAGE and CREATE on schema `public`; **owns** every table, sequence, view and function | CONNECT; USAGE on schema `public`; owns nothing |
| Tables | Everything, by ownership (needed to ALTER them) | Per table, only what the code does (section 4) |
| Sequences | By ownership | USAGE on the sequences of tables it may insert into |
| Functions | By ownership | EXECUTE on only `retire_location_points`, `archive_trip_trail` and `archived_trip_trail` (migration 048, the GPS clean-up and archive); trigger functions run as triggers |
| Never granted | Superuser, CREATE EXTENSION, CREATEROLE, CREATEDB, access to other databases | CREATE/DDL, TRUNCATE, TRIGGER, REFERENCES, ownership, any table not listed in `03_app_grants.sql` |

The migrator is **not** a superuser. What a migration needs that only a superuser could do is done once by an administrator: `CREATE EXTENSION postgis, pgcrypto` (PostGIS is not a "trusted" extension). The existing migrations then still say `CREATE EXTENSION IF NOT EXISTS`, which is a harmless no-op for the migrator (proved by running all 38 migrations plus the proposed 040 as the migrator).

Why the migrator owns the tables (rather than a third NOLOGIN owner role): fewer moving parts. The trade-off is that a leaked migrator password can alter tables, so it exists only in the deploy step's environment, not in the API container.

### Defence in depth against the existing triggers
The database already has append-only triggers on ledger, fares, audit trail, messages, ratings and others. `jaride_app` additionally holds **no UPDATE/DELETE** on those 16 tables, so a bug never reaches the trigger, and it cannot disable a trigger (that needs ownership). Updating a ledger row as the app role returns `permission denied` before the trigger is even consulted.

## 3. What the application actually does to the database (inspection)

* Read every SQL statement in `backend/src` (scan script plus manual review of upserts and locks): only SELECT, INSERT, UPDATE, DELETE. **No DDL, no TRUNCATE, no COPY and no `SET ROLE`** at runtime (searched for them; the full suite also passes, which would have exposed any other need).
* Needs beyond table rights:
  * `SELECT ... FOR UPDATE` requires the UPDATE privilege (this is how `ledger_accounts` rows are locked for balance checks, found by the test run below).
  * `INSERT ... ON CONFLICT DO UPDATE` requires UPDATE (app_config, push_tokens, recordings consent, chat reads, support tickets, fleet vehicles).
  * `bigserial` inserts need USAGE on 13 sequences.
  * `LISTEN ride_status`, `pg_notify` (trigger `announce_ride_status`), `pg_try_advisory_lock` (reconciliation): no privilege needed.
  * Trigger functions run with the caller's rights; they only read tables the app can already read.
  * PostGIS functions are executable by PUBLIC; `spatial_ref_sys` is readable by PUBLIC.
* Tables the app must **not** touch: `schema_migrations`, `driver_payout_accounts` (no code uses it), the legacy and archive tables of the proposed location migration.
* **Final grants:** 62 tables with INSERT, 35 with UPDATE, 7 with DELETE (`application_documents`, `driver_identifiers`, `fleet_vehicle_images`, `home_cards`, `pricing_versions`, `push_tokens`, `setting_versions`), 0 with TRUNCATE, 0 with TRIGGER.
* A guard inside `03_app_grants.sql` stops the deploy with an error if a table exists that is in neither the "rights" list nor the "no access" list, so nobody can add a table and silently leave the app without access (or with too much).

## 4. Test procedure and results (all non-production)

Setup used (reproducible in 5 minutes on your PC):
1. Create a scratch database; migrate it as the superuser exactly as production was built (`DATABASE_URL=postgres://jaride:jaride@127.0.0.1:5432/jaride_roletest npm run migrate`; use 127.0.0.1, because `localhost` on this PC also hits a Windows Postgres on `::1`).
2. `psql -d postgres -v dbname=jaride_roletest -v migrator_pw=... -v app_pw=... -f db/roles/01_roles.sql` (administrator).
3. `psql -d jaride_roletest -f db/roles/02_ownership_transfer.sql` (administrator): this is the production path. Result: 79 objects moved to the migrator; only PostGIS's own 3 objects stayed with the administrator.
4. Applied the proposed 040 migration **as the migrator** (works with no superuser rights).
5. `psql -U jaride_migrator -f db/roles/03_app_grants.sql`.
6. Hostile probes as `jaride_app` — all refused: `CREATE TABLE`, `DROP TABLE users`, `ALTER TABLE ledger_entries DISABLE TRIGGER ALL`, `UPDATE ledger_entries`, `DELETE FROM staff_audit_log`, `TRUNCATE rides`, `SELECT * FROM schema_migrations`, `CREATE EXTENSION`.
7. **Full automated suite with the API running as `jaride_app`**: `INTEGRATION=1 DATABASE_URL=<app role> TEST_OWNER_DATABASE_URL=<migrator> npx jest --runInBand` (the harness change in `backend/src/testing/harness.testing.ts` only adds an owner pool for the tests' own set-up SQL when that variable is set; it changes nothing otherwise).
   * First run: 316 of 358 passed; every failure was one cause, `ledger_accounts` needing UPDATE for `FOR UPDATE`.
   * After granting UPDATE on `ledger_accounts`: **39 of 39 suites, 358 of 358 tests pass**, with no further permission errors in the Postgres log. These suites cover registration, login (OTP, sessions, staff), ride request/dispatch/accept/trip/completion, wallet top-up and debits, Paystack payments and webhooks, payouts, reconciliation, SOS, admin/console actions, fleet, promo codes, chat, recordings, messages and push registration.
   * Caveat: the suites run against a fresh database with the fake Paystack provider and fake SMS; they do not exercise real provider calls or data that already exists in production. Hence the staging rehearsal in section 5.

## 5. Rollout plan for production (needs your approval; do not start before)

Do it as a rehearsal first, then once on production in a quiet period. Every step is reversible until step 7.

1. Take and verify a backup (see [BACKUPS.md](BACKUPS.md)) and write down the current `DATABASE_URL`.
2. **Rehearsal:** restore the latest backup into a scratch database on your PC (the restore drill does this), run steps 2, 3 and 5 of section 4 on it, point a local API at it with the app role, and click through: sign up, sign in, book and complete a ride, top up (Paystack test key), request a payout, admin approvals.
3. On the server, as the administrator (`docker exec ... psql -U jaride`): run `01_roles.sql`, then `02_ownership_transfer.sql`. The old `jaride` superuser keeps working untouched. Ownership changes do not affect the running API.
4. Run `03_app_grants.sql` as `jaride_migrator`.
5. Add `MIGRATION_DATABASE_URL` (migrator) and change `DATABASE_URL` (app) in the server `.env`; change `start:hosted` so migrate and bootstrap use `MIGRATION_DATABASE_URL` and the server uses `DATABASE_URL` (a few lines in `backend/scripts/migrate.ts`, `bootstrap.ts` and `package.json`; not yet changed, so nothing in your testing is affected).
6. Restart the API; watch logs for `permission denied` for 24 hours. The `jaride` superuser remains available for instant rollback: put the old `DATABASE_URL` back and restart.
7. Only after a week without errors: `ALTER ROLE jaride NOLOGIN` (not DROP) or change its password, and remove superuser from the application path. Keep a break-glass superuser for administration, used only by hand.

Rollback at any step before 7: restore the old `DATABASE_URL`. Ownership transfer needs no rollback (the superuser can still do everything).

## 6. How this behaves on a managed provider

* **Current setup (Postgres in Docker on the Hostinger server):** everything above applies as written; you are the administrator.
* **Supabase:** you log in as `postgres`, which is *not* a true superuser but can `CREATE ROLE` (the Supabase docs describe creating custom roles in the SQL editor), `CREATE EXTENSION postgis` and grant privileges. `01_roles.sql` should work with small edits (no `\connect` to the same cluster superuser tricks; run it connected to the `postgres` database; the `ALTER ROLE ... IN DATABASE` lines may need to be removed). PostGIS on Supabase is installed into a schema called `extensions` by default; this repo expects it reachable on the search path, which must be tested. Reserved roles are protected, so `02_ownership_transfer.sql` is not needed on a database you create fresh by running the migrations as `jaride_migrator`. Use the **session-mode pooler or direct connection** for the API (it uses `LISTEN` and session advisory locks, which transaction-mode pooling breaks).
* **Neon:** the first role (created in the console) is a member of `neon_superuser`, not a real superuser; it can create roles and extensions (PostGIS is supported). Creating `jaride_migrator` and `jaride_app` with `01_roles.sql` works the same way. Use the **direct (non-pooled) endpoint** for the API for the same `LISTEN` and advisory-lock reasons, and turn scale-to-zero off (a suspended compute drops `LISTEN` connections).
* Either way: test on the provider's scratch project with the exact scripts before touching production, and expect to adjust the extension schema and the `\connect` line.

## 7. Risks of this change

* A table or operation the tests do not cover can raise `permission denied` in production. Mitigated by the rehearsal, the 24-hour watch, and instant rollback via the old URL.
* A forgotten new table: the guard in `03_app_grants.sql` makes the deploy fail loudly instead of the app failing later.
* Two secrets to manage instead of one. Keep the migrator password out of the API container.
* The bootstrap and `create-staff` scripts must use the migrator URL (they insert into staff and pricing tables; the app role may also do this, but admin scripts should not run with the app credential).

## 8. Rehearsal on a copy of production data (13 Oct 2026; approved by the owner; production untouched)

Method: the latest nightly dump was copied from the server (read-only) and restored into a scratch database in the local Docker Postgres, which was dropped afterwards together with the dump file and the scratch roles.

1. Restore: 0 errors. The copy was at migration **037** (so the working tree's 038 was still pending), 7 users, 7 rides, 24 ledger entries summing to 0, 134 location points, every table owned by the superuser. It also carries extra PostGIS extensions (`tiger_geocoder`, `topology`, `fuzzystrmatch`), which the scripts tolerate.
2. `01_roles.sql` and `02_ownership_transfer.sql`: 79 objects moved to `jaride_migrator`; the 3 PostGIS-owned objects stayed.
3. Pending migration **038 applied by the real runner as the non-superuser migrator**; the proposed **040 applied as the migrator** (134 points copied, counts equal).
4. `03_app_grants.sql` applied as the migrator.
5. The built API (`dist/src/main.js`) started as `jaride_app` against the copy with the test sign-in code, and `ops/rehearsal/smoke.js` ran: **37 of 37 checks passed** (health, `/live`, staff login, 16 console pages, 10 admin lists, rider and driver sign-up with code 0000, `/me`, wallet, driver profile). The Postgres log showed **0 `permission denied`** and the app log **0 errors**.

Not covered by this rehearsal: money-moving paths with real Paystack, ride dispatch end to end (covered by the 358-test suite as the app role), push, and recordings.

Conclusion: the role switch is ready for a maintenance-window rollout whenever you approve it (D6 production step). Before that day, repeat steps 1-5 on a fresh dump, because the data and migration state will have moved on.
