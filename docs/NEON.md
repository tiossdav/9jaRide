# Neon: database, files and backups in one place

Decided by the owner on 13 Oct 2026: **Neon PostgreSQL only: the database, the uploaded files (`FILE_STORAGE=db`) and the backup (point-in-time recovery, PITR). No Backblaze, no Cloudinary.** This replaces the Backblaze parts of [PRODUCTION_PLAN.md](PRODUCTION_PLAN.md). The backup scripts in `ops/backup/` stay in the repository, unused, in case you want a second layer later. Nothing here has been done to production.

## 1. What this setup protects, and what it does not (read this first)

| Asset | Protected by | Gap |
|---|---|---|
| Database (money ledger, users, rides, payments, applications) | Neon history window (PITR): restore to any moment within the window | Same vendor as the live database: an account lockout, billing problem or provider-wide failure takes both. Restoring rewinds the *whole* database to that moment, so anything after it (payments Paystack already confirmed) must be re-reconciled |
| Uploaded documents and photos | Neon PITR (they live in the `file_blobs` table) | same as the database |
| **Recordings** (encrypted audio) | **Nothing.** They stay on the server's Docker volume `hostinger_recordings` | Disk failure loses them. They are 90-day evidence, so this is a limited but real loss |
| **`.env` including `RECORDINGS_ENCRYPTION_KEY`, the compose file** | **Nothing off the server.** The compose file is now in git (commit `eecc700`); `.env` is not | Losing `.env` loses the recordings key (all recordings unreadable) and every secret. **Cheap fix with no vendor: copy `/opt/9jaride/deploy/hostinger/.env` into your password manager or an encrypted USB once, and again whenever it changes** |
| Valkey | not needed (rebuilds itself) | none |

Until Neon is live, the server's existing nightly local dump (14 days, same disk) is the only database backup. Do not retire it before Neon's restore has been tested (section 3).

## 2. Neon

### Why it fits and what to configure
Pure Postgres with PostGIS (the project runs **Postgres 18**; the local development database is still 16, see [TESTING.md](../TESTING.md)), history window up to 7 days on the Launch plan ([PRODUCTION_PLAN.md](PRODUCTION_PLAN.md) section 2 has the price comparison; compute is billed per hour at $0.106 per compute unit: 0.25 unit about $19/month, 0.5 about $39, 1 about $77, plus storage at $0.35/GB, verified 13 Oct 2026).

Settings that this application needs (each one is a failure if wrong):
1. **Use the direct (non-pooled) connection string for the API** (`ep-xxxx.region.aws.neon.tech`, not `-pooler`). The pooled endpoint is PgBouncer in transaction mode, which breaks `LISTEN ride_status` (push notifications) and the session advisory locks (payment reconciliation).
2. **Turn scale-to-zero off.** The 5-second dispatch and SOS ticks keep the database busy around the clock anyway, and a suspended compute drops LISTEN connections.
3. **Autoscaling range** 0.25 to 1 unit as a start; this database is 23 MB and uses almost no CPU today.
4. **History retention: set to the maximum your plan allows (7 days on Launch).** This is your only backup window; for a money ledger consider the 30-day Scale plan later.
5. `?sslmode=require` in the connection string (Neon requires TLS).
6. Region: see the latency test below. The server is in Manchester; Frankfurt (`aws-eu-central-1`) was the only European region I could confirm.

### Free-tier trial before any decision (nothing touches production)
Do these three on a free Neon project; all must pass:
1. **Latency from the VPS** (read-only, one-off): from the server run `for i in 1 2 3 4 5; do psql "<direct url>" -c "select 1" -o /dev/null -w ''; done` with `\timing`, or `pg_isready -h <host>`. Under about 5 ms round trip is excellent, up to about 20 ms is tolerable (a payment is ~10 sequential statements, so ~200 ms added), more than that means keep the database on the VPS or pick a nearer region.
2. **App behaviour:** point a local copy of the API at the project as the restricted role and run `npm run test:int` (set `DATABASE_URL` to the app role and `TEST_OWNER_DATABASE_URL` to the migrator, as in [DB_ROLES.md](DB_ROLES.md) section 4). All 358 must pass.
3. **LISTEN stays alive:** leave the API running for an hour with a script that books a test ride; confirm the push listener logs no reconnects (`push listener lost its connection`), or that it reconnects on its own (it does; the listener now also has TCP keep-alive).

Also test the one thing you are relying on: **restore.** In the Neon console create a branch from a point in time 10 minutes ago and check a row you changed since is back to its old value. Write down how long it took.

### Roles on Neon
`backend/db/roles/01_roles.sql` was tested on plain Postgres, not on Neon. On Neon the first role is a member of `neon_superuser` (not a true superuser); it can create roles and `CREATE EXTENSION postgis`. Expect to adjust `01_roles.sql` slightly (remove or change the `\connect` and `ALTER ROLE ... IN DATABASE` lines if Neon objects) and `02_ownership_transfer.sql` is **not needed** on a fresh database: run all migrations as `jaride_migrator` against an empty Neon database, then `03_app_grants.sql`. Rehearse exactly that on the trial project first.

### Cut-over plan (needs your explicit approval later; downtime of minutes at the current size)
1. Final rehearsal: restore the newest server dump into the Neon project, run roles, run the smoke script (`ops/rehearsal/smoke.js`), compare row counts and the ledger sum (must be 0).
2. Schedule a quiet window. Stop the API (`docker compose stop api`).
3. Take a last dump from the server (kept as the rollback), restore it to Neon (`pg_restore --no-owner`, then roles, then grants).
4. Change `DATABASE_URL` (app role, direct endpoint) and `MIGRATION_DATABASE_URL` in the server `.env`; start the API; run the smoke script against production; watch logs for `permission denied` and timeouts.
5. Keep the VPS Postgres container running but unused for at least a week. **Rollback at any point in that week:** stop the API, put the old `DATABASE_URL` back, start. Data written to Neon in the meantime would have to be copied back, so decide within the first day.
6. After a week with a successful PITR test, stop the VPS Postgres (do not delete the volume for another month).
7. The statement timeout (30 s) and pool settings in `infra.module.ts` apply; watch the Neon dashboard for connection counts.

### Costs and risks specific to Neon
* Usage-billed: an unexpected compute scale-up costs more; set the autoscaling maximum.
* Each query pays the network hop (see latency test). The API polls once a second per waiting phone (`rides.service.ts:318`); at hundreds of phones that is a measurable query load on a small compute.
* Personal data of Nigerian users will be stored in the EU by a US company: include it in the privacy notice (cross-border transfer).
* PITR is your only backup (section 1). A mistaken `DELETE` is recoverable inside the window; a compromised vendor account is not.

## 3. Files: inside Neon (decided 13 Oct 2026: no Cloudinary, nothing external)

Uploaded documents and photos (`uploaded_files`: selfies, licences, NIN images, vehicle photos, insurance, PDFs; 8 MB at most each) go into the database table `file_blobs` with `FILE_STORAGE=db`. This already exists and is tested (it is how the Render copy runs). Benefits: one place to protect, **covered by Neon's point-in-time recovery**, private by construction (bytes are only reachable through the API, which checks who is asking), and nothing extra to buy. Costs: database storage at $0.35/GB (today under 1 MB), and every file read goes through the database; fine at this size, revisit if uploads reach many GB.

* `file_blobs` is append-only (a trigger refuses UPDATE and DELETE), so a stored file cannot be changed or purged by a bug. To remove one for a data-protection request you would need a deliberate, audited migration.
* **Existing files** (about 1 MB in the server's `uploads` volume) must be copied in before switching, or old documents will not be found. `npm run files:to-db` (dry run) and `npm run files:to-db -- --go` do this: they only add rows, read each back to compare, and leave the folder untouched as the rollback. Run it against the Neon database after the data restore, with `UPLOAD_DIR` pointing at a copy of the server's uploads folder.
* **Recordings are not included.** They are encrypted audio segments of up to 16 MB each, kept in the `hostinger_recordings` volume, and putting them in Postgres would bloat it and its history. They remain the one thing Neon does not protect (section 1). Decide later between: leave them on the server with a copy of the key, a separate bucket, or Neon's own object storage (it exists in Neon's product list; I have not evaluated it).

## 4. Order of work with these decisions
1. Copy `.env` somewhere safe (section 1), free and immediate.
2. Decide nothing about files: `FILE_STORAGE=db` plus `files:to-db` at cut-over.
3. Neon free project: three trial tests and the restore test.
4. Role switch on Neon (rehearsal already done on a copy of production; repeat on Neon).
5. Cut-over (separate approval), then retire the VPS database after a week.
6. GitHub Actions: push the workflows, set branch protection and the `production` environment (see [CI_CD.md](CI_CD.md)).

## 5. Rehearsal results (13 Oct 2026) and the cut-over runbook

### Rehearsed on a copy of the real production data in Neon (Free project, Postgres 18, Frankfurt)
* `ops/neon/load-data.sh`, run **on the server** (data never passed through a laptop): 65 tables, **every row count matched and the ledger total matched (0 kobo, 24 entries)**; 13 seconds end to end; it refuses a non-empty target.
* `ops/neon/files-to-db.js`: the 12 uploaded files (0.90 MB) copied into `file_blobs` and read back byte for byte, 0 problems.
* The API running as the restricted `jaride_app` login against that copy: 37 of 37 checks, health 200, no errors.
* Push (LISTEN) and the payment-reconciliation lock work on the **direct** endpoint and **fail on the pooled one** (tested side by side).
* Payments integration suite on Neon: passed. HTTP suite: 1 of 47 timed out purely from latency (21 sequential requests over a 220 ms link); not a logic failure. The other suites were not run against Neon.
* Role script, 38 migrations, GPS migration and grants all run as non-superuser logins on Neon.

### Two prerequisites before the real switch
1. **Upgrade the Neon project to the Launch plan** (your decision, a purchase). Free allows 100 compute-hours a month; a database that must stay on needs about 182, so it would be suspended around day 16 of every month, and Free keeps only 6 hours of restore history. On Launch: set the compute range (for example 0.25 to 1), **turn scale-to-zero off**, and set the history window to 7 days.
2. **Deploy the current code to the server first, on the existing database** (your normal commit, push and `update.sh`). It contains the pool error handler (the old code can crash when a managed database drops an idle connection), the migrator and app login split, and the grants step. Verify the app, then switch the database as a separate, small step. Note that the working tree also holds your unreleased work (sign-in code email option, migration 038), which will go out with it.

### The switch (about 10 to 15 minutes, a few seconds to a minute of API downtime)
1. Create the real data: the empty database `jaride` already exists in Neon with roles and extensions. Run `load-data.sh` with its env file (a fresh dump, so recent rides are included) and `files-to-db.js`; both are repeatable and only read production.
2. **Stop the API** (`docker compose stop api`; apps retry), run both steps again for the final delta (the load script refuses a non-empty target, so recreate the empty database first; the rehearsal commands are in this document's history), verify counts.
3. Add to the server `.env`: `NEON_APP_URL`, `NEON_MIGRATOR_URL`, `COMPOSE_FILE=docker-compose.yml:docker-compose.neon.yml` (secrets are written by me over SSH, never printed).
4. `docker compose up -d api`; wait for `/health`; check logs for `permission denied`, timeouts or reconnect loops; read-only checks of counts; you open the admin portal and both apps.
5. Replace the nightly local dump so it dumps Neon instead of the (now stale) local container; keep the old local Postgres container running, unused, for at least a week.

### Rollback
* Within the first hours: delete the `COMPOSE_FILE` line from `.env`, `docker compose up -d api`. The API is back on the old local database in seconds. **Anything written to Neon after the switch is not in the old database**; if the window was long, export it first (a rides, payments and ledger delta is possible but delicate) or accept the loss of the minutes in between.
* Later: PITR restore in the Neon console (Launch: up to 7 days).
* The pre-switch dump stays in `/root/neon-load/` on the server.

### Status: switched on 13 Oct 2026 (done by the owner on the server)
Verified afterwards (read-only): the API runs as `jaride_app` on the Neon **direct** endpoint, database `jaride`, `FILE_STORAGE=db`, 0 restarts, no errors in the logs; Neon holds 66 tables, 12 files in `file_blobs`, 7 users, 7 rides, ledger 24 entries summing to 0, identical to the old database. The old local Postgres container is still running, unused, as the rollback (`cp -p .env.pre-neon .env`, then `docker compose --env-file .env up -d api`). Still to do: a nightly dump of Neon (the existing cron still dumps the old, now stale, local database; note `pg_dump` 16 cannot dump a Postgres 18 server, use a `postgres:18` client image), upgrading from the Free plan, and deploying the newer code (then delete the temporary `command:` line in `docker-compose.neon.yml`).

### Update (13 Oct 2026, later): old database stopped, nightly dump on Neon
* The old local Postgres container `hostinger-postgres-1` is **stopped** and its restart policy set to `no`; its data volume `hostinger_pgdata` is kept untouched. `docker-compose.neon.yml` now removes the API's dependency on it, so `update.sh` will not start it again.
* The nightly cron now runs `/usr/local/sbin/9jaride-neon-dump` (`ops/neon/nightly-dump.sh`) at 02:30 UTC: a Postgres 18 client dumps Neon to `/root/db-backups/neon-DATE.dump`, checks size and that the ledger is present, keeps 14 days, logs to `/var/log/9jaride-neon-dump.log`. First run on the server: 13 seconds, 1.2 MB. The old cron line is commented out, not deleted. Set `HEALTHCHECK_URL` in the cron environment to be alerted when it fails or stops running.
* Going back to the old database is now a deliberate act: `docker start hostinger-postgres-1`, `cp -p .env.pre-neon .env`, `docker compose --env-file .env up -d api`. It holds data only up to the moment of the switch.

### Rights on new tables (added 20 Oct 2026)
The API connects to Neon as the restricted `jaride_app` login; migrations run as the migrator login and create tables the app login cannot use until they are
granted. `9jaride-deploy deploy ... --with-migrations` now applies the grants (`npm run grants`, from `backend/db/roles/03_app_grants.sql`) straight after the
migrations, and `9jaride-deploy grants` does only that step by hand (safe to repeat, changes no data). Why it matters: `/health` reads very little, so a release can pass
the health check while a feature that uses a new table fails with `permission denied`. **A release that added tables (migration 043, `application_drafts`, is the latest
released one to do so; 044, `identity_checks`, is next) and was deployed without this step needs `9jaride-deploy grants` once.** Check in the Neon SQL editor, which changes nothing:
`select has_table_privilege('jaride_app', 'public.application_drafts', 'INSERT');` must return `true`. See [RELEASE_AND_ROLLBACK.md](RELEASE_AND_ROLLBACK.md).

### Correction (13 Oct 2026)
Section 1 says the recordings key is at stake. In fact **recording is currently switched off in production**: `RECORDINGS_ENCRYPTION_KEY` is empty on the server, so no recordings exist to lose. The warning applies from the day you generate and set that key; at that point back up `.env` and decide where encrypted recordings live.
