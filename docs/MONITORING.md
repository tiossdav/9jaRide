# Quick alerts: Sentry, uptime checks and Cloudflare

Three different questions, three tools. Set them up in this order: the first two take about 20 minutes together and give you most of the value.

| Tool | Answers | Alert time |
|---|---|---|
| **Uptime check** | "Is it up right now, from outside?" | within 1 to 5 minutes of an outage |
| **Sentry** | "Is the code failing for someone?" (the API answers 500, the admin portal or the website crashes in a browser) | within seconds of the first error |
| **Cloudflare** | In front of everything: blocks junk traffic, hides the server's address, gives a second view of outages | continuous |

A lesson from this week: when the server could not be reached from one PC, an uptime check from outside would have said at once whether the server was down for **everyone** or only for you.

---

## 1. Uptime checks (do this first)

Use **UptimeRobot** (free: 50 monitors, 5-minute checks) or **Better Stack** (free: 3-minute checks, phone-call alerts). Create these monitors:

| Name | Type | Address | Why |
|---|---|---|---|
| API | HTTP(s), keyword | `https://api.9jaridepro.com/health` | keyword `"ok":true`. This endpoint checks the database **and** the cache, so it fails when either is down (not just when the process is up). |
| Admin portal | HTTP(s) | `https://admin.9jaridepro.com/` | |
| Website | HTTP(s), keyword | `https://9jaridepro.com/drive/apply/` | keyword `Drive with 9jaRide` |
| Staging API | HTTP(s) | `https://ninejaride-api.onrender.com/health` | optional; the free plan sleeps, so set the alert to "after 3 failures" |
| SSL certificate | Certificate expiry | the three live addresses | warns 14 days before a certificate runs out |
| Server SSH port | Port, 22 | `148.230.120.40` | optional: tells you the machine itself is reachable |

Alerts: add your email **and** a second channel that reaches your phone loudly: Telegram (free, instant), WhatsApp via Better Stack, or a phone call (Better Stack). Alert after **2 failed checks in a row**, so a single blip does not wake you.

Also add a **heartbeat** monitor for the nightly database dump (`ops/neon/nightly-dump.sh`): the script pings a secret URL when it finishes, and the tool alerts you if the ping does not arrive. Add `curl -fsS https://<heartbeat-url> >/dev/null` as the last line of the script once you have the URL.

## 2. Sentry (error alerts in the code)

**What it reports:** unexpected server errors (the API answering 500, with the route and version), and unhandled errors in the browser (admin portal, website). **What it never sends:** request bodies, cookies, headers (no tokens), query strings, the caller's address, phone numbers and emails inside messages. This is tested (`backend/src/common/monitoring.spec.ts`, `admin/src/monitoring.test.ts`).

1. Create a free account at sentry.io (5,000 errors a month on the free plan). Create **three projects**: **9jaRide API** (platform Node.js), **9jaRide Admin** (platform JavaScript/React), **9jaRide Website** (platform JavaScript/Next.js). Each gives a **DSN**, a long address starting `https://...@...ingest.sentry.io/...`.
2. **API, production** (on the server, in `/opt/9jaride/deploy/hostinger/.env`):
   ```
   SENTRY_DSN=<the API project's DSN>
   SENTRY_ENVIRONMENT=production
   ```
   The compose file in the repository passes these to the API container. The copy on the server is not updated by `git pull`, so add these two lines to the `environment:` list in `/opt/9jaride/deploy/hostinger/docker-compose.yml` as well (after the `TERMII_...` lines):
   ```
         SENTRY_DSN: ${SENTRY_DSN:-}
         SENTRY_ENVIRONMENT: ${SENTRY_ENVIRONMENT:-production}
   ```
   Then redeploy or restart the API (`sudo 9jaride-deploy deploy <release> --no-migrations` after the next release, or `docker compose ... up -d api`).
3. **API, staging (Render):** add `SENTRY_DSN` (same project, or a second one) and `SENTRY_ENVIRONMENT=staging` in the API service's environment.
4. **Admin portal:** the key is baked in when the portal is built, so set `VITE_SENTRY_DSN=<admin project DSN>` where the build runs (the server's `/opt/9jaride/deploy/hostinger/.env` is read by `update.sh`: add the line there, and add `-e VITE_SENTRY_DSN="$(grep '^VITE_SENTRY_DSN=' /opt/9jaride/deploy/hostinger/.env | cut -d= -f2-)"` to the `docker run` line in `update.sh`), then run `update.sh`.
5. **Website:** build with the key set: in PowerShell `$env:NEXT_PUBLIC_SENTRY_DSN="<website DSN>"; npm run build`, then upload as usual. Do not leave the variable set in a shell you later use for the staging build.
6. **Alerts:** in each Sentry project, Alerts, create a rule "send a notification when a **new issue** is seen" to your email, plus a Telegram or Slack integration. Add a second rule for "an issue happens more than 10 times in 10 minutes".
7. **Test it** without hurting anyone: Sentry's project page has a "send a test event" step; for the API, `docker compose ... run --rm --no-deps api node -e "require('@sentry/node')"` is not enough, so use a real failure once, such as stopping the cache container on staging for a minute.

Phone apps (Android, iOS) are not covered yet. Crash reports for them need the Sentry (or Firebase Crashlytics) library in each app: a separate small job.

## 3. Cloudflare

Cloudflare sits between the internet and your server. Free plan is enough. It gives you: a firewall and bot filter in front of the server, hiding the server's real address, free HTTPS certificates at the edge, and a status view when the origin is down. **It also changes how the API sees visitors, so follow the order below.**

**Plan and do it in this order:**
1. Create the account, **Add a site**, enter `9jaridepro.com`, choose Free. Cloudflare reads your current DNS records. Check that `api`, `admin` and the bare domain/`www` are present and point to `148.230.120.40`. **Leave every record grey-clouded (DNS only)** for now.
2. At your domain registrar, change the nameservers to the two Cloudflare gives you. Wait until Cloudflare says "Active" (minutes to a few hours). Nothing changes for visitors yet.
3. **SSL/TLS** settings: set the mode to **Full (strict)** (your server has valid Let's Encrypt certificates). Turn on **Always Use HTTPS**.
4. **Real visitor addresses (important).** The API's rate limits (sign-in codes per address) use the visitor's IP. Behind Cloudflare the server would see Cloudflare's addresses, so everyone would share one limit. Fix on the server **before** turning the orange cloud on: in the nginx config for the API, add Cloudflare's IP ranges as trusted and read the real address from `CF-Connecting-IP`:
   ```
   # in the http or server block (ranges: https://www.cloudflare.com/ips-v4 and /ips-v6, refresh them every few months)
   set_real_ip_from 173.245.48.0/20;   # ...one line per Cloudflare range
   real_ip_header CF-Connecting-IP;
   ```
   Keep `TRUST_PROXY: "1"` as it is (the one hop is nginx). Test with `sudo nginx -t` then reload. I can prepare this file for you.
5. Turn the orange cloud **on** for `admin`, the bare domain and `www` first (the website and the admin portal are safe to proxy). Check they load.
6. Turn it on for `api` last. **Before it, create these rules** (Security, WAF): do not enable "Bot Fight Mode" or "Under Attack mode" on `api`: they challenge the phone apps and Paystack's and Termii's server calls, which cannot solve a challenge and would be blocked. Add a **skip rule** for `/webhooks/paystack` (Paystack) so it is never challenged. Add a **rate limiting rule** on `/auth/otp/request`: more than 10 requests a minute from one address, block for 10 minutes (the API already limits per number; this adds a cheap first wall).
7. **Caching:** Cache Rules: set `api.9jaridepro.com/*` to **Bypass cache** so API answers are never stored.
8. **Lock the server to Cloudflare** (last step, after everything works): on the server allow ports 80 and 443 only from Cloudflare's ranges (`ufw allow from <range> to any port 443`, one per range, then remove the open `443/tcp ALLOW Anywhere` rule). Keep **SSH (22) open only from your own address or behind a VPN**, not to the world. This closes the door on attackers who find the real address. Do this only when you are sure; keep the Hostinger Web console as your way in if you lock yourself out.

**What to watch after switching:** sign-in codes still work from phones, Paystack payments (on test keys for now) still confirm, the admin portal loads, and `https://api.9jaridepro.com/health` still answers. If anything breaks, switch that record back to grey cloud: it undoes the change in about a minute.

Cloudflare would not have prevented this week's block (that was Hostinger's own network protection, on one visitor address), but with the uptime checks in place you will see at once whether a problem is "everyone" or "just me".

## What is in the code already
- `backend/src/common/monitoring.ts`, wired in `main.ts` and the global error filter: reports unexpected 500s only, scrubbed. Off without `SENTRY_DSN`.
- `admin/src/monitoring.ts` (`VITE_SENTRY_DSN`) and `website-next/src/lib/monitoring.ts` (`NEXT_PUBLIC_SENTRY_DSN`): same rules.
- `GET /health` (database and cache) for uptime checks; `GET /live` for "the process is up".
- `deploy/hostinger/docker-compose.yml` passes `SENTRY_DSN` and `SENTRY_ENVIRONMENT` to the API.
