# Production hardening plan

> **Partly superseded (13 Oct 2026): the database provider and file storage were decided, and the database was switched to Neon. Read [NEON.md](NEON.md) for what is current.** Sections 2 (Supabase or Neon) and 3 (object storage, including Backblaze B2) record the options that were weighed; the owner chose Neon only, with no Backblaze and no Cloudinary, and uploaded files are kept in the database (`FILE_STORAGE=db`). The findings, risks and test plans in the other sections still stand, but their status column is out of date: see [CI_CD.md](CI_CD.md), [RELEASE_AND_ROLLBACK.md](RELEASE_AND_ROLLBACK.md) and [ENVIRONMENTS_PLAN.md](ENVIRONMENTS_PLAN.md) for what has been done since.

Prepared 13 Oct 2026. **Nothing here had been applied to production when this was written.** No credential was changed, no migration was run on the live database, no infrastructure was bought. The only contact with the live server was read-only inspection (resource use, role list, row counts, nginx config, file listings, masked IP values).

Companion documents: [BACKUPS.md](BACKUPS.md), [DB_ROLES.md](DB_ROLES.md), [DB_MIGRATION_LOCATION_POINTS.md](DB_MIGRATION_LOCATION_POINTS.md), [CI_CD.md](CI_CD.md).

## 1. Confirmed findings

| # | Finding | Evidence | Status |
|---|---|---|---|
| F1 | API, migrations and bootstrap run as the Postgres **superuser** `jaride`, the only role in the cluster | live `pg_roles`; `deploy/hostinger/docker-compose.yml` `POSTGRES_USER`; `backend/scripts/migrate.ts` | SQL + tests ready, [DB_ROLES.md](DB_ROLES.md) |
| F2 | Backups: nightly local dump, 14 days, same disk, unencrypted. **Uploads, recordings, `.env` (which holds the recordings key), compose file and nginx config are not backed up.** No alerting, never restore-tested | server crontab and `/root/db-backups`; volumes `hostinger_uploads`, `hostinger_recordings` | scripts + tests ready, [BACKUPS.md](BACKUPS.md) |
| F3 | `driver_location_points` is never purged (134 rows today; grows with every trip ping) | `backend/db/migrations/006_scheduled_and_location.sql`; no DELETE anywhere | migration drafted and rehearsed, not applied |
| F4 | ~~The test sign-in code is live~~ **Resolved:** the compose file *defaults* to `OTP_MODE=test`, but the server's `.env` overrides it: production runs `OTP_MODE=live` with `OTP_ALLOW_TEST_IN_PRODUCTION=false` and a Termii key set (checked 13 Oct 2026, variable names and values only for these flags). Still worth changing the compose defaults to live so a missing `.env` line cannot reopen it | `deploy/hostinger/docker-compose.yml`, live container environment | repo default still unsafe (small fix) |
| F5 | Deployment is `git reset --hard` + build on the server; no CI, no tests gate, no versions, no rollback; `deploy/` is excluded from git so the only copy of production compose is on the server | `/opt/9jaride/update.sh`, `.git/info/exclude`, no `.github/` | pipeline drafted, [CI_CD.md](CI_CD.md) |
| F6 | **Proxy trust is correct as it is.** One reverse proxy: nginx. `TRUST_PROXY=1` is right; setting `2` would be a bug | section 9 | no change |
| F7 | The server is lightly loaded: 2 vCPU (AMD EPYC), 8 GB RAM, load 0.05, API 60 MB / 0.14% CPU, Postgres 99 MB, Valkey 17 MB, DB 23 MB, disk 37% of 97 GB, VPS in **Manchester, UK** | read-only `docker stats`, `free`, `df`, `ipinfo` | measured |
| F8 | The server's compose file differs from the repo's copy (the live one has a `/recordings` volume and `RECORDINGS_*` settings; the repo copy does not). The repo copy is stale | `docker inspect hostinger-api-1`, repo `deploy/hostinger/docker-compose.yml` | to reconcile (D8) |
| F9 | There are **no WebSockets** in the code. Real-time behaviour is long-polling plus FCM push. `dispatch.types.ts` mentions WebSockets only in a comment | `grep` for gateway/socket.io/EventSource: none | informs section 6 |
| F10 | Background jobs are already claim-based, so most are safe on several instances: dispatch sweeper (Redis lock), scheduled rides (`FOR UPDATE SKIP LOCKED`), payouts (`SKIP LOCKED`), reconciliation (advisory lock), SOS escalation (`UPDATE ... WHERE escalated_at IS NULL`), message retries (atomic claim). My earlier "unverified" flag on these was too cautious | `backend/src/*/*.worker.ts`, module files | one real gap closed (NIN, below) |

### Small code fixes already made (low risk, in your working tree, not committed)
Typechecked; 156 of 156 unit tests pass, and the full integration suite (358 of 358) ran with these changes in place (against the scratch database, as the restricted role). Run `npm run test:int` once on your normal test database before committing.

* `backend/src/common/infra.module.ts`: pool connect/idle/statement timeouts, keep-alive, error handler (env-tunable; default statement timeout 30 s: raise `PG_STATEMENT_TIMEOUT_MS` if a report is cut off).
* `backend/scripts/migrate.ts`: advisory lock so two starting instances cannot race.
* `backend/src/common/health.controller.ts`: new `GET /live` (no store access); `/health` unchanged.
* `backend/src/push/push.service.ts`: Redis `SET NX` de-duplicates ride pushes across instances.
* `backend/src/nin/nin.service.ts`: advisory lock on the 60-second recheck.
* `backend/src/testing/harness.testing.ts`: optional `TEST_OWNER_DATABASE_URL` so the suite can run against the restricted role; no effect when unset.

## 2. Database provider decision (Supabase vs Neon)

**Recommendation: do not move now. If and when you move to a managed Postgres, choose Neon (Launch plan), after passing a one-day trial of three tests (below). Until then keep Postgres on the VPS and make it safe with backups, restricted roles and, later, WAL archiving.**

Why not now: Postgres uses about 100 MB of RAM and no CPU; nothing about the workload needs a managed database. The real risks (F1, F2, F3) are fixed without moving. Moving adds a network hop on every query: the VPS is in Manchester, and the code is chatty (a ledger transaction is many sequential statements; ride-status long-polls run a query every second per waiting phone, `rides.service.ts:318`). A database 15-20 ms away turns a 10-statement payment into 150-200 ms of pure latency, and many small polls into real load. A managed database only makes sense together with the second backend, or if you do not want to operate Postgres yourself.

### Comparison against this repository (prices from the vendors' pages on 13 Oct 2026; regions and limits to confirm in each dashboard before buying)

| | Supabase (Pro) | Neon (Launch) |
|---|---|---|
| Schema compatibility | Postgres 16 + PostGIS. Extensions install into schema `extensions` by default (this repo expects PostGIS on the default search path: must be tested). Unused extras (Auth, Storage, REST) add surface | Postgres 16 + PostGIS ("included"). Plain Postgres |
| Features this app needs | `LISTEN/NOTIFY` (push), session advisory locks (reconciliation), multi-statement transactions with `FOR UPDATE`. **Needs session-mode pooler or direct connection** | Same needs. **Needs the direct (non-pooled) endpoint**; the pooled endpoint is PgBouncer in transaction mode and breaks them. **Scale-to-zero must be off** (a suspended compute drops LISTEN) |
| Connection pooling | Included (pooler connections 200/400/600 for Micro/Small/Medium) | Included on all plans (limits not verified) |
| Backups / recovery | Daily backups, **7 days on Pro**. Point-in-time recovery is an **add-on at $100/month per 7 days** | History window **up to 7 days on Launch** (30 on Scale), billed through storage; restore to any moment; **branching** (copy-on-write copy of the database at a point in time) makes restore drills and staging nearly free |
| Availability | Single primary on Pro; read replicas / HA cost extra. SLA not verified | Compute restarts automatically; HA options not verified |
| Security | Roles and TLS standard; project API keys and RLS machinery you will not use. Reserved roles limit `CREATE ROLE` tricks | Roles via console/API; the first role is not a superuser; TLS standard |
| Region | **No African region found; the list I could read did not include London.** Frankfurt exists | **No African region found; Frankfurt (eu-central-1) confirmed, London not found.** São Paulo and Tel Aviv exist |
| Monthly cost for this workload | **About $25 (Pro, includes a $10 compute credit covering Micro) to about $30 (with Small compute); $130 with PITR** | Compute at $0.106 per CU-hour, always on: **0.25 CU about $19, 0.5 CU about $39, 1 CU about $77**, plus storage $0.35/GB (this database: pennies); PITR window included in that pricing |

Reasons for Neon: a money ledger wants point-in-time recovery, and Neon's is included where Supabase's costs four times the base plan; branching gives you disposable copies for the restore drill and for rehearsing the role and partition migrations; pure Postgres without the Supabase platform extras this app does not use. Trade-offs: usage-based cost is less predictable than a flat $25; the pooled endpoint is a trap for this code; compute is shared infrastructure of a smaller vendor; the 24/7 dispatch ticks keep the database permanently busy so scale-to-zero savings do not apply.

Why Supabase could still win: a predictable flat bill, a bigger ecosystem, and a London region if it exists (verify). If the Manchester-to-database latency test fails for Neon and passes for Supabase, choose Supabase.

**Trial before any purchase (free tiers are enough):** (1) from the VPS, measure round-trip time to the provider's nearest region with `psql -c "select 1"` in a loop: acceptable is under about 5 ms same-city, tolerable only up to about 20 ms; (2) run the full integration suite against a provider branch/project with the app role; (3) confirm `LISTEN ride_status` stays connected over an hour and `pg_try_advisory_lock` works on the direct endpoint. Failing any of these rules the provider out.

Migrating production later (do not do now): restore a backup to the provider, run the restore-drill checks, rehearse the cut-over twice, then stop the API, take a final dump, restore, switch `DATABASE_URL`, start, reconcile. Downtime of minutes at current size.

## 3. Object storage (uploads and recordings)

**Inspected:** `backend/src/files/files.service.ts` (`FILE_STORAGE` = `db` or local `UPLOAD_DIR`; documents and photos up to 8 MB, content-sniffed, served only through the authenticated API), `backend/src/recordings/recordings.storage.ts` (AES-256-GCM encrypted files in `RECORDINGS_DIR`; keys generated by the server; decrypted only by the audited admin endpoint; the interface already says "swap this class for an object-storage one"). Live: uploads 948 KB, in Docker volume `hostinger_uploads`; recordings in `hostinger_recordings`.

**Is it needed now? No.** With one API instance, local volumes work, and they are now covered by the backups. It becomes necessary only when a second backend must read files the first wrote. Two cheap interim options if you want shared storage sooner: `FILE_STORAGE=db` for uploads (already implemented, used on Render; the files are small, are then included in database backups and point-in-time recovery, and nothing else changes), and keep recordings on one backend or a shared volume until the later stage.

**When it is needed:** add an S3-compatible implementation of `FileStorage` and `RecordingStorage` (about 80 lines each, using the existing interface; `get`/`put`/`destroy`). Access control: a **private** bucket, one application key limited to that bucket, **never public URLs and no presigned links to the browser**: the API keeps streaming after its own authorization checks, as now. Recordings are already ciphertext before upload (so even bucket access reveals nothing without `RECORDINGS_ENCRYPTION_KEY`); uploaded documents (IDs, licences, NIN photos) are not, so enable provider server-side encryption and consider app-level encryption with the same AES-GCM helper. Migration: copy each stored object with the same key, verify size/hash, switch the setting, keep the old volume for a rollback window.

**Providers:** Backblaze B2 (verified: from $6.95/TB-month, 10 GB free, free egress up to 3x stored data, S3 API; chosen for backups too, one vendor to manage), Cloudflare R2 and Wasabi and DigitalOcean Spaces and AWS S3 are all S3-compatible and drop in via configuration (their current prices and minimum charges were **not** re-verified; check before choosing). Data protection angle: personal documents of Nigerian users stored with a foreign provider are a cross-border transfer; include this in the privacy review.

## 4. (Roles, backups, GPS retention): see the companion documents

Summary of results so far (all on scratch databases):
* Roles: migrator and app role created; migrations 001-038 and the draft 040 run as the non-superuser migrator; the app role cannot create, drop, truncate, alter triggers, edit the ledger or read `schema_migrations`; **39 of 39 suites, 358 of 358 tests pass with the API running as the app role.**
* GPS: 140 rows migrated with zero differences; upsert, default partition, month creation with stray rows, retention drop and flagged-trip archiving all behave; rollback and re-apply rehearsed.
* Backups: see [BACKUPS.md](BACKUPS.md), "Test results".

## 5. Redis / Valkey: what needs it, and what it would solve

**It is necessary today, and already running.** The architecture states a strict split ("Redis holds only live positions, locks and short-lived offers", `backend/src/dispatch/dispatch.types.ts`). Exactly which components depend on it:

| Component (file) | What it keeps in Valkey | Why not Postgres | If Valkey were empty |
|---|---|---|---|
| Driver geo index (`dispatch.service.ts:198`, key `drivers:geo:<category>`, `GEOSEARCH`) | positions of online drivers | updated every 10 s by every driver; nearest-driver search | nobody can be matched until drivers ping again (within about 45 s) |
| Driver online state (`driver:<id>:state`, TTL 45 s) | online/on-trip flag that expires by itself | expiry for free | drivers appear offline, then back after next ping |
| Offers (`ride:<id>:offer`, `driver:<id>:offer`, 15 s) and the driver's long-poll (`rides.service.ts:330` reads it twice a second) | the one open offer | very short-lived | open offers vanish; the search window re-offers |
| Locks (`lock:ride:<id>:accept`, `:advance`, `lock:dispatch:sweeper`) | prevents two drivers accepting one ride and two workers advancing it | atomic `SET NX` with expiry | what happens when Valkey is down mid-accept was not tested; treat Valkey as required for dispatch |
| Driver-on-ride marker (`driver:<id>:ride`, `rides/location.service.ts`) | keeps a driver on a trip from being re-matched when signal returns | | a driver with weak signal could be offered rides mid-trip |
| Suspended-user flag (`auth.guard.ts:32`) | instant blocking of a suspended account | fast check on every request | suspended users pass until the database is consulted |
| Chat send limit (`chat.service.ts:93`, `INCR` + expiry) | 30 messages per minute | | limit resets |
| Live map for staff (`console.service.ts:33`, `SCAN driver:*:state`) | reads online drivers | | map empty for a minute |
| Device lock for a driver's phone (`location.service.ts`) | one phone per driver | | |
| Health check (`health.controller.ts`) | ping | | `/health` fails |

So **no money or durable record lives only in Valkey**: all of it is rebuilt by driver pings within a minute, which is why `appendonly yes` plus the 8 GB server is plenty and **it is not backed up** ([BACKUPS.md](BACKUPS.md)).

**What it would solve if changed:** nothing today. Valkey is not a performance or reliability problem (17 MB, 0.2% CPU), it is not exposed outside Docker, and it is already multi-instance ready (that is what the locks are for). Specific cases that would justify work:

1. **A second backend:** both backends must share **one** Valkey. Then it needs a password and a private network path or TLS. Putting it on VPS1 makes VPS2 depend on VPS1; surviving VPS1 failing needs a Valkey that is independent of both (managed Valkey, or a third small node). That is the only concrete case for managed Valkey, and it belongs to stage 3 of the plan.
2. **Chat wake-ups across instances:** `chat.service.ts:22` keeps waiting requests in an in-process `Map`. With two instances a message sent on B reaches a long-poll waiting on A up to 25 s late. Fix: Valkey pub/sub (a 20-line change), or simply short-poll while chat is open. Not needed on one instance.
3. **In-memory rate limits** (sign-up checks and lookups in `auth.service.ts`): limits multiply by instance count. Move to Valkey counters when scaling.

**Not worth doing:** WebSocket fan-out (there are no WebSockets), job queues (jobs are database-claimed), or caching layers (no measured need). **Cheap hardening that is worth doing now:** set `--requirepass` on the Docker Valkey, and keep it unpublished (already true).

## 6. Second VPS and load balancing

**Measured:** see F7. The single server is nowhere near a limit; load average 0.05 over a 101-day uptime. The honest answer to "will one server hold" is: yes, for a long time, for CPU and RAM. What it does not give you is **redundancy**: one VPS, one disk, one provider, one Postgres. A second VPS buys resilience, not speed, and it only helps if the database is not on the first VPS.

**Likely bottlenecks, in order (all unmeasured beyond the above; instrument first):**
1. Database round-trips from polling: each waiting phone costs one query per second (`waitForStatusChange`) or two cache reads per second (`waitForDriverOffer`). 300 phones on screen is roughly 300 queries/s of trivial work; fine for Postgres but visible in `pg_stat_statements`.
2. One Node process (one core) handles all requests; the VPS has 2 vCPUs, so **a second API container on the same VPS is the first scale step** and needs no new hardware.
3. Third-party calls (Paystack, Mapbox, Termii) are slow and block request handling time, not CPU.
4. Noisy neighbours: the same host runs MySQL, other sites and Docker builds (`update.sh` builds on the server; a build can starve the API).
5. Pool size 20 per instance (now with timeouts); watch for waiting clients.

| | Today: one server | Two backends + one managed Postgres |
|---|---|---|
| Failure of the app host | outage | LB shifts to the other backend |
| Failure of the database | outage + restore from backup | provider failover / PITR |
| Cost | current plan | + second VPS (same price as the first; confirm in hPanel) + managed DB (about $19-77) + a load balancer (Hostinger LB product or nginx/Caddy on a third small host; price not verified) |
| Operations | simple | deploys to two hosts, Valkey topology, DB latency across the network |

**What must change for two backends** (each item with its current state):
* Shared state: Valkey must be shared (above). In-process state to move: chat waiters, rate-limit maps, settings cache (`settings.service.ts:14`, stale for the cache TTL: acceptable).
* WebSockets: none exist. Nothing to do.
* Background jobs: already claim-based (F10), so running them on both backends is safe; optional single `ROLE=worker` flag later to reduce duplicate polling.
* Pushes: `LISTEN ride_status` runs on both; duplicate pushes are now suppressed in Valkey (done).
* File storage: uploads and recordings must be shared (section 3).
* Health checks: `/live` for liveness, `/health` for readiness (done); a load balancer should use `/health` with a short unhealthy threshold, and the DB being down should not restart containers.
* Migrations: serialized with an advisory lock (done) and run as a deploy step, not at container start.
* `TRUST_PROXY`: becomes 2 only if the load balancer sits in front of nginx on the same request path (section 9).
* Failure recovery: documented restore drill; database failover from the provider; Valkey recovers itself.

**Recommendation: defer the second VPS.** Do the free things first (backups, roles, retention, CI/CD, measurement). Buy a second VPS when one of these holds, measured over a week: API process CPU above 60% of one core at peak, event-loop lag above 100 ms, database pool waits above zero, p95 latency above 500 ms on core endpoints, or a business requirement for failover. Before then, an uptime monitor and a documented 1-hour recovery cover most of the same risk for no cost.

## 7. CI/CD and rollback

Full design in [CI_CD.md](CI_CD.md). Summary: GitHub Actions runs unit, integration, restricted-role and previous-release-compatibility tests; a tag builds one immutable image in GHCR; a manual, reviewer-approved deploy runs a forced-command script on the server that takes a pre-deploy dump, migrates as the migrator, swaps the image, needs three consecutive passes of `/live` and `/health`, and rolls the image back automatically on failure. Application rollback never rolls the database back; instead migrations follow expand/contract and CI proves the previous release still works on the new schema.

## 8. Proxy trust (`TRUST_PROXY`)

**Implementation:** `backend/src/main.ts:13-17`: if `TRUST_PROXY` is set, Express `trust proxy` gets `Number(value) || value`. `1` means "trust exactly one hop: the connection's immediate peer, and take the client address from the last `X-Forwarded-For` entry that peer added".

**Verified request path (live, read-only):**
```
phone/browser ── TLS ──► nginx 1.18 on the host (ports 80/443; the only public listener)
                          vhost api.9jaridepro.com, certbot TLS, no real_ip module, no CDN
                          sets X-Real-IP = $remote_addr, X-Forwarded-For = <incoming XFF>, <$remote_addr>
                ──► 127.0.0.1:3101 (docker-proxy, loopback only; ufw allows only 22/80/443)
                ──► container hostinger-api-1 :3000   (Express, TRUST_PROXY=1)
```
DNS for `api.9jaridepro.com` resolves directly to the server (148.230.120.40); the response header is `Server: nginx/1.18.0`, with no CDN headers. One trusted hop is therefore correct. Confirmed in data: `staff_audit_log.ip` contains real public Nigerian addresses (`102.x.x.x`), not the Docker gateway (`172.x`).

**Security implications:**
* The app port is bound to `127.0.0.1`, so no client can skip nginx and send a forged `X-Forwarded-For` straight to Express. Keep it that way (never publish `3101` publicly; the README warns that Docker bypasses ufw).
* A client may send its own `X-Forwarded-For`; nginx appends the real address after it, and `trust proxy = 1` reads the last entry (nginx's), so the forgery is ignored. Setting `2` would make Express believe the *client-supplied* entry, letting an attacker choose their IP and defeat OTP rate limits and falsify the audit log. **Do not set 2.**
* Uses of `req.ip`: OTP request rate limit (`auth.controller.ts:51`), staff audit log (`audit.interceptor.ts:21`), recording play/download audit (`recordings.module.ts:54`).
* When it would change: a load balancer or CDN placed *in front of* nginx adds a hop (then `2`, and nginx would need `set_real_ip_from` for the balancer, or `TRUST_PROXY` set to the balancer's subnet). With two backends each behind their own nginx and a balancer in front of both, it is `2`. Re-verify with the same three checks (DNS, response `Server` header, `nginx -T`) and a look at `staff_audit_log.ip` after the change.
* The README mentions Caddy; the real server uses nginx. The README's text is stale (F8).

## 9. Decisions needing your approval

| ID | Decision | My recommendation |
|---|---|---|
| D1 | ~~Turn off test sign-in~~ Already done on the server. Remaining: make the compose file default to live | Small change |
| D2 | Backblaze account, bucket, two keys, age key pair, healthchecks.io (BACKUPS.md section 4) | Approve; costs about nothing at this size |
| D3 | Install the backup script and cron on the server | After D2 and a first restore drill on your PC |
| D4 | Retention period for GPS trails (90 days proposed) and the legal-hold rule for disputed trips | Approve 90 days only after the privacy/legal review |
| D5 | Apply the GPS partition migration (drafted as 040, now numbered 046: see [DB_MIGRATION_LOCATION_POINTS.md](DB_MIGRATION_LOCATION_POINTS.md); rehearse first on a restored copy) and enable the retention worker | After D4 and D3 |
| D6 | Switch to separate migrator/app database roles (rehearsal first, instant rollback) | Approve; schedule a quiet hour |
| D7 | Adopt GitHub Actions, branch protection, GHCR, reviewer-gated deploy | Approve; start in a scratch repo |
| D8 | Bring the server's `deploy/` folder into version control (secrets excluded) | Approve; today the only copy is on the server |
| D9 | Managed Postgres: do nothing now; revisit with the Neon trial when a second backend is planned | Defer |
| D10 | Object storage (B2/S3) for uploads and recordings | Defer to the second-backend stage; consider `FILE_STORAGE=db` meanwhile |
| D11 | Valkey password (`requirepass`) | Approve; tiny change, restart of Valkey needed |
| D12 | Second VPS and load balancer | Defer until measurements justify |

## 10. Prioritised implementation plan

**Can be done now, without credentials, purchases or production access (preparation):**
1. Run `npm run test:int` once on your normal test database for the small code fixes in section 1, then commit them.
2. Review the drafts (`ops/`, `backend/db/roles`) and tell me which to adopt. (`backend/db/proposed` has been removed: the location-retention draft was replaced by migration 048.)
3. Add metrics so decisions on scaling are based on data (event-loop lag, pool waiting, p95 per route, `pg_stat_statements`).
4. Reconcile the repo compose file with the server's (F8).
5. A staging environment on your PC from a restored backup (the restore script produces the database).

**Needs your credentials or accounts:** D2 (Backblaze, age key, monitoring), D7 (GitHub environment and secrets), Termii (D1).

**Needs production approval and a maintenance window:** D3 (install backups), D5, D6, D1, D11, D8.

**Needs a purchase:** nothing is required for items D1-D8. Only the later stages need money.

**Order (each step independently reversible):**
1. Backups to B2 and a restore drill (D2, D3). *Highest value, almost free.*
2. Turn off test sign-in when Termii is live (D1).
3. Restricted database roles (D6), after rehearsal on a restored copy.
4. CI + branch protection first (no deployment), then image builds, then the gated deploy (D7).
5. GPS retention migration and worker (D4, D5).
6. Valkey password (D11), proxy/health tidy-ups, metrics.
7. Only when measurements say so: second API container on the same VPS, then managed Postgres + object storage + second VPS + load balancer together (D9, D10, D12).

**Can safely be deferred (no purchase needed until measurements justify):** managed Postgres, managed Valkey, object storage service beyond the free B2 backup tier, a second VPS, a load balancer, WAL archiving (add when 24 h of potential loss stops being acceptable).

## 11. Security and operational risks (all)

* **Test OTP in production (F4)**: account takeover of any user. Highest severity; user-owned change.
* **Superuser database connection (F1)**; mitigated by the prepared roles.
* **Single copy of backups and secrets on one disk (F2)**; losing `.env` loses the recordings key.
* **Backup key custody:** if the age private key is lost, backups are unreadable; if it is stolen with a bucket key, they are readable. Keep it offline, with a second copy.
* **Restore never rehearsed:** a backup that cannot be restored is not protection.
* **Unbounded GPS data and privacy exposure (F3)** until retention is approved and applied.
* **Deploy path has no tests and no rollback (F5)**; a bad commit goes live.
* **Production compose file is untracked and diverges from the repo (F8).**
* **DB role change risk:** a missing privilege shows up as `permission denied`; mitigated by rehearsal and the old URL for rollback.
* **Migration risk:** table rewrite locks; check row counts first; rollback files exist for the GPS partition migration (drafted as 040, now numbered 046).
* **Pipeline as attack surface:** keep deploy reviewer-gated, forced-command SSH, pinned host key.
* **Third-party data transfer** (object storage, managed database abroad) needs inclusion in the privacy notice.
* **Statement timeout of 30 s (new default)** could cut a legitimate long report; tunable.
* **`localhost` on this PC resolves to a second Postgres on `::1`** (Windows service): tools that connect to `localhost` may reach the wrong database. Use `127.0.0.1` in `.env` files while developing.
* Development hygiene: I restarted your local Docker Postgres container once during testing (see my summary); no data was lost.

## 12. Testing and rollback, per change

| Change | How it was / will be tested | Rollback |
|---|---|---|
| Pool timeouts, `/live`, push de-dup, NIN lock, migration lock | typecheck passed; run `npm run test:int` | `git checkout` the six files |
| Backup scripts | syntax-checked; end-to-end backup + restore against a scratch database (BACKUPS.md results); real drill after D2 | remove cron line; delete bucket data |
| DB roles | scratch database, hostile probes, full suite as app role (358/358); rehearsal on restored production copy | restore old `DATABASE_URL`; superuser unchanged |
| GPS partitioning | scratch rehearsal incl. rollback and re-apply; rehearsal on restored copy before production | `046_...rollback.sql` (drafted as 040) until 047 (drafted as 041) is applied; backup afterwards |
| CI/CD | scratch repository and throwaway server steps in CI_CD.md section 7 | delete workflow files; `deploy rollback vX` |
| Valkey password | restart in staging; app connects | remove `requirepass`, restart |
