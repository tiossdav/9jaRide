# GPS trail retention: monthly partitioning of `driver_location_points`

> **Superseded (27 Oct 2026).** The owner decided to keep GPS points for **7 days**, except trips that were flagged, had an SOS, or that staff chose to keep. That is built, more simply, in **`backend/db/migrations/048_gps_retention_and_reasons.sql`**: a daily job (`rides/location-retention.worker.ts`, 03:15 Lagos) calls `retire_location_points(7)`, which first copies the trail of every flagged, SOS or held trip into `trip_trail_archive` and then deletes older points in batches. No partitioning. `LOCATION_RETENTION_DAYS` changes the 7. Staff read a past route from `GET /admin/console/trips/:id/trail` (every look is audited), and keep one with `POST .../keep-trail`. The drafts this page describes (`046_location_points_partitioned`, its rollback, `047_drop_legacy_location_points` and the proposed worker) were **deleted from the repository on 27 Oct 2026** with the owner's permission: their numbers are taken by real migrations, and 046 would have renamed the table that 048 works on. The rest of this page is the original analysis, kept for the reasoning; it is in git history if the partitioned design is ever wanted.

Status: **drafted and rehearsed on a scratch database. Not applied to production, not in `backend/db/migrations/`** (the runner reads only that folder, so nothing can apply it by accident).

Files in [backend/db/proposed/](../backend/db/proposed/): `046_location_points_partitioned.sql`, `046_location_points_partitioned.rollback.sql`, `047_drop_legacy_location_points.sql`, `location-retention.worker.ts.proposed`.

Numbering: the drafts were first numbered 043 and 044; those numbers were then taken by real migrations (`043_application_drafts.sql`, `044_identity_checks.sql`, `045_upload_fingerprint.sql`), so the drafts are now **046** and **047**. Before applying, check `backend/db/migrations/` for the next free number and rename the files (and the two references inside them) if it has moved again. The runner applies files in name order and records each name, so a number that is already used, or a lower number added after a higher one has run, would be a mistake.

## 1. What exists today (inspected)

Created in `backend/db/migrations/006_scheduled_and_location.sql`:

```sql
CREATE TABLE driver_location_points (
  driver_id uuid NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL,
  location geography(Point,4326) NOT NULL,
  accuracy_m real, speed_kmh real,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, recorded_at));
CREATE INDEX driver_location_points_received ON driver_location_points (received_at); -- "for retention deletes"
```
* Foreign key: `driver_id -> users(id)`. Nothing references this table. No triggers, no views.
* **Nothing ever deletes from it** (searched all code and migrations). Live server: 134 rows today; growth is roughly one row per driver ping while on a trip.
* Every use in the application (all five; function names, because line numbers drift):
  1. `rides/location.service.ts` — `INSERT ... ON CONFLICT (driver_id, recorded_at) DO NOTHING` (offline batches uploaded twice store once).
  2. `rides/rides.service.ts` `tripEvidence` — when a trip is finished, reads the points of one driver between the trip start and "now + 60 s", and the time of the last one received, to hold the distance the phone claims against the route it recorded ([rides/trip-limits.ts](../backend/src/rides/trip-limits.ts)).
  3. `rides/rides.service.ts` `checkTripDistance` — the same window, after the trip is priced, to flag a claim well above the recorded route for staff.
  4. `rides/destination.service.ts` `driverFix` — latest point of one driver in the last `DRIVER_FIX_MAX_AGE_S` seconds.
  5. Tests only: `destination.int.spec.ts`, `scheduled.int.spec.ts`, `trip-completion.int.spec.ts`.
* Consequence: every read is "recent points for one driver", so old months are never needed for normal operation. Old data matters only as evidence (disputed or flagged trips, safety incidents).

## 2. The migration (046)

1. Rename the old table and its constraints/index to `*_legacy`.
2. Create the new `driver_location_points` **partitioned by month on `recorded_at`**: identical columns, the same primary key `(driver_id, recorded_at)` (it contains the partition key, which Postgres requires), the same foreign key, the same `received_at` index (as a partitioned index), plus a `DEFAULT` partition so a point dated outside every month never makes a driver's upload fail.
3. Create `trip_trail_archive` (evidence store, section 4).
4. Create two maintenance functions: `ensure_location_partitions(months_ahead)` and `retire_location_partitions(keep_days)`. Both are `SECURITY DEFINER` with a pinned `search_path` and `EXECUTE` revoked from PUBLIC, so the application role can call them without ever holding CREATE or DROP rights (see [DB_ROLES.md](DB_ROLES.md)).
5. Create partitions from the oldest existing month to three months ahead.
6. Copy every row, then assert `count(new) = count(legacy)`; any mismatch raises and the runner's single transaction rolls everything back, leaving the old table untouched.
7. The legacy table is **kept** until `047_drop_legacy_location_points.sql`, applied later, after a release has run cleanly.

### What is preserved
* **Data:** all rows copied with `received_at`; rehearsal compared the new table to the legacy table with `EXCEPT` in both counts: 140 rows in, 140 out, 0 differing.
* **Primary key, foreign key, index:** recreated with the same definitions (names changed only on the legacy table, which keeps the old names with a `_legacy_` prefix).
* **Application compatibility:** same table name and columns; `ON CONFLICT (driver_id, recorded_at) DO NOTHING` still works (the conflict target is a unique index containing the partition key); all SELECTs unchanged. No code change is needed for 046 to work. Rehearsal: re-inserting existing points was ignored; a point dated 2031 went to the default partition without error.
* **Privileges:** a new table has no grants for the app role; `03_app_grants.sql` grants SELECT and INSERT on the parent only (partitions inherit access through the parent).

## 3. Retention: 90 days as the starting value, pending review

* Ordinary trails older than **90 days** are dropped by whole month: `retire_location_partitions(90)` drops a monthly partition only when the **whole month** ended more than 90 days ago, so in practice points live between 90 and about 120 days. The function refuses less than 30 days.
* **The 90 days is a proposal, not a decision.** Before go-live it needs a documented privacy, business and legal review. Points to settle (not legal advice): the purpose and lawful basis for keeping location trails (distance-fraud checks, disputes, safety), the Nigeria Data Protection Act 2023 principles of data minimisation and storage limitation, how long disputes and chargebacks can realistically be raised, what the privacy notice and driver terms say (the notice in `website-next` privacy page still has TODO fields), and whether regulators or insurers require a longer period for incidents. The recordings feature already uses 90 days (`RECORDINGS_RETENTION_DAYS` default), so keeping both at 90 is consistent.
* The value is a parameter. Shorter retention needs no migration.

## 4. Disputed trips, safety incidents and other preservation

Before a month is dropped, `retire_location_partitions` copies into `trip_trail_archive` the points of every ride that **was flagged by the distance check** (`trip_distance_checks.flagged`) **or had an SOS** (`sos_events.ride_id`). A ride's window is its first to last status change, plus 30 s before and 60 s after (the same slack the distance check uses). Rehearsal: one flagged trip with 20 points in August survived the August partition being dropped; the 50 unrelated August points and the July points were removed.

Not yet covered, and what to decide:
* **Disputes raised by a rider or driver** (support ticket, payment dispute, insurance claim) without a flag or SOS. Proposal: add a `legal_hold boolean` on `rides` (or a small `trail_holds(ride_id, reason, set_by, set_at)` table) that staff can set from the console, and include `EXISTS (... trail_holds ...)` in the archive query. This is a small additive change; it needs your decision on who may set holds and how holds are released.
* **A hold must be placed before the month is dropped.** For a dispute that arrives after 90-120 days, the trail is gone unless the ride was flagged. State this in the terms.
* The archive itself needs its own retention rule (for example, delete when the case is closed or after N years). It is deliberately not auto-purged yet.
* Access to the archive should be limited to admins and audited like recordings; the app role currently has no access to it, so any viewing feature must be added deliberately.

## 5. Operational risks and how they are handled

| Risk | Handling |
|---|---|
| `ALTER TABLE ... RENAME` and the copy take locks; writes to the table block during the migration | The runner already runs migrations at startup before the server listens. With the real table at tens of thousands of rows the copy is seconds. **Before production, check the row count** (`select count(*), pg_size_pretty(pg_total_relation_size('driver_location_points'))`); above about 5 million rows, switch to a batched copy and a maintenance window. |
| Inserts for a month with no partition | A DEFAULT partition accepts them. `ensure_location_partitions` moves stray rows into a proper partition when it creates the month (tested). Pre-creating 3 months ahead means an unattended job could stop for 3 months with no failure. |
| The maintenance job not running | Needs a daily worker (see `location-retention.worker.ts.proposed`: advisory-locked, calls `ensure(3)` and `retire(90)`). If it never runs the table just keeps growing (today's behaviour) and the default partition absorbs late months. Alert if `driver_location_points_default` is not empty. |
| Dropping data by mistake | The function only drops partitions whose name matches the monthly pattern and whose upper bound is older than `keep_days` (minimum 30); the default partition is never dropped. Take a backup first; the first real retire run should be done by hand and checked. |
| Partitioned tables change plans | Every query filters on `driver_id` and `recorded_at`, so partition pruning applies. Tables are small; re-check with `EXPLAIN` after migration on the real data. |
| Monthly boundaries are in UTC | Documented in the functions. Lagos is UTC+1, so a point recorded at 00:30 local on the 1st lands in the previous UTC month. Harmless for retention. |
| `FK -> users` on a partitioned table | Supported by PostgreSQL 12+. The rehearsal ran on PostgreSQL 16; production (Neon) and CI now run **18**, so repeat the rehearsal on a copy of the Neon database (or a branch) before applying. |
| Disk: legacy table doubles the data until 047 | Negligible now (160 kB in dev). |

## 6. Rollback

* **Before 046 commits:** automatic. Any error rolls back the transaction.
* **After 046, before 047:** run `046_location_points_partitioned.rollback.sql` as the migrator. It copies rows recorded since the migration back into the legacy table (`ON CONFLICT DO NOTHING`), drops the partitioned table and functions, renames the legacy table, its constraints and its index back, and removes the migration record. `trip_trail_archive` is left in place on purpose (evidence). Rehearsed: 142 rows (140 original + 2 new) were back in the original table with the original index names, and the migration re-applied cleanly afterwards.
* **Application rollback:** an older application image works unchanged against the new table because the name, columns and key are the same. This is the point of doing 046 and 047 as separate steps (expand, then contract): the code never has to be rolled back because of 046.
* **After 047:** the legacy table is gone; rollback means restoring from backup. Apply 047 only after at least one release cycle and a verified backup.

## 7. Procedure when you approve

1. Decide the retention period and the hold rule (section 3, 4); update the privacy text.
2. Back up (see [BACKUPS.md](BACKUPS.md)) and record the row count.
3. Rehearse on a restored copy (the restore drill gives you one) that runs the same PostgreSQL version as production: apply 046, run the integration suite, run `retire_location_partitions(90)` by hand.
4. Copy `046_*.sql` to `backend/db/migrations/` (the file is already written for the runner; use the next free number if it has moved), add the worker, and deploy in a quiet period.
5. Watch: application logs, `driver_location_points_default` empty, location uploads succeeding.
6. After a clean release: apply `047`.
