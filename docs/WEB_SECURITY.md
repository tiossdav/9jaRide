# Web security: headers, request ceilings, uploads, sign-in

Written for whoever runs the servers. What is in place, where, and what is deliberately not.

## Headers

| Header | Where it is set | What it does |
|---|---|---|
| `X-Content-Type-Options: nosniff` | API (`common/security-headers.ts`), nginx, Render | a file is only treated as the type the server names |
| `X-Frame-Options: DENY` | API, nginx, Render | none of our pages or answers can be shown inside another site's page |
| `Referrer-Policy` | API (`no-referrer`), nginx and Render (`strict-origin-when-cross-origin`) | other sites never learn which page a visitor came from |
| `Cache-Control: no-store` | API, as the default (a route that wants caching, such as a file, sets its own) | answers about a person are not kept by a shared cache |
| `Strict-Transport-Security: max-age=31536000` | API (live service over HTTPS only), nginx | the browser keeps using HTTPS. No `includeSubDomains`: other sites on this server share the domain's subdomains |
| `Permissions-Policy` | nginx, Render | camera and location only for our own pages; microphone, payment and USB off |
| `Cross-Origin-Opener-Policy: same-origin` | nginx | another site's window cannot hold a reference to ours |

On the server the nginx headers live in one file, `deploy/hostinger/nginx-security-headers.conf`, copied once to `/etc/nginx/snippets/9jaride-security-headers.conf` and
included by `nginx-api.conf`, `nginx-admin.conf` and `nginx-website.conf`. nginx forgets a server's headers inside any location that sets an `add_header` of its own, which is
why the snippet is included again there. **The website's server block used to exist only on the server; `nginx-website.conf` is its copy.**

Install or refresh (on the server, as root):

```bash
cd /opt/9jaride/deploy/hostinger
cp nginx-security-headers.conf /etc/nginx/snippets/9jaride-security-headers.conf
# for each site, compare the file in the repository with the one in /etc/nginx/sites-available and add the include and the limit_req lines;
# certbot's HTTPS blocks are in the same files, so edit them rather than replacing them
nginx -t && systemctl reload nginx
curl -sI https://api.9jaridepro.com/health | grep -iE "x-content|x-frame|referrer|strict|cache"
```

### Not set yet: Content-Security-Policy

A policy that lists what a page may load is the strongest defence against a script planted in a page, but it has to be written against what each site really loads:
the website's pages carry small inline scripts (structured data, the "signed in" hint), and the admin portal loads map tiles and fonts. Rolling it out safely means
a `Content-Security-Policy-Report-Only` header first, a week of looking at what it would have blocked, then enforcing. Until then the protection is that no page of ours
builds HTML from data (nothing uses `innerHTML`; React escapes everything), and the admin portal keeps its sign-in in the tab only (below).

## Ceilings on how often a route may be called

`backend/src/common/rate-limit.ts` (guard, after the sign-in check). A fixed window counted in the cache, per **person** when signed in and per **address** when not,
per route, plus an overall ceiling across routes. Set well above what the website and the apps do on their own: a person using the app never meets it.

| What | Ceiling |
|---|---|
| Any public route | 60 a minute per address (300 across all routes) |
| Any signed-in route | 300 a minute per person per route (1,500 across all routes) |
| `POST /auth/otp/request` | 40 per 10 minutes per address (the sign-in code service has its own, finer, limits per number) |
| `POST /auth/otp/verify` | 60 per 10 minutes per address |
| `POST /auth/register` | 30 per 10 minutes per address |
| `POST /auth/refresh` | 120 a minute per address |
| `POST /auth/staff/login` | 15 per 10 minutes per address, on top of the lock on one account after five wrong passwords |
| `POST /files` | 30 per 10 minutes per person |
| `PUT /driver/application/draft` | 90 a minute per person |
| `POST /driver/application` | 10 an hour per person |
| `POST /driver/email/code` / `verify` | 12 / 40 an hour per person |
| `GET /driver/application/identifier` | 30 a minute per driver |
| `/health`, `/live`, `POST /webhooks/paystack` | none: monitors, the deploy tool and the payment provider must never be turned away |

A refusal is `429 {code: "rate_limited", retryAfterSeconds}` with a `Retry-After` header. If the cache is down the ceiling is skipped and a warning is logged; the API keeps
working. `RATE_LIMIT=off` switches it off (the test suites do, except `rate-limit.int.spec.ts`).

nginx adds a first wall in front: `limit_req` 30 requests a second per address with a burst of 60 (`nginx-api.conf`), before a request costs Node anything.

**Behind Cloudflare**, every visitor arrives from a Cloudflare address unless nginx is told to read the real one (`set_real_ip_from` for Cloudflare's ranges and
`real_ip_header CF-Connecting-IP`, see `docs/MONITORING.md`). Do that before turning the orange cloud on, or every visitor shares one count.

The staff login lock (five wrong passwords lock the account for 15 minutes) stops guessing but also lets anyone lock a known team member out. The address ceiling above makes that
harder to do at scale; a stronger fix (a lock per address and account together, plus alerting) is a decision for later.

## Sign-in tokens

* **Signing out everywhere is immediate.** `TokensService.revokeAll` also remembers the moment in the cache for 16 minutes (`revoked-after:<kind>:<id>`); every access token issued
  at or before it is refused. So switching a team member off, changing their role, resetting their password, or a rider's "log out of all devices" take effect on the next
  request, not when the 15-minute access token runs out.
* **A new team member can do nothing but choose a password.** A one-time password produces a token marked `mcp`; the guard refuses every route except `GET /me` and
  `POST /auth/staff/change-password` with 403 `password_change_required`. This used to be only a screen in the portal, and a business account could not complete it at all
  (the route excluded the business role).
* Team sign-ins, wrong passwords, the lock and password changes are written to `staff_audit_log` (never the password).
* The admin portal keeps its tokens in `sessionStorage` (the tab only). Moving them to an HttpOnly cookie, as the website does, needs the portal on the same site as the API.
* The apps keep their tokens encrypted with a key in the Android Keystore (`core/.../data/TokenVault.kt`); the iOS app uses the Keychain.

## Uploads

See `docs/DRIVER_ONBOARDING.md` ("Files"): bytes not names, picture sizes read from the header, one stored copy of the same bytes, an allowance per person, a PDF only for the insurance policy, vehicle papers and road-worthiness certificate (the server refuses a PDF for any other document).
A PDF is served back with `nosniff` and the stored type; it is not opened by the API. Opening one in the admin portal's browser is a normal PDF viewer; if staff handle files from
strangers, treat a PDF like any attachment.

## Withdrawals (driver payouts)

Money leaves only after a second person approves it; the driver's wallet is debited at the request, so it cannot be withdrawn twice. What was added so that second person can
see a stolen sign-in (`backend/src/payments/payout-checks.ts`; the admin page **Finances, Driver payouts** shows it):

* **First payout to this account** (the driver has never been paid to that bank and account number) and **name differs from the driver's** (the account name shares fewer than two
  words with the driver's name; order, capitals, titles and middle names do not matter), as badges and again in the "are you sure" box; plus what the same driver asked for in the 24
  hours up to that request, so one large withdrawal cut into small ones is seen as one. These inform the decision; they refuse nothing.
* **A driver may have 3 withdrawals waiting at once** (`PAYOUT_MAX_OPEN`, `0` = no limit), taken one driver at a time so two taps at the same moment cannot both pass. A retry of a request that
  already went through is still answered with that request.
* **A daily ceiling per driver** (`PAYOUT_DAILY_LIMIT_KOBO`) exists but is **off until you set it**, because the right figure is a business decision. Refused and failed requests do not count.

## Dependencies

`npm audit` for the API (production dependencies only) after the 20 Oct 2026 changes:

* Fixed by `overrides` in `backend/package.json`, because NestJS 10 pins these exactly: **multer 2.4.0** (eight denial-of-service advisories in multipart parsing, on the upload route),
  **body-parser 1.20.8** and **qs 6.16.1** (query-string parsing and body-size handling, reached by every request). The upload, HTTP, draft and onboarding suites pass on them. Remove an override when
  NestJS itself carries a fixed version.
* **Not fixed, on purpose:** `@nestjs/core`, `@nestjs/platform-express`, `@nestjs/schedule` (moderate; the fix is NestJS 12, a framework upgrade that needs its own plan and testing; the advisory is about server-sent
  events, which this API does not use), `@sentry/node` and its OpenTelemetry packages (moderate; the fix is a major version; headers are capped by nginx and Node), `exceljs`, `uuid`, `gaxios`, `file-type`
  (reached only through Excel import, the Google libraries and NestJS's own file-type validator, which is not used) and `glob` (only its command-line program is affected; nothing here runs it with
  user input). Revisit when moving to NestJS 12.
* Tools used only to build and test (Jest, the Nest CLI, webpack) have further advisories; they do not ship in what runs on the server.
* The API requires Node 22 (`engines`), the version of the Docker image and of the CI.

## Still open

* Content-Security-Policy (above).
* Encrypting NIN, LASDRI and licence numbers in the database. They are plain text in `driver_applications`, `driver_identifiers` and the saved drafts; the unique index needs a
  keyed hash next to an encrypted value. A design and a migration, not a patch.
* Antivirus scanning of uploads.
* Removing the files of replaced documents (the table is append-only; needs a deliberate retention rule and a way to delete that keeps the audit promise).
