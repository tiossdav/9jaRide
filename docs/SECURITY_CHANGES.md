# Security, sign-in, rider details and help chat: what changed and how to roll it out

Backend only. The assessment and decisions are in `SECURITY_HARDENING_ASSESSMENT.md`.

## What changed

| Area | Behaviour | Default |
|---|---|---|
| Staff audit trail | Records role, client, request id, target, outcome, reason. Request bodies are reduced to a redacted summary. Requests refused for the wrong role are recorded. Team, adjustment, payout, payment-exception, settings-approval and driver-approval actions are **refused (503 `audit_unavailable`) if they cannot be recorded**. | on |
| Request id | `X-Request-Id` on every response, `requestId` in every error body. | on |
| Rider/driver password | `POST /auth/password/set`, `/change`, `/login`, `/reset`; `GET /auth/sessions`; `POST /auth/sessions/:id/revoke`; `/me` has `hasPassword`. A password alone works only on a phone already confirmed by code, otherwise `403 otp_required`. Code sign-in is unchanged. | available; no app uses it yet |
| Map errors | `/maps/route`: `400 invalid_location`, `422 no_route`, or an estimate marked `notice: map_unavailable`. Search errors carry `map_unavailable` / `map_not_configured`. | on |
| Rider details | `GET/PUT/DELETE /rider/kyc` (home address with consent), `GET /admin/riders/:id/kyc` (support, admin; audited). Never required. | off (`RIDER_KYC=ask`) |
| Security events | Rules in `security/security-events.service.ts` (`RULES`). `GET /admin/security/events`, `POST /admin/security/events/:id/review` (admin). Kept 180 days. | on |
| Help chat | `GET/POST /support/chat`, `POST /support/chat/handoff`. Fixed answers only; kept 90 days. | off (`SUPPORT_BOT=rules`) |

## Database
Migrations 061 to 065 only add columns and tables. New tables are listed in `db/roles/03_app_grants.sql`; run the grants after migrating, as usual. Rolling the code back leaves the extra columns and tables unused; there are no down migrations.

## Settings to check when deploying
- `TRUST_PROXY` must equal the number of proxies in front of the API, or the audit trail and limits record the proxy's address.
- Optional: `RIDER_KYC`, `SUPPORT_BOT`, `SECURITY_ALERT_WEBHOOK_URL`.

## The apps do not show the new route errors yet
`/maps/route` now answers `422 no_route` instead of a straight-line estimate when the map service finds no road. The Android app (`core/data/Routing.kt`) replaces **any** server error with its own straight line, so nothing breaks, but the rider still sees a straight line. The apps must handle `no_route` (show the message, do not quote) before this requirement is met. The iOS app has not been checked.

## Order of rollout
1. Staging backend (migrations, grants), then check sign-in, booking, payouts and the admin screens.
2. Production backend. Existing apps keep working: all new request fields are optional.
3. Apps: send `deviceId` and `deviceName` at sign-in, add password and phone list screens, then biometrics, rider details and chat screens.
4. Switch on `RIDER_KYC` and `SUPPORT_BOT` only after the screens exist and the wording is approved.

## Not done
- No Android, iOS, website or admin-portal screens for any of this. Biometric unlock is native app work (the phone unlocks its own stored sign-in; the server never receives biometric data).
- Staff MFA, break-glass and a finer permission table (postponed). Roles are unchanged; a test now fails if a route names no role.
- No AI provider. No rider ID or document check.
- Rider details and chat history are not part of any account-deletion process yet.
- A fare quote still uses the distance the app sends. When the app prices an estimate (`source: estimate`), it should say so.
- The sign-up "number already registered" limit is still counted per server process.
- Place search inside Nigeria but outside the service area is only refused at booking (`outside_service_area`), as before.
