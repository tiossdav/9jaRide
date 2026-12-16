# Security, sign-in, support and rider-check work: current state, gaps, and the plan

Status: **assessment only. No application code has been changed.** It follows the "before you change code" steps of `SECURITY_AUTH_SUPPORT_KYC_IMPLEMENTATION_PROMPT.md`. Every statement below was read from the code on 2026-12-08; file paths are given so each can be checked.

## 1. What exists today

### Sign-in and sessions
| Topic | Today | Where |
|---|---|---|
| Rider / driver sign-in | Code by SMS (or by email to the address already on the account). 40 requests / 10 min per address to ask, 60 to verify. A number with no account gets a 10-minute registration ticket and finishes with `POST /auth/register`. The role is fixed at registration. | `backend/src/auth/auth.controller.ts`, `auth.service.ts`, `otp.service.ts` |
| Tokens | Access token HS256, 15 min. Refresh token random 32 bytes, stored as a SHA-256 hash, **single use**, rotated, with a 30 s reuse grace. Reuse outside the grace revokes the whole login family. Riders/drivers 30 days, staff 12 hours. | `auth/tokens.service.ts`, `auth.types.ts` |
| Sign out | `/auth/logout` (one login family), `/auth/logout-all` (everything, and access tokens issued before that moment are refused through a cache key). Suspended users are refused at once. | `tokens.service.ts`, `auth.guard.ts` |
| Passwords | **Staff only.** scrypt, 16-byte salt, constant-time compare, dummy hash for unknown emails, 5 wrong passwords lock the account for 15 minutes, min 12 characters with letters and numbers, forced change on first sign-in. Riders and drivers have **no password**. | `auth.service.ts` |
| Devices | A driver may send a `deviceId` on the location flow. It is held in the cache to stop two phones reporting as one driver. It is **not** an authentication factor and nothing lists or revokes devices. Sessions (`auth_sessions`) have no device name, last-used time or IP. | `rides/location.service.ts`, `db/migrations/004_auth.sql` |
| MFA | **None**, for staff or anyone. | |

### Staff roles and authorization
- Roles in the code: `rider`, `driver`, `support`, `finance`, `admin`, `business` (`auth/auth.types.ts`). There is **no "super admin"** and no unnamed third role.
- Authorization is a global guard (`AuthGuard`): every route needs a valid token unless marked `@Public()`, and `@Roles(...)` limits it. Forgetting a decorator **fails closed** for authentication, but a route with no `@Roles` is open to *any signed-in user of any kind*, so each staff route must name its roles.
- Counts of `@Roles(...)` on controller routes: admin only 35, driver 30, rider 18, finance+admin 15, rider+driver 13, support+finance+admin 9, support+admin 6, admin+business 5, others 1 each.
- Team management (invite, change role, activate, reset password) is admin only (`team/team.controller.ts`).

### Audit trail
- `staff_audit_log` is append-only (a trigger forbids update and delete). Columns: staff id, method, path, params (JSON), status, IP, time (`db/migrations/004_auth.sql`).
- Written by `StaffAuditInterceptor` for every staff request that changes something, and for GET routes marked `@AuditReads` (driver application, documents, trip trail, customer/driver CSV exports, person view) (`common/audit.interceptor.ts`). Login success, failure and lockout are written by `AuthService`.
- 17 controllers use the interceptor. Two staff-reachable controllers do not: `maps` and `auth` (auth writes its own lines).

### Support
- Riders and drivers raise a ticket (topic, message, optional ride) with an idempotency key and list their own. Support/admin take, note, resolve. Notes are append-only. Urgency and sentiment triage exist. **No chat, no bot.** (`support/*`, `db/migrations/014_support.sql`)

### Identity checks
- Driver onboarding only: NIN (`nin/`) and licence (`verification/`, QoreID). The driver's own licence-check endpoint is disabled. **No rider identity check exists.**

### Maps and routes
- `MapsService.route()` **never throws**: on any provider error or no provider, it returns `estimateRoute()` (straight line plus allowance, `source: 'estimate'`). Place search returns 503 on provider failure. Invalid coordinates return 400. (`maps/maps.service.ts`)
- The estimate fallback is also used by `rides.service.ts` (gap-distance during trip reconstruction, with its own further fallback) and `destination.service.ts`. **Whether the fare quote itself can be priced from an estimate is not yet traced** (see 4, item 7).

## 2. Gaps against the requirements

| # | Gap | Evidence |
|---|---|---|
| G1 | Audit log stores `JSON.stringify({params, body})` of the **raw request body**. Anything a client sends is kept, with no allowlist or redaction. | `audit.interceptor.ts` |
| G2 | The audit row has no role at the time, user agent, request id, target record, outcome label, or reason. | table above |
| G3 | **Denials by the guard are not audited.** The guard runs before the interceptor, so a wrong-role 403 never reaches it; only errors thrown inside a handler are logged. | `auth.guard.ts` vs `audit.interceptor.ts` |
| G4 | The audit write errors are only logged; a lost write is silent. | `.catch(... log.error)` |
| G5 | IP comes from `req.ip`. It is only correct when `TRUST_PROXY` is set to the real number of proxies (`main.ts`). Behind Render/Vercel the setting must be checked, or every row shows the proxy. | `main.ts:17` |
| G6 | No MFA, no step-up, no break-glass, no staff session list. | |
| G7 | Riders/drivers cannot set a password, and there is no list of their signed-in devices or "sign out this device". | |
| G8 | The sign-up existence check is limited by an **in-memory map** per process, so limits do not hold across several instances. | `auth.service.ts` `signupChecks` |
| G9 | No security-event table, no risk rules, no alerting. | |
| G10 | No chatbot, no support-chat storage. | |
| G11 | No rider KYC. | |
| G12 | A missing route and a provider outage look the same to the caller of `route()`. No stable error codes for place-not-found, outside-service-area, no-route, provider-down. | `maps.service.ts` |

## 3. Proposed role mapping (needs your decision)

The code has four staff roles. I propose **keeping them and adding a permission layer on top**, not renaming anything.

| Requested name | Proposed mapping | Notes |
|---|---|---|
| **Support** | existing `support` | Tickets, notes, resolution, read-only customer view. Stays without finance, settings or team. |
| **Super Admin** | existing `admin` | Team, settings, role changes, audit, all high-impact actions. Gets mandatory MFA and the break-glass rules. |
| **Third role** | **your choice**, see question 1 | Most likely the existing `finance` (payouts, adjustments, payments, with dual approval kept). `business` is a customer-business login, not an internal staff role, so I would not use it. |

Compatibility: every existing `@Roles(...)` line keeps working unchanged. New fine-grained permissions (for example `support.read_pii`, `finance.approve`, `team.manage`) are added as a table mapping role to permissions, read by one new decorator, and rolled out route by route. No route is widened. Today's `admin` stays able to do everything it does now, so nobody loses access.

## 4. Plan, in small reviewable pieces (each its own branch and pull request)

1. **Audit hardening (first, because everything else relies on it).** Allowlist per route instead of raw bodies; add role, user agent, request id, target, outcome, reason; log guard denials; high-risk events fail the request if the audit write fails; verify and document `TRUST_PROXY`. Migration is additive (new nullable columns). Existing rows untouched.
2. **Staff MFA and step-up.** TOTP (authenticator app) with hashed recovery codes; required for `admin`; step-up for sensitive actions; staff session list and revoke; role/MFA/session changes audited. Break-glass: named elevation, reason, short expiry, second approver, alert.
3. **Rider/driver password and device sessions.** Password set after first OTP, password sign-in, OTP for new device / reset / suspicious sign-in; add device label, last-used and revoke to `auth_sessions`; "sign out this device / all". Server never sees biometrics. **Mobile biometric unlock is native work in the Android and iOS apps, not in this change.**
4. **Security events and risk rules.** One events table, explainable rules (failed sign-ins, OTP abuse, rapid device switching, place/route probing, odd admin access), graduated response (allow, challenge, throttle, flag). Moves the in-memory counters into the cache.
5. **Support chatbot.** Extends the ticket flow, per-user data only, no privileged actions, human hand-off, provider-down fallback. **Blocked on question 4.**
6. **Rider KYC.** Built behind a flag, **off by default**, no rider is blocked. **Blocked on question 5.**
7. **Route and place errors.** Stable codes `place_not_found`, `outside_service_area`, `no_route`, `map_unavailable`; never price a fare from a straight-line estimate without saying so; first trace exactly where `maps.route()` feeds the quote. Dispatch and fare maths unchanged.

Each piece gets tests, migrations with grants (`backend/db/roles/03_app_grants.sql` must list every new table), and a rollback note.

## 5. Decisions I need from you

1. **Who is the third role?** `finance`, or a new one (name and what it can do)?
2. **Staff MFA method.** Authenticator-app codes (TOTP) are what I would build first. Passkeys/security keys (phishing-resistant) are stronger but larger. Which do you want for the first release?
3. **Break-glass.** Who may approve, and for how long should elevated access last (I suggest 30 minutes)?
4. **Chatbot.** Which AI provider may receive support messages, and may any personal data be sent to it? Without an answer I will build only the rules-based part (fixed help answers and hand-off).
5. **Rider KYC.** Is any rider check legally or commercially required, and which one (NIN, phone-only, none)? Which provider? Until answered it stays off.
6. **Audit failure policy.** If the audit write fails on a money or role change, should the action be refused (my recommendation) or allowed with an alert?
7. **Rollout.** Should the rider/driver password be optional at first (recommended, so nobody is locked out) and required later?

## 6. Not doable from the backend and admin site alone

- Biometric sign-in on phones (Android Keystore, Apple Keychain): the Android and iOS apps.
- Malware detection: the server can only collect weak signals; client integrity checks are bypassable.
- Rider KYC provider contract and the legal basis.
- AI provider contract for the chatbot.
- Setting `TRUST_PROXY` correctly on Render/Vercel and delivering alerts (email/Slack): infrastructure.

## 7. Existing behaviour I will protect (regression list)

Dispatch invariants, wallet/ledger and Paystack idempotency, payout dual approval, SOS and safety flows, driver application review, existing support tickets and the admin ticket screens, the service-area configuration, the website's HttpOnly session cookie, the driver `deviceId` conflict check, and the response shapes the Android, iOS and web clients already read.

## 8. Decisions recorded (2026-12-08)

| # | Decision | Effect on the plan |
|---|---|---|
| 1 | Only **Support** and **Super Admin** (the existing `admin`) are needed. No new third role. | No role is added or renamed. `finance` and `business` keep working unchanged. |
| 2 | Staff MFA **waits**. | Plan item 2 is postponed. Break-glass is tied to MFA, so it waits too. |
| 3 | Break-glass approvers: Support and Super Admin was suggested. | Postponed with MFA. Recommendation: approvals by Super Admin only. To be confirmed. |
| 4 | Chatbot: not understood yet. | Explained to the owner; stays blocked until decided. |
| 5 | Rider KYC is **light**: home address and basic details, no ID document. | Built behind a flag; whether it blocks booking is still to be confirmed. |
| 6 | Audit write fails on a money or role change: **refuse the action**. | Applied in plan item 1. |
| 7 | Password and biometrics are **optional after the first successful OTP sign-in**. | Applied in plan item 3. OTP stays for new devices and recovery. |
