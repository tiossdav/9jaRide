# Load test: how many trips at once?

`backend/scripts/load-test.ts` drives the whole trip journey through the same HTTP calls the apps make, against a running server and **its own database** (never production). It answers one question: *with N trips in progress at once, does the API keep up, and what runs out first?*

## What it does

1. **provision** (once): N riders and N drivers sign up. Each driver applies with six documents and a support account approves them, so every driver is a real, approved one.
2. **run**: every driver goes online, sends a position every 4 s and waits for an offer on the 20-second long poll the app uses. Every rider books a cash trip, polls it every 5 s (10 s after the driver has arrived), and when it ends rates it and books the next. Each trip lasts `DRIVE` seconds in transit. Riders and drivers are spread over a 32 x 32 grid so trips do not all queue for the same few drivers.

It prints, for each call, how many were made and how long they took (p50, p95, p99), how many failed (a 5xx or no answer) or were rejected (a 4xx); how many trips were **really** in progress at once (counted in the database); how long a rider waited for a driver; and how busy the API process, Postgres and the load generator itself were. Only the full-load part is counted, not the ramp-up.

## How to run it

```
# a database of its own, migrated, with the starting fares
createdb jaride_load && cd backend
DATABASE_URL=postgres://jaride:jaride@localhost:5432/jaride_load npx ts-node scripts/migrate.ts
# then insertStartingFares(...) from scripts/starting-fares.ts, as the browser-test setup does

# the server, with the switches the integration tests use (a second terminal)
PORT=3400 DATABASE_URL=... REDIS_URL=redis://localhost:6379/3 JWT_SECRET=<32+ characters> \
  OTP_MODE=test RATE_LIMIT=off TRIP_METRIC_LIMITS=off FARE_HOLD_MULTIPLIER=0 \
  TRUST_PROXY=1 OTP_COOLDOWN_SECONDS=0 ACCESS_TOKEN_SECONDS=28800 node dist/src/main.js

# the people (once; saved to STATE_FILE), then the run
export DATABASE_URL=... BASE=http://localhost:3400 STATE_FILE=/tmp/9jaride-load-actors.json
N=1000 npx ts-node scripts/load-test.ts provision
N=1000 RAMP=45 HOLD=120 DRIVE=40 API_PID=$(pgrep -f dist/src/main.js) npx ts-node scripts/load-test.ts run
```

`TRUST_PROXY=1` matters: the sign-in code service limits requests per source address even with `RATE_LIMIT=off`, and the script sends a different forwarded address for each sign-up (as the integration tests do). After a run, mark leftover trips cancelled and empty the cache before the next one.

## Results (10 Nov 2026)

One Apple M1 Pro (8 cores, 16 GB) running **everything**: the API (one Node 26 process, the default database pool of 20), Postgres 17.11, Valkey, and the load generator. Real Postgres, Valkey, the real code paths and the real HTTP calls; SMS, e-mail, Paystack and Mapbox are not called (they are stand-ins or not configured). Each run: 45 to 60 s ramp, then 120 s at full load, each trip 40 s in transit.

| | **A** 1000 trips, new database | **C** 1000 trips, mature database, **no** new indexes | **D** 1000 trips, mature database, **with** the indexes (PR #92) | **E** 2500 trips, with the indexes |
|---|---|---|---|---|
| Trips in progress at once (avg / max) | 853 / 962 | 406 / 499 | **854 / 962** | 2050 / 2251 |
| Trips finished in the 2 minutes | 2,249 | **14** | **2,244** | 5,808 |
| Requests per second | 573 | 387 | **573** | 1,397 |
| Requests that failed | **0%** | **22.5%** | **0%** | 0.55% |
| Rider poll p50 / p95 / p99 | 5 / 62 / 101 ms | **6,523 / 21,189 / 26,491 ms** | 8 / 90 / 321 ms | 22 / 2,253 / 2,623 ms |
| Wait for a driver (p50 / p95) | 5 / 5 s | 61 / 151 s | **5 / 5.1 s** | 5 / 7.1 s |
| API process CPU (avg / max, of one core) | 29 / 34% | 19 / 26% | 29 / 36% | **58 / 92%** |
| Postgres CPU (avg / max, all processes) | 83 / 108% | **564 / 693%** | 64 / 96% | 126 / 256% |
| Database connections busy (of 20) | 5 | **20 (full)** | 2 | 18 |

"Mature database" = 1.4 million status-history rows (about 200,000 finished trips) and 200,000 wallet holds added to the scratch database, as a service would have after a few months. "Wait for a driver" is 5 s because dispatch looks for a driver on a 5-second tick.

### What it says

1. **1000 trips at once work, with room to spare.** With the indexes: no failed request, every rider matched within one dispatch tick, the API using about 30% of one core and the database well under one core.
2. **The thing that would have broken first was one missing index, not the servers.** The status history of a ride (`ride_status_history`, asked on every poll) had no index on `ride_id`. In run A the table held only 18,000 rows yet was read in full **83,656 times (841 million rows)**. On the mature database (run C) the same test collapsed: 22.5% of requests failed, 14 trips finished instead of 2,244, Postgres used 5.6 cores and the connection pool stayed full. Migration 058 (PR #92) fixes it; run D is the proof. A small test database hides this completely, which is why it was never seen.
3. **Where the limit is.** At 2500 trips (2,050 on average) it still runs, with 0.55% of requests failing (mostly the position uploads and rider polls), p95 for a poll above two seconds, and the API process peaking at 92% of one core with 18 of 20 database connections busy. So on this setup the knee is about **2,000 trips at once**, and it is the single Node process and the 20-connection pool that give out first, not the database.

### What it does *not* tell you

- **The production hardware is different.** This is one fast laptop with the database on the same machine. A managed database (Neon, RDS) is a network hop away, adding a millisecond or more to every query; with about ten queries to a request, the pool of 20 then holds each connection longer, so the real knee is lower than 2,000. Run the same script from a second machine against a staging server with the real database before trusting a number for production.
- The load generator shared the machine (its own event loop stalled at most 0.5 s, so it was not the limit, but it did compete for the CPU).
- No real SMS, e-mail, payment or map calls, no push notifications, no photo or audio uploads during trips, no admin portal traffic, and no wallet-paid trips (cash only). Each of those adds load.
- One API process. Two behind the load balancer were **not** tested (the dispatch and safety workers use advisory locks so they should not double-run, but that was not exercised under load).
- Two minutes at full load, not hours: memory growth (peak 350 MB) and slow leaks need a longer run.

### What to do with it

- Merge PR #92 (the two indexes) **before** the service grows. Building an index briefly blocks writes to the table; it takes milliseconds today and seconds once the table has millions of rows.
- Before launch, repeat run D and E against the real staging stack from another machine, with `PG_POOL_MAX` raised (for example to 40) and a second API instance, and keep the numbers in this file.
- Watch two numbers in production: database connections in use (close to the pool size means the pool is the limit) and the API process CPU (close to one core means a second instance is due).
