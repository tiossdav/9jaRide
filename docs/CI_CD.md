# CI/CD and rollback

Status: **partly active.** `ci.yml` runs on pull requests and on pushes to develop, staging and main; `release.yml` builds a versioned image when a `vX.Y.Z` tag is pushed. There is **no automatic production deploy and no deploy key in GitHub**: the owner runs the deploy on the server (see ENVIRONMENTS_PLAN.md, GitHub Free plan). The sections below describe the full design; the `deploy.yml` described in them is intentionally not added. Original drafts: [ops/ci/ci.yml.proposed](../ops/ci/ci.yml.proposed), [release-deploy.yml.proposed](../ops/ci/release-deploy.yml.proposed), [deploy.yml.proposed](../ops/ci/deploy.yml.proposed), [migration-lint.sh](../ops/ci/migration-lint.sh), [ops/deploy/Dockerfile.api](../ops/deploy/Dockerfile.api), [ops/deploy/deploy.sh](../ops/deploy/deploy.sh). Nothing is in `.github/`, so no workflow can run and nothing on the server has changed.

## 1. How deployment works today (inspected on the server, read-only)

`/opt/9jaride/update.sh`: `git fetch` and **`git reset --hard FETCH_HEAD`** on the server, build the admin portal in a throwaway Node container, copy it to `/var/www/9jaride-admin`, then `docker compose up -d --build`. Consequences:

* Whatever is on `main` goes live, tested or not (there is no CI at all: no `.github/` folder).
* The image is built on the production server (slow, different every time, can fail halfway after the old container is gone).
* No versions, no rollback except "check out an old commit and rebuild" (the existing README says so), and `start:hosted` runs migrations at container start, so a bad release has already changed the database by then.
* The compose file and `.env` are not in git (`deploy/` is excluded) and exist only on the server.
* The API container restarts on every deploy (a few seconds of downtime; apps retry).

## 2. Proposed pipeline (GitHub Actions; the repository is `github.com/tiossdav/9jaRide`)

| Stage | Trigger | What it does | Blocks on |
|---|---|---|---|
| **ci** | every pull request and push to `main` | Postgres/PostGIS 16 + Valkey service containers; `npm ci`; `npm run build` (type-check); unit tests; the **integration suite against a fresh database migrated by the real runner**; the same suite again **as the restricted `jaride_app` role**; admin portal build; migration lint; secret scan | any failure |
| **previous-release-compat** | pull requests | Checks out the last release tag, migrates a database with the *new* migrations, runs the *old* code's tests against it | any failure (this is the rollback guarantee, section 5) |
| **release** | a tag `vX.Y.Z` | Refuses unless CI passed on that exact commit; builds the image from `ops/deploy/Dockerfile.api`; tags it `vX.Y.Z` and `sha-<commit>`; pushes to GHCR with a build-provenance attestation | CI status |
| **deploy** | manual button, **approval required** | Runs `deploy deploy vX.Y.Z` on the server over SSH; uploads the deploy log as an artifact | reviewer approval |

Branch protection on `main` (a GitHub setting you apply): require a pull request, require the `ci` checks, no force-push. This is the "protection against deploying untested code": the deploy workflow only accepts a release tag, a release can only be built from a commit whose CI passed, and a human approves the final step.

### Requirements, mapped
* **Automated tests:** unit + integration + restricted-role + previous-release compatibility.
* **Reproducible builds:** pinned base image (`node:20.18-alpine3.20`, ideally pinned by digest), `npm ci` from the lock file, one build per release, no building on the server. (Bit-for-bit reproducibility also needs pinned apt/apk versions and `SOURCE_DATE_EPOCH`; the image above is "reproducible enough" for rollback purposes: the *same image* is promoted, never rebuilt.)
* **Versioned images:** `ghcr.io/tiossdav/9jaride-api:vX.Y.Z` and `:sha-...`; the server records the digest it ran in `/var/log/9jaride-deploy.log`.
* **Secure deployment credentials:** nothing sensitive in the repository. GitHub *environment* secrets (`DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_HOST`, `DEPLOY_USER`) are released only to the approved deploy job. The SSH key is a dedicated key whose `authorized_keys` line forces the command (`command="/usr/local/bin/deploy-gate",restrict,no-pty ...`) so it can run `deploy ...` and nothing else, not a root shell. The host key is pinned. The server pulls images with a read-only registry token. Application and database secrets stay in the server's `.env`/`migrator.env` (mode 600) and never pass through GitHub. A secret scan runs in CI (a Mapbox token was already blocked by GitHub once).
* **Health checks:** `/live` (process up, never touches stores) for restarts; `/health` (Postgres + Valkey answer) for readiness. The deploy script needs **three consecutive passes of both** within 90 seconds before declaring success.
* **Deployment logs:** `/var/log/9jaride-deploy.log` on the server (who, when, which digest, migration output, health result, rollback) plus the workflow log artifact (90 days).
* **Rollback procedure:** section 4.
* **Protection against deploying untested code:** above.

## 3. Prerequisites that need your decision (see PRODUCTION_PLAN.md)

1. Approve GitHub Actions (free minutes are enough for this repo size; a private repo gets 2,000 free minutes a month on the free plan; confirm your plan).
2. Create the `production` environment with yourself as required reviewer; add the secrets; create the deploy SSH key and install the forced-command line.
3. Make GHCR packages private; create a read-only token for the server.
4. Bring the live compose file into version control (without secrets) and change its `api` service from `build:` to `image: ghcr.io/tiossdav/9jaride-api:${IMAGE_TAG}`; `deploy/` is currently untracked, so first copy the server's file back and review it.
5. Decide whether the database roles change ([DB_ROLES.md](DB_ROLES.md)) happens first; `migrator.env` is needed by `deploy.sh`.
6. Pull the admin portal build into CI as well (today it is built on the server by `update.sh`); until then keep `update.sh` for the admin portal only.

## 4. Rollback procedure

**Application rollback (minutes):** GitHub *Actions, deploy, Run workflow, action = rollback, version = previous tag* (or on the server: `deploy rollback v1.3.2`). The script pulls that exact image, does *not* run migrations, restarts the `api` container, and requires the same health checks. `deploy status` shows current and previous.

**Automatic rollback during a deploy:** if the new container is not healthy within 90 seconds, `deploy.sh` restarts the previous tag by itself and exits non-zero, which fails the workflow and shows the container's last log lines.

**Rolling back the image does NOT roll back the database.** Migrations are forward-only (`backend/scripts/migrate.ts`). That is deliberate and safe only because of the rules in section 5. If a migration itself is bad: stop, do not rollback the image blindly. Options in order: (1) ship a forward fix migration; (2) run the migration's hand-written rollback file if it has one (the location-points migration does); (3) restore the pre-deploy dump taken automatically by `deploy.sh` (kept 7 days; this loses whatever happened since the deploy, so it is the last resort) or the nightly off-site backup.

## 5. Making migrations safe for application rollback (expand / contract)

The invariant: **the previous release must run correctly against the schema left by the current release's migrations.** The rules:

1. **Expand** in release N: add tables/columns (nullable or with defaults), add indexes, add new functions, backfill. The old code ignores what it does not know.
2. **Switch** in release N+1: code starts using the new structure; it still tolerates the old one if the backfill might be incomplete.
3. **Contract** in release N+2 or later, after N+1 has been stable and the rollback window has passed: drop the old column/table. Only here are `DROP`, `RENAME`, `SET NOT NULL`, `ALTER COLUMN TYPE` allowed.
4. Never rename or drop in the same release that stops using it. Never add a `NOT NULL` column without a default. Never change a column's meaning.
5. Migrations are idempotent in intent, run once, take a lock (the runner now takes `pg_advisory_lock`), and run **before** the new image starts, in the deploy step, as the migrator role.

How it is enforced rather than hoped for:
* `ops/ci/migration-lint.sh` fails the pull request if a changed migration contains `DROP`, `RENAME`, `ALTER COLUMN ... TYPE/SET NOT NULL` or `TRUNCATE` unless the file carries a comment `-- contract: approved <reason>` that a reviewer has seen.
* The `previous-release-compat` job runs the last released code's tests against the new schema, which is the direct test of the invariant.
* Existing example: the proposed `039` renames the old location table but immediately recreates a same-named table with the same columns, so the older image works; the old data is dropped in a separate later `040` (marked as a contract step).

## 6. Risks

* A pipeline is itself an attack path to production: that is why deploy requires approval, uses a forced-command key and a pinned host key, and why no database credential is stored in GitHub.
* GHCR availability: the server keeps previous images locally (`docker image ls`), so a rollback does not need the registry if the old image is still present. Do not run `docker system prune -a` carelessly.
* CI environment differs from production (fake Paystack, fake SMS). A staging copy (restored backup + test keys) is the right next step before real money volume.
* The first uses of the pipeline should be rehearsed on a throwaway VPS or a second compose project on the same server.

## 7. How to test the pipeline before it touches production

1. Copy the three workflow files to a **fork or a scratch repository**; open a pull request that breaks a test and confirm it blocks; open one with `DROP COLUMN` in a migration and confirm the lint blocks it.
2. Tag `v0.0.1-test` is rejected by the regex; tag a real `v0.1.0` on the scratch repo and confirm the image appears in GHCR with provenance.
3. On a throwaway server (or a second compose project, ports 3201), install `deploy.sh`, deploy `v0.1.0`, deploy `v0.1.1` that deliberately fails its health check (for example `exit 1` in `main.ts`) and confirm the automatic rollback restores `v0.1.0` and the workflow fails.
4. Run `deploy rollback v0.1.0` by hand and confirm status.
