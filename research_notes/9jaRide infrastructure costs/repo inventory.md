# Repository infrastructure inventory

## What infrastructure is already documented as chosen or in use?

### Takeaway
The documented architecture centers on one Hostinger KVM VPS for the API, with static hosting for the admin and public website, and Neon PostgreSQL as the chosen managed database. Valkey remains a small cache service; Firebase Cloud Messaging, maps, SMS/email, payments, monitoring, backups, domain/DNS, and TLS are dependencies or operational add-ons. The documentation has conflicting and time-sensitive status notes, so verify the live account/server state before treating every line as current.

### Cited Findings
- The Hostinger deployment publishes the API only on loopback at `127.0.0.1:3101`; its original compose stack includes Postgres/PostGIS and Valkey containers, and persistent volumes for database, cache, uploads, and recordings. [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L1-L5) [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L12-L34) [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L36-L53) [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L119-L127)
- `docker-compose.neon.yml` switches the API to Neon using direct app and migrator connection strings, and sets uploaded file storage to the database. [docker-compose.neon.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.neon.yml#L1-L23)
- `docs/NEON.md` records the owner’s decision for Neon-only DB, uploaded-file storage, and PITR, explicitly rejecting Backblaze and Cloudinary at that point. It also records a production migration to Neon and a later nightly local dump; the opening text says nothing had been done, which conflicts with its later dated status sections. [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L1-L15) [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L98-L115)
- A dated production plan reported a Hostinger server with 2 vCPU, 8 GB RAM, and 97 GB disk; it also advised deferring a second VPS and load balancer until measured resource/latency thresholds or a failover requirement. These are dated measurements/recommendations, not a current provider-console check. [PRODUCTION_PLAN.md](/Users/mac/Documents/9jaRide/docs/PRODUCTION_PLAN.md#L17-L22) [PRODUCTION_PLAN.md](/Users/mac/Documents/9jaRide/docs/PRODUCTION_PLAN.md#L124-L138)
- Render is configured as a separate TEST/staging environment with a free Postgres database, free key-value cache, free API, and static admin/website. Its own comments warn that the free database is deleted after 30 days and the API sleeps after inactivity. [render.yaml](/Users/mac/Documents/9jaRide/render.yaml#L1-L27) [render.yaml](/Users/mac/Documents/9jaRide/render.yaml#L80-L118)
- Website and admin are independently buildable static frontends; the public Next website exports static files and admin uses Vite. [next.config.ts](/Users/mac/Documents/9jaRide/website-next/next.config.ts#L1-L16) [package.json](/Users/mac/Documents/9jaRide/admin/package.json#L1-L21) [package.json](/Users/mac/Documents/9jaRide/website-next/package.json#L1-L23)

### Inferences
- A load balancer is not required for the current single-origin deployment. It would add little value unless introducing multiple API instances, maintenance/failover, or traffic distribution; current production plan explicitly deferred one.
- KVM 2 vs KVM 4 choice should be based on actual measured production usage and headroom. The repository’s dated workload snapshot was small, but it should not be mistaken for current telemetry.
- Neon is the written database choice, but repository status conflicts mean confirm both the provider dashboard and production `.env` before pricing the final architecture.

### Gaps
- Current Hostinger invoice/renewal price, exact KVM SKU, contract term, tax, region, and current resource usage are not in the repository.
- Current Neon plan, billing metrics, compute utilization, storage, retention window, and backup/PITR settings need checking in the owner’s account.

## Which services does the project depend on, and which are optional?

### Takeaway
The app can run without several integrations, but those fallback modes remove important production behavior. The steady-state baseline is a VPS plus managed Postgres (or self-hosted Postgres), a cache, and web hosting; the largest variable bills will likely be messaging, maps, payment processing, and any storage/observability add-ons, depending on adoption and usage.

### Cited Findings
- Valkey/Redis is used for live driver positions, ride offers, rate limits, and locks; Render describes the same intended cache uses. [render.yaml](/Users/mac/Documents/9jaRide/render.yaml#L12-L18) [dispatch.types.ts](/Users/mac/Documents/9jaRide/backend/src/dispatch/dispatch.types.ts)
- Firebase is wired for push notifications via a service account; if it is absent, the backend logs that push is off and returns without sending. [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L108-L118) [push.service.ts](/Users/mac/Documents/9jaRide/backend/src/push/push.service.ts#L27-L56)
- Maps can use Mapbox or Google Maps APIs; without a provider, place search is unavailable and routes fall back to a marked straight-line estimate. [backend/.env.example](/Users/mac/Documents/9jaRide/backend/.env.example#L70-L76)
- Paystack is an external payment dependency for top-ups/payout-related operations; repository docs state live provider integration still needs an end-to-end check. [backend/.env.example](/Users/mac/Documents/9jaRide/backend/.env.example#L10-L18) [TESTING.md](/Users/mac/Documents/9jaRide/TESTING.md)
- Termii is used for OTP SMS and optional email; in production the backend refuses to start with no SMS provider configured. [backend/.env.example](/Users/mac/Documents/9jaRide/backend/.env.example#L46-L64) [auth.module.ts](/Users/mac/Documents/9jaRide/backend/src/auth/auth.module.ts#L20-L29)
- Sentry is optional and off when its DSN is absent; the repository docs suggest external uptime checks, Sentry, and Cloudflare, while noting mobile crash reporting is not set up. [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L82-L84) [MONITORING.md](/Users/mac/Documents/9jaRide/docs/MONITORING.md#L1-L11) [MONITORING.md](/Users/mac/Documents/9jaRide/docs/MONITORING.md#L32-L58)
- Backups include a nightly dump and retention on the server disk per documented setup; the current Neon backup script writes a dump to local server disk and has an optional healthcheck ping. [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L101-L104) [nightly-dump.sh](/Users/mac/Documents/9jaRide/ops/neon/nightly-dump.sh#L1-L9) [nightly-dump.sh](/Users/mac/Documents/9jaRide/ops/neon/nightly-dump.sh#L19-L34)
- Uploaded files are stored in Neon’s `file_blobs` table when `FILE_STORAGE=db`; recordings use a separate encrypted folder volume and the docs state production recording is currently disabled due to no encryption key. [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L7-L13) [recordings.service.ts](/Users/mac/Documents/9jaRide/backend/src/recordings/recordings.service.ts#L18-L31) [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L114-L115)
- TLS/domain, reverse proxy, and DNS are operational requirements for the public app endpoints; the production docs describe nginx on the host and direct DNS to the VPS, while the deployment README contains older Caddy wording. [PRODUCTION_PLAN.md](/Users/mac/Documents/9jaRide/docs/PRODUCTION_PLAN.md#L144-L159) [deploy README](/Users/mac/Documents/9jaRide/deploy/hostinger/README.md#L6-L16)

### Inferences
- Firebase itself is likely not the main infrastructure cost; the cost-driving components needing usage estimates are SMS/email volume, maps/search/route calls, Paystack transaction charges, Neon compute/storage/retention, VPS resources, and offsite backup storage.
- Cloudflare and an external uptime monitor are optional enhancements for a single VPS, but useful for DNS, edge protection, and outage visibility. They do not replace database backups or a second failure domain.
- Keeping user-uploaded identity documents inside the same managed DB simplifies operations but makes database storage and restore size grow with file volume.

### Gaps
- The repo does not provide monthly rides, active drivers, SMS/email counts, route/search calls, payment volume, upload GB/month, or retention needs; thus usage costs cannot be forecast from source alone.
- It is unclear which monitoring, Cloudflare, Firebase, and provider services are currently active and paid rather than merely configured/documented.

## What additional line items should the owner compare?

### Takeaway
Beyond KVM 2/4, load balancer, database, and Firebase, include domain/DNS and TLS operations, cache, backups and offsite copies, monitoring/alerts, SMS/email, maps/geocoding/routing, payment fees, file/recording storage, and deployment/registry costs. Some are bundled/free at the current size, but each needs an owner and a failure plan.

### Cited Findings
- Backups currently have a documented local-disk path and recommend alerting/restore drills; the Neon document states the files and recordings do not share the database PITR protection. [NEON.md](/Users/mac/Documents/9jaRide/docs/NEON.md#L5-L15) [nightly-dump.sh](/Users/mac/Documents/9jaRide/ops/neon/nightly-dump.sh#L19-L34)
- Domain services and TLS renewal are called out in the production plan/monitoring guide; Cloudflare is an optional layer in front of the origin. [MONITORING.md](/Users/mac/Documents/9jaRide/docs/MONITORING.md#L56-L78)
- API, admin, and website can send errors to Sentry; mobile apps do not yet have crash monitoring according to the documentation. [MONITORING.md](/Users/mac/Documents/9jaRide/docs/MONITORING.md#L32-L54)
- SMS, email, map APIs, Paystack, and Firebase credential/config variables are explicitly listed in production compose and backend environment examples. [docker-compose.yml](/Users/mac/Documents/9jaRide/deploy/hostinger/docker-compose.yml#L82-L118) [backend/.env.example](/Users/mac/Documents/9jaRide/backend/.env.example#L10-L18) [backend/.env.example](/Users/mac/Documents/9jaRide/backend/.env.example#L60-L100)

### Inferences
- Estimate the monthly bill with three scenarios (early pilot, normal growth, peak) using expected rides, driver-hours/GPS pings, OTP and notification counts, map requests, payment throughput, and uploaded-file growth. The repo has no production workload model to populate these assumptions.
- For a one-server system, a second independent backup destination and monitored restore drill may provide more resilience per dollar than a load balancer. The currently documented Neon local dump is still in the same server failure domain.

### Gaps
- Need prices from the providers’ current official pricing pages and the owner’s exact region/term/tax assumptions; this inventory intentionally does not estimate those prices.
- Need an explicit decision whether trip recordings will remain off, and if enabled, how the separate volume and encryption key are backed up and retained.
