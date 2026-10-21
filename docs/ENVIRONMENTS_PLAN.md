# Development, staging and production: audit and migration plan

Status: **audit complete, plan proposed, nothing changed.** Written 15 Oct 2026 from read-only inspection of this repository, the Hostinger server (over SSH) and the public internet. Things only visible inside the GitHub and Render dashboards are marked **UNCONFIRMED**; section 5 lists what is needed to confirm them.

## 1. What exists today (verified unless marked)

| Piece | Where | Evidence |
|---|---|---|
| Source code | GitHub `tiossdav/9jaRide`, **private**. One real branch, `main`, plus a stale `claude/ridehail-home-redesign-4220py`. No tags, no releases | `git branch -a`, `git tag` |
| CI | **None.** The three workflow files in `.github/workflows/` are another session's uncommitted drafts, so nothing runs on a push or pull request | `git ls-files`, `git status` |
| **Production API** | Hostinger VPS 148.230.120.40, container `hostinger-api-1` (127.0.0.1:3101), behind nginx at `api.9jaridepro.com`. Valkey in a second container | `docker ps`, nginx sites |
| Production database | **Neon**, one database `jaride` (EU Central). The old local Postgres container and its volume were deleted | server `.env` key names, Neon host |
| Production admin portal | static files in `/var/www/9jaride-admin`, `admin.9jaridepro.com` | nginx |
| Production website | static files in `/var/www/9jaride-site`, `9jaridepro.com`. The source is `website-next/`, **in git** (owner's decision, 20 Oct 2026: never excluded, and changed together with the apps); the copy on the server is built and copied by hand | nginx |
| How production is deployed | By hand: SSH, run `/opt/9jaride/update.sh`, which does `git fetch` and `git reset --hard` to the newest `main` on the server, rebuilds the admin portal, and rebuilds and restarts the API. **Nothing deploys production automatically from GitHub** | `update.sh` |
| **Render** | A free-tier **test copy**: `ninejaride-api` (answers `/health`, woke after 75 s), `ninejaride-admin`, its own free Postgres and cache, described by `render.yaml`. It is a separate database from production | HTTP checks, `render.yaml` |
| What triggers Render | `render.yaml` points at `main` and Render's default is auto-deploy on every push. **UNCONFIRMED** in the dashboard |  |
| Same server, other projects | The VPS also runs an unrelated poker platform (`galaxy216.net`, node on :3000), a Laravel admin with a per-minute payout cron, MySQL and a native Postgres, plus Android SDK and Flutter | `ss`, nginx, `crontab`, `/var/www` |
| Secrets on the server | `.env` is mode 600. Real values never appear in the repo. Old copies `.env.pre-neon` and `.env.save` are still there | `stat` |
| Payments in production | `PAYSTACK_SECRET_KEY` is a **test** key (`sk_test_`). OTP is `live` | `.env` (prefix only) |
| Backups | Nightly Neon dump to the **same server** (`/root/db-backups`, kept a few days). No copy anywhere else | cron, `ls` |

## 2. Risks found, worst first

1. **A database password is in the git history.** `.vscode/settings.json` once contained a full `postgresql://jaride:<password>@dpg-…oregon-postgres.render.com` connection string. It is in 23 commits of history, and the Render database is still online and reachable on the internet (port 5432 answered). Removing the line from the latest commit does not remove it from history. **Action: rotate that password or delete that database.** This needs you, in the Render dashboard.
2. **Nothing stops untested code reaching production.** No CI, no branch rules, and the server pulls whatever is on `main`. One SSH command from any push.
3. **Render test copy is open to anyone.** `OTP_MODE=test` and `OTP_ALLOW_TEST_IN_PRODUCTION=true` mean any sign-in code is `0000`, so anyone who finds the address can create accounts on it. The Render service also holds a `FIREBASE_SERVICE_ACCOUNT`; if that is the production Firebase project, the test copy has the power to send push notifications through it (whether it is the same project is **UNCONFIRMED**).
4. **Production shares a machine with unrelated live apps.** A staging copy on this VPS would compete for 8 GB of memory and share one failure domain with the poker platform and the payouts cron. A runaway staging process, a bad nginx edit or a disk fill would hit all of them.
5. **SSH allows root login with a password** (`permitrootlogin yes`, `passwordauthentication yes`). fail2ban is active, which reduces but does not remove the risk.
6. **No tested rollback.** Only `hostinger-api:latest` exists, so going back means checking out an old commit and rebuilding on the production server. The container restarts on every deploy.
7. **Single backup location** and old env copies (`.env.save`, `.env.pre-neon`, `*.sql.gz` from the deleted local database) that still hold old credentials and personal data.
8. **Server-local deploy files drift from git.** 227 tracked files on the server are marked skip-worktree, so `git reset --hard` does not update them. The server compose file had silently fallen behind the repository (it was missing the OTP limits and the website CORS setting until today).
9. **A pending change would break Render and any future CI.** The working tree has `"start:hosted": "npm run migrate && npm run grants && …"` but the script file it needs is another session's uncommitted file. Committing one without the other breaks `start:hosted`.
10. **GitHub plan limits (UNCONFIRMED).** Branch protection and required reviewers on a *private* repository need GitHub Pro (about $4 a month) or Team. On the Free plan the rules in section 3 cannot be enforced by GitHub, so the plan below also works without them by making the safe path the only automated one.

## 3. Proposed architecture

| | Development | Staging | Production |
|---|---|---|---|
| Where | your PC (Docker Postgres 127.0.0.1:5432, Valkey) | **Render** (the existing free blueprint, repurposed). Off the VPS on purpose | Hostinger VPS (unchanged) |
| Branch | any feature branch → `develop` | `staging` | `main`, deployed from a **tag** `vX.Y.Z` |
| API / admin | local | `ninejaride-api` and `ninejaride-admin` on Render | api, admin, website on the VPS |
| Database | local container | its own database, **never** the production Neon URL (Render's free Postgres now; a Neon *branch* later if your Neon plan includes it, created from the schema, not from production data) | Neon `jaride` |
| Payments | Paystack test key | Paystack **test** key | Paystack **live** key, only here (today production still holds a test key) |
| SMS, email | OTP test mode | OTP test mode (`0000`), sender off | live Termii |
| Push | none | its own Firebase project | production Firebase project |
| Apps | debug builds | `…staging` builds pointing at the Render API (separate app id so both install side by side) | store builds pointing at `api.9jaridepro.com` |
| Data | fake | fake (a scrubbed copy only with your explicit approval) | real |

**Why Render for staging:** it costs $0 (it is already defined and already running), it cannot reach production files, services, domains or the production database because none of those exist on it, and it removes the poker-server risk in section 2.4. Trade-offs: the free API sleeps after 15 minutes (first request ~75 s) and its free Postgres expires after 30 days, so staging data is disposable. Accept that, or pay $7 a month for an always-on instance.

**Branches and promotion**

```
feature/*  --PR-->  develop  --PR-->  staging  --PR + approval-->  main  --tag vX.Y.Z-->  release image  --manual approval-->  production
                      |                |                            |
                   CI runs          CI runs, Render                CI runs
                                    staging redeploys
```
* Only `staging` deploys to Render staging. Pushing `develop` or a feature branch deploys nothing.
* Only a tag on `main` can become a release; only a manual, approved workflow run installs a release on the VPS. Render never deploys `main`.
* CI (already drafted by the other session): type-check, unit tests, integration tests against a fresh Postgres, tests as the restricted database role, previous-release compatibility, migration lint, secret scan, admin build.

**Safe deploy and rollback (production)**
* Build the API image **once in CI**, tag `vX.Y.Z`, push to GitHub's registry, deploy that exact image. Keep the previous image on the server so rollback is `deploy rollback vX.Y.Y` (about a minute), not a rebuild.
* Health checks `/live` and `/health` must pass three times before a deploy counts as done; otherwise the previous image restarts automatically.
* Database migrations are expand/contract (the existing rule set in `docs/CI_CD.md` section 5), so rolling the image back never needs a database rollback.
* Before every deploy, an automatic Neon dump (existing nightly script plus one at deploy time).

## 4. Migration plan, in order

Each phase says what changes, what could go wrong and how to undo it. **Nothing below starts until you approve it.** Phases 0 to 2 touch no production resource.

**Phase 0: contain the exposed secret (you, about 5 minutes; no code)**
1. In Render, delete or rotate the credentials of the old database whose address appears in git history. Verify: the TCP/login test I used (connect only) no longer succeeds, or the old password is rejected.
2. I add `.vscode/` to `.gitignore` so editor files cannot leak again. Optional, later: rewrite git history to purge the string (it is a private repo and the password will already be dead, so I recommend skipping the rewrite).

**Phase 1: Git structure and rules (low risk)**
1. Create `develop` and `staging` from `main` (a branch is only a pointer; no deployment follows). I need your OK to push them.
2. Commit the CI workflows from the working tree **on `develop`**, together with the files they need, so `start:hosted` and CI agree (risk 9). The first run happens on a pull request, so a failure blocks nothing live.
3. GitHub settings (you, or me with a token, see section 5): protect `main` and `staging` (pull request required, CI checks required, no force-push, no deletion). Requires GitHub Pro on a private repository; if you stay on Free, I add a CI job that fails any pull request into `main` that does not come from `staging`, and the deploy workflow refuses any tag not on `main`.
4. Delete the stale `claude/ridehail-home-redesign-…` branch if you agree.
5. Verify: open a test pull request that breaks a unit test; CI must go red and the merge must be blocked.

**Phase 2: turn Render into staging (no production impact)**
1. In the Render dashboard: set the branch of `ninejaride-api` and `ninejaride-admin` to `staging`, auto-deploy on. Keep the service names so existing links work.
2. Give staging its own values for every secret: `JWT_SECRET` (generated), `PAYSTACK_SECRET_KEY` (a *test* key), `TERMII_*` unset (SMS off), `FIREBASE_SERVICE_ACCOUNT` from the **new** staging Firebase project, `MAPBOX` public token (may be shared), `ADMIN_BOOTSTRAP_*` (new). Confirm it does **not** have `DATABASE_URL` or `NEON_*` of production.
3. I add a startup guard (code change on `develop`): if `APP_ENV=staging` and the database host is the production Neon endpoint, the API refuses to start. This makes "staging modifies production records" impossible even by mistake.
4. Verify: push to `staging`, Render redeploys, `/health` is `{"ok":true}`, sign up with `0000`, create a trip with test data, confirm nothing appears in production (count rows in Neon before and after).

**Phase 3: production release path (this is the step that touches production, needs your explicit approval at each sub-step)**
1. Add the server-side `deploy` script and a forced-command SSH key for GitHub Actions (design already in `docs/CI_CD.md`). Add, do not replace: `update.sh` stays as the fallback until two real releases have gone through the new path.
2. Create the GitHub environment `production` with you as required reviewer and put only the deploy key and pinned host key there (not database or API secrets, which stay on the server).
3. Switch the `api` service in the server's compose file from `build:` to `image: …:${IMAGE_TAG}`; take a backup copy of the compose file and `.env` first; do it in a quiet hour; 20-second API restart (apps retry).
4. Rehearse on a second compose project on port 3201 (no DNS, no public port) before the first real tag.
5. Verify: tag `v0.1.0`, approve, `/health` passes, `deploy status` shows the digest; deliberately deploy a build that fails its health check on the rehearsal project and confirm automatic rollback.

**Phase 4: apps and website**
* Android flavors `staging` and `production` (`applicationIdSuffix ".staging"`, API base, Firebase file per flavor); iOS configs `Staging.xcconfig` and `Release.xcconfig`. Staging builds can never be published because their bundle id differs.
* Website: built with `NEXT_PUBLIC_API_BASE` of the target environment; the build script refuses to produce a production bundle that points at staging.

**Phase 5: hardening that is separate from the workflow (recommended, each its own approval)**
* SSH: disable password login and root password; keep key login.
* Delete `.env.save`, `.env.pre-neon` and the old `9jaride-*.sql.gz` once Neon is confirmed as the only database.
* Off-site backup copy of the nightly Neon dump (object storage; cost a few cents a month).
* Production Paystack **live** key at go-live, not before; webhook URL set per environment.

## 5. What I need from you to continue

1. **Approval** of this plan, phase by phase. Say "go phase 0" and so on.
2. **Facts only the dashboards show** (a screenshot of each is enough; do not paste keys):
   * GitHub, repository **Settings, Branches** and **Settings, Environments**, and your plan name (Free or Pro) under Billing.
   * Render, service `ninejaride-api`, **Settings**: branch, Auto-Deploy on/off, and the *names* of its environment variables (not values).
   * Render: whether any app or person uses `ninejaride-api.onrender.com` for real work today.
   * Whether the Render `FIREBASE_SERVICE_ACCOUNT` is the production Firebase project.
3. **Decisions:** GitHub Pro (about $4 a month) for enforceable branch protection, or the no-cost substitute above; free Render staging that sleeps, or $7 a month always-on; whether to purge git history.
4. **Not required but safer:** a GitHub fine-grained token with read access to repository settings if you want me to read the settings directly instead of screenshots. Create it with an expiry of one day and tell me where you saved it; do not paste it in chat.

## 6. Cost summary

| Item | Cost |
|---|---|
| Staging on Render free tier | $0 (sleeps; database resets every 30 days) |
| GitHub Actions for this repo size | $0 (free private minutes are enough) |
| GitHub registry for release images | $0 at this size |
| GitHub Pro (branch protection, required reviewers) | about $4 a month, optional |
| Render always-on staging | $7 a month, optional |
| Off-site backups | a few cents a month |
| New services | none |
