# Moving the backend from Postgres to MongoDB

Decided: the backend moves to MongoDB on **MongoDB Atlas** (a replica set, which transactions need). Backend features are **frozen** (bug fixes only on the Postgres backend) until the move is finished. The Postgres backend stays the live release until the MongoDB one passes the same tests.

This page is stage 1, the design. It is written to be argued with before any code moves.

## What is being moved (measured 31 Oct 2026)

| | |
|---|---|
| Backend files that run SQL | 57 (741 `query(...)` calls) |
| Tables | 85 |
| Database functions and triggers | 50 |
| Partial unique indexes | about 20 |
| Integration suites written against Postgres | 44 |
| Non-test backend code | about 16,800 lines |
| PostGIS use | `ST_MakePoint`, `ST_SetSRID`, `ST_X`, `ST_Y` only (points in and out) |

The heaviest files, which are the hardest to port: `fleet.service` (61 queries), `driver-applications.service` (59), `rides.service` (46), `vehicle-savings.service` (35), `bonus.module` (30), `dispatch.service` (29), `messages.service` (25), `ledger.service` (19).

## Principles

1. **Parity first, redesign later.** One collection per table, with the same field names (snake_case kept), the same ids and the same behaviour. That keeps the 741 queries translatable one by one and lets the 44 test suites be converted instead of rewritten. Embedding and other MongoDB-style optimisations come after parity, if at all. One exception: `ride_fare_lines` is embedded as `lines` inside `ride_fares`, because the lines are written once, with the fare, and never change.
2. **Ids stay as they are.** Every `_id` is the same UUID string the API already hands out, so apps, links and the data copy do not change. Money stays integer kobo (stored as 64-bit integers, read as numbers; every amount in this system is far below 2^53). Times are `Date`.
3. **The Postgres backend is not touched** except for bug fixes. The MongoDB version lives in the same repository behind one data-access seam per module, and is switched by configuration, so both can run through the same tests.
4. **No new feature work on the backend** until cutover.

## The honest part: what the database used to guarantee

Postgres enforces money and history rules inside the database. MongoDB cannot do all of that the same way. Each rule needs a replacement, and some replacements are weaker. These are the 50 functions and triggers, grouped.

| Rule today | How MongoDB will enforce it | Strength |
|---|---|---|
| **Append-only** tables (`ledger_entries`, `ledger_transactions`, `ride_fares`, `ride_ratings`, `ride_messages`, `staff_audit_log`, `sos_timeline`, `support_notes`, `user_status_events`, `vehicle_status_events`, `vehicle_deductions`, `vehicle_payment_*`, `provider_events`, `exception_resolutions`, `uploaded_files`, `file_blobs`) | The API's database user gets insert and find only on these collections, using an Atlas custom role (no update, no remove). A separate maintenance user does retention work. The repository classes for them have no update or delete method. | Strong when the role is set up; the role must be created in Atlas and tested |
| **Freeze once approved or decided** (`pricing_versions`, `setting_versions`, `driver_applications`, `ledger_adjustments`, `payout_requests`) | Every update carries the filter `{ approved_at: null }` (or the decided state), so a frozen document matches nothing. Approval itself is one atomic `findOneAndUpdate`. | Application-level. A bug in a new query could bypass it, so each module gets a test that tries to edit a frozen document. |
| **Ledger transactions must balance** (`assert_transaction_balanced`) | Posting happens only through the ledger service in one transaction: the transaction document and its entries are inserted together, the sum is checked in code before commit, and idempotency stays by unique transaction key. A nightly check re-sums every transaction and every account. | Application-level plus a nightly proof |
| **Account balances never negative** where required | Balance document updated with a conditional filter inside the same transaction. | Equivalent |
| **Fare lines must match the total** (`assert_fare_lines_match_total`) | Checked when the fare is written (lines are embedded, so one insert). | Equivalent |
| **One active ride per driver, one waiting per driver, one live plan per driver, one open application, and the other partial unique indexes** | Unique indexes with a partial filter. MongoDB's partial filter cannot say "status IN (...)", so each state is kept as a boolean (`is_live`, `is_open`) set and cleared with the status in the same update. | Equivalent, with one extra field each |
| **Single driver per vehicle, vehicle category rule, assignment history** | Unique partial index plus checks inside the transaction that changes the assignment. | Equivalent |
| **Announce ride status** (`LISTEN ride_status` for push notifications) | A change stream on `ride_status_history` inserts. Needs a replica set, which Atlas gives. | Equivalent; resumes from a stored token after a restart |
| **Advisory locks** (payout, reconciliation, retention, licence check) | A `locks` collection: one document per lock key with an owner and an expiry, taken with an atomic upsert. | Equivalent for these uses |
| **`FOR UPDATE SKIP LOCKED`** (scheduled rides, payouts) | `findOneAndUpdate` that claims one document by setting a `claimed_by` and `claimed_until`. | Equivalent |
| **Retention** (`retire_location_points`, trail archive) | A TTL index on the GPS points, plus a job that archives flagged, SOS and kept trips first (same order as today). | Equivalent |
| **Foreign keys** | None in MongoDB. Deleting is rare in this system (most tables are append-only), so the cases that remain get explicit checks. A nightly job reports any orphaned reference. | Weaker; covered by the check |
| **CHECK constraints** (about 150) | Atlas JSON Schema validators on each collection for types, ranges and enums, plus the same validation in code. | Equivalent for field rules |

Summary: nothing that protects money is lost, but five rules move from "the database refuses" to "the code refuses, tested, and a nightly check proves it". That is the real cost of this move, and the reason the ledger is ported and proven before anything else.

## Table to collection map

Same name unless noted. Group, then the work order that follows.

- **People and sessions:** `users`, `staff_users`, `auth_sessions`, `otp_challenges`, `email_verifications`, `verified_emails`, `push_tokens`, `driver_identifiers`, `user_status_events`, `staff_audit_log`
- **Money:** `ledger_accounts`, `ledger_transactions`, `ledger_entries`, `wallet_holds`, `ledger_adjustments`, `exception_resolutions`, `payment_intents`, `provider_events`, `payout_requests`, `driver_payout_accounts`, `stakeholder_payouts`, `reconciliation_runs`, `reconciliation_findings`
- **Fees and settings:** `pricing_versions`, `setting_versions`, `app_config`, `asset_types`, `promo_codes`, `home_cards`
- **Rides:** `rides`, `ride_status_history`, `ride_offers`, `fare_quotes`, `ride_fares` (with embedded `lines`), `ride_schedules`, `ride_tracking`, `ride_extensions`, `ride_destination_changes`, `ride_stopovers`, `ride_ratings`, `ride_messages`, `ride_chat_reads`, `trip_distance_checks`, `trip_reviews`, `trip_safety_checks`, `rider_flags`
- **Location (large, short-lived):** `driver_location_points` and `rider_location_points` (GeoJSON `Point` with a `2dsphere` index and a TTL index), `trip_trail_archive`, `trip_trail_holds`, `driver_heading_spots`, `driver_destination_uses`
- **Safety and support:** `sos_events`, `sos_timeline`, `support_tickets`, `support_notes`, `trip_recordings`, `driver_recording_consents`
- **Drivers and verification:** `driver_applications`, `application_documents`, `application_drafts`, `identity_checks`, `uploaded_files`
- **Fleet and vehicle money:** `vehicles`, `vehicle_status_events`, `fleet_vehicles`, `fleet_vehicle_images`, `vehicle_assignments`, `vehicle_owners`, `businesses`, `vehicle_deductions`, `vehicle_arrangements`, `vehicle_plans`, `vehicle_plan_payments`, `vehicle_payment_plans`, `vehicle_payment_contributions`, `vehicle_payment_events`
- **Bonus:** `bonus_rules`, `bonus_awards`, `referrals`, `bonus_settings`
- **Messages:** `user_messages`, `message_deliveries`
- **Not a collection:** `file_blobs`. File bytes move out of the database to S3-compatible object storage, using the existing `FILE_STORAGE` seam, because a MongoDB document is limited to 16 MB and keeping files in the database is what made storage grow.
- **New:** `locks` (see the advisory lock row above), `change_stream_tokens`.

## Technical choices

- Official `mongodb` Node driver (not an ORM), one repository class per collection, one `withTransaction` helper that retries on transient errors.
- Index and validator setup replaces the SQL migrations: numbered, additive scripts run at start, with the same migration lint idea (a destructive change needs an approval marker).
- Tests: `MongoMemoryReplSet` (a real in-process replica set) for local runs and CI, so the converted integration suites run the same way as today. A separate smoke run against an Atlas test cluster before cutover.
- Heavy reporting (`performance`, `console`, earnings, driver trip log) uses aggregation pipelines. The few that need many joins read the pieces and combine them in code. These are the slowest to port and the most likely to differ in edge cases, so each gets a parity test that compares results with the Postgres backend on the same data.

## Order of work

Each stage is its own pull request; each module's tests must pass on MongoDB before the next begins.

| Stage | Contents |
|---|---|
| 1 | This design |
| 2 | Foundation: connection, transactions helper, index and validator runner, `locks`, change-stream runner, test harness and CI |
| 3 | People and sessions: users, login, OTP, staff, push tokens |
| 4 | **Ledger and payments**, with the nightly proof job and the frozen-document tests. Money is proven before anything else uses it. |
| 5 | Fees and settings, promo, asset types |
| 6 | Rides, dispatch, offers, tracking, location, scheduled rides, stopover, trip safety, chat |
| 7 | Safety, SOS, support, sentiment, messages, recordings |
| 8 | Driver onboarding, applications, verification, files (to object storage) |
| 9 | Fleet, vehicles, savings, payment plans, bonus, referrals, performance |
| 10 | Console and admin reads, reports |
| 11 | Data copy script (Postgres to MongoDB, with row counts, ledger totals and sample comparisons), load test, cutover and rollback plan |

## Cutover and rollback

- Copy the data with the script while the Postgres backend is still live; run it again at the cutover to catch the difference.
- Verify: every table's row count, every ledger account's balance, every transaction's balance, and a sample of rides, fares and receipts compared field by field.
- Keep the Postgres database untouched and read-only for at least two weeks after cutover. Rollback is switching the configuration back, then replaying any writes made on MongoDB in the meantime (a script written and rehearsed before cutover, not after).

## Risks

1. The integrity rules above are enforced by code, not the database. Mitigation: Atlas roles for append-only, tests that try to break each rule, and the nightly proof.
2. Joins and aggregates in reports can behave differently at the edges (null handling, ordering, time zones). Mitigation: parity tests on real data.
3. Atlas custom roles and the validators are configuration outside the code. They must be created per environment from a script in the repository, not by hand.
4. This is weeks of work with the backend frozen. Staging stays on Postgres until a stage is complete.

## Open points for review

- Is the "parity first" principle acceptable, or do you want the data model redesigned in the same move? (Redesigning roughly doubles the work and the risk.)
- Confirm file storage: S3-compatible object storage (which provider?) in place of storing files in the database.
