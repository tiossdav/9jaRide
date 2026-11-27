# Testing and debugging

Four kinds of test, from fastest to most realistic. Run the fast ones all the time and the slow ones before you ship.

| Kind | What it proves | Where | How to run |
| --- | --- | --- | --- |
| **Unit** | One small function is right (money rounding, fare maths, ledger postings, formatters, the HTTP client) | `backend/src/**/*.spec.ts` (not `.int.`), `admin/src/*.test.ts`, `android/core/src/test` | `cd backend && npm run test:unit` · `cd admin && npm test` · `cd android && ./gradlew :core:testDebugUnitTest` |
| **Component** | A screen piece behaves as a person would see it (the "are you sure" box, the change-password rules, the role-based menu) | `admin/src/*.test.tsx` (Testing Library), `android/core/src/androidTest` (Compose, needs a phone) | `cd admin && npm test` · `cd android && ./gradlew :core:connectedDebugAndroidTest` |
| **Integration / API** | The real server, real Postgres and Valkey, real HTTP: sign-in, rides, money, approvals, permissions | `backend/src/*.int.spec.ts` | `cd backend && npm run test:int` |
| **End-to-end** | A real browser drives the real admin portal against the real backend | `admin/e2e/*.spec.ts` (Playwright, uses your installed Chrome) | see below |
| **Website** | The driver sign-up form's rules and plumbing (dates and ages, file checks, the shared licence-availability answer, saved progress) | `website-next/src/**/*.test.ts` (Vitest) | `cd website-next && npm test` |

## Before you run anything

1. Postgres and Valkey/Redis are running (`docker compose up -d` in `backend/`), and `npm run migrate` has been run.
2. `npm run test:int` uses its **own** database, `jaride_test` (and Redis database 1), created and migrated automatically the first time. Test people and test money therefore never reach the database you use by hand. Override with `TEST_DATABASE_URL` / `TEST_REDIS_URL`.
3. The browser tests (below) create staff accounts in whichever database their backend uses. To keep your own database clean, start that backend with `DATABASE_URL=postgres://jaride:jaride@localhost:5432/jaride_test` and run `npm run e2e` with the same value.
4. **Which Postgres.** Production (Neon) and the continuous-integration checks run **Postgres 18**; the local `docker compose` database is still 16, because a data folder made by one major version cannot be opened by another. Before a release that touches the database, run the integration suite on 18 as well, beside your own database and without touching it: `docker run -d --name pg18 -e POSTGRES_USER=jaride -e POSTGRES_PASSWORD=jaride -e POSTGRES_DB=jaride -p 5433:5432 postgis/postgis:18-3.6`, then `TEST_DATABASE_URL=postgres://jaride:jaride@localhost:5433/jaride_test npm run test:int` (remove it afterwards with `docker rm -f pg18`). Valkey database 1 is shared by every run, so run **one** integration run at a time.
5. **What the test server switches off.** So that specs can repeat the same request from one address and finish trips in an instant with made-up numbers, the test server starts with the request rate limits off (`RATE_LIMIT=off`) and the trip-number limits off (`TRIP_METRIC_LIMITS=off`), and sign-in codes real (`OTP_MODE=live`). Each has its own spec that turns it on: `rate-limit.int.spec.ts` (`bootApp({ rateLimit: true })`), `trip-completion.int.spec.ts` (`bootApp({ tripLimits: true })`) and `auth/otp*.spec.ts`. Never set those two to `off` anywhere else.

## Everyday commands

```
cd backend
npm run test:unit          # fast, no database
npm run test:int           # whole API against the real database, one file at a time
npm run test:int -- src/team.int.spec.ts      # a single file
npm run test:cov           # unit tests with a coverage table
npm run test:cov:all       # everything with coverage

cd website-next
npm test                   # the sign-up form's rules and plumbing (fast, no server)
npm run typecheck          # TypeScript, including the tests
npm run lint
npm run build              # the static export that goes on the server

cd admin
npm test                   # unit and component tests (fast, no server)
npm run test:watch         # re-runs as you edit
npm run test:cov
npm run e2e                # browser tests (needs the backend running, see below)
npm run e2e:ui             # Playwright's visual runner: watch each step, rewind, inspect
```

### Running the browser tests

```
# terminal 1 (backend, with the admin site allowed)
cd backend && npm run build
DATABASE_URL=postgres://jaride:jaride@localhost:5432/jaride JWT_SECRET=any-long-random-string-at-least-32-chars ADMIN_ORIGIN=http://localhost:4173,http://localhost:5173 node dist/src/main.js

# terminal 2
cd admin && npm run e2e
```

The tests build the portal and serve it on port 4173 (like production would), so they do not depend on the dev server. The tests create their own staff accounts for the run (through `backend/scripts/create-staff.ts`) and never touch yours. A failing test leaves a screenshot, a trace and an `error-context.md` under `admin/test-results/`; open the trace with `npx playwright show-trace <trace.zip>` to step through what the browser did. The HTML report is `admin/playwright-report/`.

### Android

- Unit tests (`:core:testDebugUnitTest`) run on the computer.
- Component tests (`:core:connectedDebugAndroidTest`) run on a connected phone or emulator. Unlock the phone first.
- The full flow on a real phone is exercised by hand today: sign in, book, track, finish. See `android/README.md`.

## What runs automatically (GitHub Actions, `.github/workflows/ci.yml`)

On every pull request, and on every push to `develop`, with Node 22 and Postgres 18 (the versions production runs):

| Job | What it checks |
| --- | --- |
| `backend` | builds (type-checks) the whole API, then the unit tests and the whole integration suite |
| `backend-app-role` | the same integration suite, but the API connects as the restricted `jaride_app` login after the migrator role has migrated and granted, as production does, so a table the app is not allowed to use fails here |
| `previous-release-compat` | the previous release's code still works against the new database schema (this is what makes a rollback safe) |
| `migration-lint` | a migration may only add things, unless a person has written `-- contract: approved <reason>` in it |
| `admin` | the admin portal builds and its own tests pass |
| `website` | the website lints, type-checks, passes its tests and builds the static export |
| `secrets-scan` | no key or password in the code |
| `branch-flow` | pull requests follow develop, then staging, then main |

Two things CI cannot do: compile the **iOS** apps (there is no Mac runner; the Swift code has only had its logic tested, see `ios/README.md`) or drive a **real** phone. Android builds are run by hand (`./gradlew :driver:compileDebugKotlin :rider:compileDebugKotlin`).

## Debugging

Open the repo in VS Code. `.vscode/launch.json` has ready-made configurations (Run and Debug panel):

- **Backend: run and debug** starts the API with breakpoints working in the TypeScript.
- **Backend: attach** attaches to a process started with `npm run start:debug` (port 9229).
- **Backend: debug the current unit / integration test file** runs the open spec under the debugger. Put a breakpoint inside the code under test or in the spec.
- **Admin: debug in Chrome** opens the portal with source-mapped breakpoints (start `npm run dev` in `admin/` first).
- **Admin: debug the current component test file** runs the open `.test.tsx` under the debugger.

From a terminal: `cd backend && npm run test:debug -- src/some.spec.ts` pauses at start and waits for a debugger (Chrome: `chrome://inspect`). `cd admin && npm run e2e:debug` opens Playwright's step-by-step inspector.

Android: in Android Studio, open the `android/` folder, choose the `rider` or `driver` configuration, and press the bug icon. Logs: `adb logcat | findstr ninejaride`.

## What the tests have already caught

- A confirmation box that closed as if an action had worked when the server had refused it (a page caught the error before the box could show it).
- The same-start-time rule on fee changes (two versions cannot start at the same moment).
- Dev servers disturbing integration runs that share a database.
- A default 5-second test timeout that the heavier API tests outgrew as the database filled up (now 30 seconds).
- A clock difference between the app and the database flipping a new promo code to "not active yet" (the database's clock now decides).

## What is not covered yet

- Android component tests are written but only run when a phone is connected; there is no automated end-to-end test of the apps themselves.
- Load and failure-injection tests (many drivers pinging at once, Paystack down, Redis down) are not written.
- Payment provider calls are tested against a fake provider and a stand-in for Paystack's web address, never the live Paystack. A payment with Paystack TEST keys has to be run by hand (see "Paystack" below).

## Starting from a clean slate

```
cd backend
npm run reset:test-data -- --yes
```

Removes every rider, driver, ride, payment, application, vehicle plan, promo code, support report, sign-in session and test staff account, and clears the live cache. It keeps the database structure, the car categories (Regular, Comfort, Send Package), the starting fares, the revenue and cancellation rules, the platform's own ledger accounts, the vehicle arrangements, and the staff accounts listed in `KEEP_STAFF` (default `admin@9jaridepro.test`). It refuses to run when `NODE_ENV=production`. Stop the backend first, then start it again afterwards.

The starting fares are placeholders so a ride can be booked on day one. Change them under Trip Fees (a second admin approves the change).

## The temporary sign-in code (0000)

On your own machine, with no `OTP_MODE` set, the server starts in test mode: every sign-in code is **0000**, nothing is sent, and the apps show "Testing mode: enter 0000". Testers can ask for codes as often as they like; wrong guesses are still limited to five per code. **This default exists only when `NODE_ENV` is not `production`.** On a production start an unset `OTP_MODE` means **live**, so forgetting a setting can never open the service to a code everyone knows.

Termii is already plugged into `OTP_SENDER` (see "Sign-in codes (Termii)" below): set `TERMII_API_KEY` and `OTP_MODE=live`. Codes become random six digits again, request limits return, and the apps adjust by themselves because the server tells them the code length. The sign-in and sign-up flow does not change. A production start refuses `OTP_MODE=test` unless `OTP_ALLOW_TEST_IN_PRODUCTION=true` is set on purpose (the Render test copy sets both, in `render.yaml`; the Hostinger compose file defaults `OTP_ALLOW_TEST_IN_PRODUCTION` to `false`).

## Driver sign-up and vehicle arrangements

A driver chooses how they will drive when they apply (the wording shown to drivers lives in the table `vehicle_arrangements`, set by migration 039; the apps and the website read it from there):

| Arrangement | Driver gives | Staff do on approval |
| --- | --- | --- |
| My Car — Fully Paid (`own`) | plate, make, colour, licence, insurance | approve |
| Get a vehicle through 9jaRide (`platform_plan`) | the kind of car wanted, licence | admin picks the car and sets the payment plan (price, deposit, instalment, how often, first due date) |
| My Car — Payment in Progress (`third_party`) | plate, make, colour, owner name and phone, licence, insurance, the owner's agreement | approve |

Payment plans appear under **Finances, Vehicle plans** (and on the driver's and the vehicle's page). Finance or an admin records each payment; the paid, owed and behind figures are always worked out from that history, which cannot be edited (a mistake is taken back with a reversal). Documents are uploaded as photos in the app (stored in `backend/uploads`, private: only the owner and support/admin staff can open them; set `UPLOAD_DIR` to move them). The application collects personal details, next of kin and the vehicle; the driver asks for Regular or Comfort and the reviewer confirms the category after inspecting the vehicle. A database trigger refuses to approve an application without that confirmation. After submitting, the driver sees a thank-you page saying agents will review it and that they will be notified on WhatsApp or by email (their choice); sending those notifications is not built yet.

## Vehicles, businesses and what is taken from a driver's earnings

Three ways to drive, chosen at sign-up (the codes `own`, `third_party` and `business_vehicle` did not change; only their names and descriptions did):

| Choice | Who is checked | Vehicle |
| --- | --- | --- |
| My Car — Fully Paid | the driver and the vehicle | the driver gives plate, model, colour, documents |
| My Car — Payment in Progress | the driver and the vehicle | plus the owner's name and phone, and **the share of earnings the driver chooses** to go toward the car |
| Business Vehicle | the driver only | the business gives one from its list (Fleet) after approval and sets the vehicle repayment, which the driver cannot change |

- **Fleet** (admin portal, left menu): one list of vehicles supplied by businesses, with search, filters, pictures and history. A business account sees only its own vehicles. Import many at once from **Excel (.xlsx) or CSV**: "Check the file" first shows every problem line (bad plate, duplicate, unknown category), then "Import" saves the good ones. A blank template can be downloaded from the import window.
- **Businesses** (admin): add a business and its logins. A business login opens straight on Fleet and sees nothing else.
- A vehicle must be **verified** before it can be given out, and it can be with **one driver at a time**; a driver has one vehicle at a time. Every assignment is kept as history.
- On every finished trip, the owner's share is taken from the driver's earnings automatically (for cash trips it comes off the driver's wallet, like the service charge). It stops once the target (the vehicle's price) is reached. The driver sees "Vehicle payment" and "You keep" on the receipt and in their earnings. Owners' balances are in the ledger as `owner:<id>`.
- The earlier fixed-instalment "platform plan" still works for old records but is off for new drivers.

## Alerts in the admin portal
A bell and pop-ups at the top right on every page: new bookings, sign-ups, verifications, support reports, vehicle changes, and (finance/admin) payouts and adjustments. **An SOS stays on screen, red, with a sound, until someone acknowledges it** and wherever you are in the portal.

## Booking alert in the driver app
While online, the app watches for bookings even when it is behind another app. A booking rings loudly (looping, on the alarm volume) and opens over the lock screen. In "Before you go online" the app asks for: notifications, full-screen alerts, and Do Not Disturb access, so the ring is heard. Without a push service (Firebase) a phone that has fully closed the app cannot be reached; that needs Firebase set up later.

## Verifying a NIN
No card photo is needed, and **the NIN is not looked up in any official record**: it is checked for its 11 digits and kept unique per driver, and the admin portal says "Format checked" beside it. It does not decide approval; the driver's licence does (see [docs/LICENCE_VERIFICATION.md](docs/LICENCE_VERIFICATION.md)). The code still asks a NIN verifier (`NIN_PROVIDER`) when an application is sent, so a real provider can be added later without a rewrite. The stand-in (`NIN_PROVIDER=stub`, and the default outside production) accepts any 11 digits: a number ending 999 fails, ending 000 stays "checking" for a minute. On a production start with no provider the stand-in is **not** used: the answer is always "pending" with a note that staff confirm it, so a number is never marked verified by a check that did not happen. (The Render test copy sets `NIN_PROVIDER=stub` so testers can try the other outcomes.) A failed NIN is refused at once with a message.

## Ratings and feedback
After a trip, **riders rate drivers** (drivers do not rate riders, and riders carry no rating): 1 to 5 stars, quick comments that change with the stars (5 stars: "Great service", "Smooth ride"...; 1 star: "Very poor service", "Safety concern"...; several can be picked), and an optional written comment. A thank-you shows once it is sent. A driver starts at full marks (5.0) and every rider's rating is averaged in, so a 5-star review keeps it and a lower one brings it down; the rider sees the driver's rating on the trip and the driver sees it on Profile. Staff see it in **Insights, Ratings**: the stars spread, which quick comments are picked most (with the average stars of those ratings), the lowest rated people, and the written comments.

## Booking Fee and the 9jaRide service charge
The base amount of a fare is the **Booking Fee** (older receipts that said "Service charge" now read "Booking Fee"). The **9jaRide service charge** (12%) is the platform's share, taken from the driver; it is shown separately on the driver's receipt, earnings and the admin Revenue Setup.

## Driver photo
"About you" asks for the driver's photo (camera or gallery). Staff see it with the application; once approved it becomes the driver's profile picture. The owner's signed consent is no longer asked for.

## SOS counter in the admin portal
Top right, always: **SOS Alerts: N**, the alerts that are not resolved (new or acknowledged). It never resets at midnight and falls only when an alert is resolved. Click it to open the Safety Center.

## Live tracking, ETA and distance (two phones)
Use the **real GPS** of the driver's phone: the driver physically moves, the rider watches.
- **Driver to pickup:** the rider sees the car, the road to the pickup, "Arriving in about N min", the distance still to go and the distance the driver has driven so far. When the driver is within about 60 m of the pickup the booking becomes **Arrived** by itself (the driver can still tap "I've arrived").
- **Trip:** after "Start trip" the rider sees the road left to the destination, the time and distance remaining, and the distance travelled. The driver sees the same, and "You have arrived" once within about 80 m of the drop-off; they end the trip.
- **Live or not:** the rider's card says "Live location" or "Last seen 2 min ago" when the driver's phone has stopped reporting. The car slides between readings instead of jumping.
- **Distance rules:** the server adds up the distance between consecutive GPS readings, separately for the way to the pickup and the trip. It ignores readings less precise than 50 m, movement under 8 m (noise), duplicates, and impossible jumps (faster than 160 km/h); three odd readings in a row are taken as the real new place. Change with `TRACK_MAX_ACCURACY_M`, `TRACK_MIN_MOVE_M`, `TRACK_MAX_SPEED_KMH`, `TRACK_JUMPS_BEFORE_RESET`, `TRACK_ARRIVE_RADIUS_M`, `TRACK_DESTINATION_RADIUS_M`.
- Admin Trip detail shows both GPS distances next to the charged distance, and how many readings were used or ignored. The fare still uses the distance the driver app sends, checked against the recorded route.

### GPS history, retention and who looked (admin)
- **Why readings were ignored:** on Trip detail, under "GPS readings used / ignored", staff see the reasons: standing still or crawling (under 8 m), a weak signal (worse than 50 m), a jump faster than a car, a repeat. Trips from before this was recorded say "not recorded for this trip".
- **Route driven:** Trip detail has a map of the route the driver drove, with the pickup, the drop-off and the last reading. Open any trip from the last 7 days to see it.
- **Kept for 7 days:** a daily job at 03:15 Lagos time deletes GPS points older than 7 days (`LOCATION_RETENTION_DAYS`). After that the trip says no route is stored, unless it was flagged by the distance check, had an SOS, or someone pressed **Keep this route** (the button appears while the points still exist). Those trails are copied to an archive first and stay.
- **Ended far from the drop-off:** a trip ended more than 1.5 km from its drop-off (`TRIP_END_FAR_M`) is flagged for staff. Trip detail says how far away it was and shows "Ended short".
- **Weak GPS:** the Live trip GPS page shows "Weak GPS" beside a trip whose last reading could be off by more than 50 m, and the accuracy in each dot's label.
- **Who looked:** only support and admin see live or past routes. Every look at a past route, and each person's look at the live page (once per 15 minutes, since it refreshes every 5 seconds), is written to the activity log (Admin, Activity Logs).
- To check it end to end: finish a trip with real movement, open its Trip detail and see the route; press Keep this route; look in Activity Logs for your look. Automatic checks: `npm run test:int -- gps.int`.

## Verification: Check status and "what to fix"
- **Check status** shows "Profile Under Verification" while pending, and "Congratulations!" with Continue once approved.
- When staff **Request changes** they tick the parts that need fixing (About you, Next of kin, Vehicle, the photo, or a single document). The driver sees what looks good and what needs an update, is taken straight to those steps only, and everything else stays filled in. A flagged document must be replaced with a new photo. After resubmitting the application is back in review.

## Rider home content
Admin portal, Setup, **Rider home content**: the cards in the rider's "For you", "Ride announcements" and "Safety tips" rows, including the **Invite & Earn** reward amount (write {amount} in the title). Only an admin edits; riders get changes the next time the home screen opens.

## Maps (Mapbox now, Google later)
The map provider is a server setting, not a code change. Place search, addresses for a pin and driving routes are asked of the 9jaRide server, which asks the provider named by `MAPS_PROVIDER` (`mapbox` or `google`; empty means Mapbox when `MAPBOX_ACCESS_TOKEN` is set, otherwise Google when `GOOGLE_MAPS_API_KEY` is set). The apps, the fare and the dispatch never know which one answered. No token goes into git.
- **Server (search, addresses, routes):** `MAPBOX_ACCESS_TOKEN` in the server's environment. It uses Mapbox Search Box and Geocoding for places and addresses, and Directions (with live traffic) for routes and ETAs.
- **Apps (drawing the map):** `mapboxToken=pk...` in `android/local.properties`, or `-PmapboxToken=...` on the build. This is a PUBLIC token; restrict it on mapbox.com to the two app ids. Without it the map is drawn from OpenStreetMap (fine for a quick look, not for a launch).
- **Admin portal (live map):** `VITE_GOOGLE_MAPS_KEY` (a browser key) in `admin/.env.local` and on the host, restricted to the portal's web address and to the Maps JavaScript API.
- **Later, Google:** set `GOOGLE_MAPS_API_KEY` (Places API (New), Geocoding API, Routes API) and `MAPS_PROVIDER=google`, restart the server. Nothing else changes.
- Place search is Nigeria-wide and puts matches near the phone's position first, then widens; with no position it searches the whole country.
- With no provider set up, search says "not set up" and routes fall back to a marked straight-line estimate (the trip is never blocked by a map outage).
- **Driver navigation stays in the app:** the banner at the top of the driver's ride screens gives the next turn ("Turn left onto ...", "In 300 m") read from the road, plus the distance left; nothing opens another maps app. Turn instructions come from Mapbox; with Google as the provider the banner says where the driver is heading and how far is left.
- To check the server's setup as an admin: `GET /maps/status` shows which provider is answering.

## Paystack (wallet top-ups)
1. Put a TEST key in the server: `PAYSTACK_SECRET_KEY=sk_test_...`, and `PUBLIC_API_URL=https://<your api>`.
2. In the Paystack dashboard (Settings, API Keys and Webhooks) set the **Test webhook URL** to `https://<your api>/webhooks/paystack`.
3. In the rider app: Wallet, Top up, Pay. Paystack's page opens in the browser. Use Paystack's test card (for example `4084 0840 8408 4081`, any future expiry, CVV 408; Paystack's docs list the cards that make a payment succeed, fail or ask for a PIN or OTP).
4. Back in the app, a message says what happened: **Payment received** (and the wallet shows the new balance), **Payment not completed** (you closed or cancelled the page), **Payment failed**, or **Confirming your payment** (Paystack has not said yet; it settles itself within a minute or two, by webhook or the hourly check).
5. The wallet is credited only by the server, only after it has asked Paystack and the amount and currency match. Paying twice for the same top-up, or the webhook arriving five times, credits once.
The driver app uses the same flow from Earnings, Fund wallet. Withdrawals (payouts) need a second person to approve them in the admin portal.

## Sign-in codes (Termii): text and email
Codes go by **text** (Termii SMS API) or **email** (Termii Email Token API). There are no phone-call codes.
1. On the server set `OTP_MODE=live`, `TERMII_API_KEY=...`, and `TERMII_SENDER_ID` (a sender name approved on your Termii account; until then Termii's shared `N-Alert` works). Keep the key out of git.
2. **Text:** request a code in either app. A text arrives with a 6-digit code valid for 5 minutes.
3. **Email:** needs only `TERMII_EMAIL_CONFIG_ID` (the sending address made on the Termii dashboard, "Email OTP configuration"). It does not need a template id. In the apps, choose "Email me the code" on sign-in. The code goes only to the address already saved on that account (a rider's optional email from sign-up, a driver's email from their application), never to an address typed into the request. A number with no saved email is told so and nothing is sent; it never falls back to a text on its own. Sign-up is text only, because a code sent to an address typed during sign-up cannot show that the person owns the phone number.
4. **Limits** (all in the environment, see `.env.example`): a minimum of 60 seconds between requests for a number; 3 per 15 minutes, 5 per hour, 10 per day per number, counting text and email together; 20 per source address per hour; 5 wrong guesses lock a code; a new request cancels the previous code; a code works once. Requests at the same moment (a double tap) let only one through.
5. If Termii refuses (wrong key, no balance, sender not approved, number cannot receive texts), the person is told the code could not be sent (or that the number is not valid), and the server log names the reason without the key or the code.
6. A request to Termii is sent **once**: a timeout or server error is not retried, because the message may already have been delivered and billed. The person asks again after the 60 seconds.
7. To test without spending anything, run `npm run test:int -- src/auth/otp` (the sender is replaced by a stand-in). To test for real, set the variables on the server, request one text and one email code for your own number and address, and check both arrive and sign you in.

## Welcome messages
Each new rider and driver gets one welcome message in their in-app Inbox (riders: Account > headset > Messages from 9jaRide; drivers: the bell on Home) (and a push notification when Firebase is on and their phone has registered). It is created once, when sign-up succeeds, and never again, however many times they sign in or retry.
- **Where to paste the wording:** `backend/src/messages/welcome.templates.ts`, constants `DRIVER_WELCOME_MESSAGE_TEMPLATE` and `RIDER_WELCOME_MESSAGE_TEMPLATE` (titles beside them). Or set the same names as environment variables on the server, which win over the file and need only an API restart, no new app.
- **Placeholders:** `{firstName}`, `{fullName}`.
- Until you paste your text the messages say `[PLACEHOLDER ...]` on purpose.
- **Channels:** in-app Inbox (always), push (best effort), text message (SMS) and email, the last two through Termii.
  - **Text:** to every new person's phone number, once. Uses `TERMII_API_KEY` and the sender ID. Wording: the main message, or the shorter `*_WELCOME_SMS_TEMPLATE` if you set one (a text over 160 characters is billed as several).
  - **Email:** to people who have given an address: riders in the optional "Email" box when they sign up, drivers in their application. Sent once, at the moment the address is known. A welcome email is a different Termii feature from a sign-in code email: Termii's "email product notification" API (`/api/templates/send-email`) requires a **template made on its dashboard** (variables `{{name}}` and `{{message}}`) as well as `TERMII_EMAIL_CONFIG_ID`. Set `TERMII_EMAIL_TEMPLATE_ID` (or a separate `TERMII_EMAIL_TEMPLATE_ID_RIDER` and `TERMII_EMAIL_TEMPLATE_ID_DRIVER`). Without a template id, welcome emails are skipped (sign-in codes by email still work) and the in-app message is still there.
  - Each text and email is recorded in `message_deliveries` (sent or failed, and why). A failure is retried up to three times over the next day. A channel that is not set up is skipped and the in-app message is still there.

## Dashboard
The dashboard charts and cards read live data from `GET /admin/console/dashboard`. "Expected today" uses `DAILY_REVENUE_TARGET_KOBO` on the server; without it the progress bar is replaced by "No daily revenue target is set".

## Trip audio recordings
Android only (the apps are native Android, not React Native; there is no iOS app yet). Off until the server has `RECORDINGS_ENCRYPTION_KEY`.
- **When it records:** only after the driver taps "I've arrived" (the server checks the ride's status history, not GPS), until the trip ends or is cancelled, in 10-minute pieces.
- **Notices:** the driver must agree to the notice before they can go online (and again if its version changes); the rider sees a small "Trip recorded" chip on the ride, with an (i) that opens the short notice screen; the driver sees a "Recording trip audio" mark while it runs, plus Android's own microphone indicator and a notification. A refused microphone permission never blocks the trip: the screen says it is not recording.
- **Storage:** AES-256-GCM encrypted files in a private folder (`RECORDINGS_DIR`), never in the database and never at a public address; HTTPS in transit. Audio is deleted after `RECORDINGS_RETENTION_DAYS` unless tied to an incident.
- **Who can hear it:** super-admins only, in the portal under Trip Recordings. Every play and download is written to the audit log (Activity Logs).
- **The notice wording is a draft** (recordings.policy.ts). Have it reviewed under the Nigeria Data Protection Act 2023 before going live.

## The booking ring (driver apps)

A new booking rings from ONE place so it never sounds like two rings laid over each other: Android's looping alarm-volume ring (the pop-up notification is on a channel with no sound, still high priority so it lights the screen and opens over the lock screen), and on iPhone the app's own loop (the notification has no sound). The ring stops when the driver answers, when the offer runs out, or by itself a couple of seconds after the offer's time even if a stop was missed. If the loop cannot be played, the notification carries the sound instead.

- **Try it (Android):** lock the phone, book a ride to this driver from a rider: the screen lights, the Accept / Decline screen opens over the lock screen, and ONE ring sounds. Let it run out: the ring stops with it. Book two in a row: no ring is left behind from the first.
- **Try it (iPhone):** the same with the app open, with another app in front, and with the phone locked.

## Destination Mode ("Preferred Route")

Driver app, Home screen: the **Destination Mode** card at the very bottom (below the wallet and the red SOS card), with one row, **Preferred Route**. The driver goes online, taps **Set**, searches for a place (say Lekki) and confirms. While it is on, they are offered only rides whose drop-off is within about 2 km of that place; the pickup is still matched near where they really are. The Home status card says "Preferred Route: Lekki".

- **Twice a day:** each time it is turned on counts as a use (a different place while it is on counts too; the same place again does not; turning it off early gives nothing back). The day ends at midnight Lagos time. "2 of 2 uses left today" shows under the row; after the second use Set is grey and the line says "Used 2 of 2 today. Back tomorrow."
- **It ends** when the driver turns it off, goes offline, finishes a trip (the next trip needs another use), or after 8 hours.
- **Try it:** two riders book from near the driver, one to the chosen place, one elsewhere. Only the first reaches the driver while the mode is on; turn it off and the other one does.
- **Server rules:** the place must be inside the service area; a third use in a day is refused (409 `no_uses_left`); only drivers can use it. `DESTINATION_MODE_RADIUS_KM` and `DESTINATION_MODE_DAILY_USES` change the 2 km and the 2 uses.
- **Automated:** `npm run test:int -- src/destination-mode.int.spec.ts`.

## Home screen, profile and inbox (driver and rider apps)

- Tapping the picture on Home opens the Account page (riders) or Profile (drivers). The driver Home has no "Last trip" card, and nothing on the map: the red Emergency SOS card sits above the Destination Mode card (it still asks before sending). The vehicle row (car, colour, plate) shows under the status when the driver has an active vehicle, and is left out when they have none.
- The profile header collapses to the name only as the page scrolls, over the scrolling the page really has: it does not collapse on a page that fits the screen.
- Inbox messages show their first two lines; tap one to open the whole message ("Read more" / "Show less"), which also marks it read.

## Push notifications (Firebase)
The apps register their phone with the server after sign-in. Once the server has the Firebase key:
- a **new booking** rings the driver's phone even when the app is closed (only while they are online);
- the **rider** is told when a driver accepts, arrives, starts and ends the trip, or cancels, or no driver is found;
- the **driver** is told when their application is approved, needs an update, or is not approved.
To switch it on: Firebase console, Project settings, Service accounts, **Generate new private key**. On Render, open the API service, Environment, add `FIREBASE_SERVICE_ACCOUNT` and paste the whole JSON file as the value. Locally, put `FIREBASE_SERVICE_ACCOUNT_FILE=C:\path\to\the-key.json` in `backend/.env`. Never commit the key. The server log says "push notifications are on" when it works.

## Driver sign-up on the website
The website (`website-next`, page `/drive/apply/`) has the same step form as the driver app and saves into the SAME database through the same API: account with a text code, how you'll drive, about you (with the face photo), next of kin, vehicle, documents. A driver who comes back signs in (text or email code) and sees where the application stands. Contact is by email only; when the application is sent the driver gets an "application received" email (and an Inbox message in the app), once.
- The website calls the API from the browser, so the API must allow its address: `WEBSITE_ORIGIN` (default in the compose file: https://9jaridepro.com and https://www.9jaridepro.com). For local testing set `WEBSITE_ORIGIN=http://localhost:3001`.
- The form finds the API at `NEXT_PUBLIC_API_BASE` (default https://api.9jaridepro.com). Locally: `NEXT_PUBLIC_API_BASE=http://127.0.0.1:3010 node node_modules/next/dist/bin/next dev -p 3001` inside `website-next`.
- Photos are shrunk in the browser to under the server's 8 MB limit; the front and back of the LASDRI card are joined into one picture (the server keeps one file per document). Insurance, vehicle papers and road-worthiness may also be a PDF; nothing else may. The server does not trust the file's name or the browser's label: it reads the first bytes of the file to see what it really is, reads the picture's size from its header (a tiny file that unpacks to a huge picture is refused), and refuses a file over 8 MB with a clear message. The same picture sent twice by the same person is stored once and gives back the same id (a double tap or a retry after a lost answer creates no second copy); one person can store at most 80 files / 200 MB.
- A document that was uploaded is kept on the server, and the saved progress holds its id, not the file: after a refresh or on another device the form shows the document as done. If the server no longer has a saved file (it was cleaned up), the form drops that one document and asks for it again, and the rest of the progress stays. Saved progress that has expired is treated as gone and removed by a daily clean-up. See [docs/FORM_AUTOSAVE.md](docs/FORM_AUTOSAVE.md) and [docs/DRIVER_ONBOARDING.md](docs/DRIVER_ONBOARDING.md).
- The website's rules are tested without a server: `cd website-next && npm test`.
- **Asking for corrections:** when staff press "Request changes" on an application, the applicant is texted at once ("Hello, your 9jaRide Pro registration requires document corrections. Please visit https://9jaridepro.com/drive/apply/ ..."), and the same words appear in their Inbox, besides the push notification. One text per request (asking again later texts again; a rejection sends none). It needs Termii set up for text messages; a failed text is retried like the welcome text. The wording can be changed with `CHANGES_REQUESTED_SMS`. Automated: `src/admin.int.spec.ts` ("texts the applicant at once...").
- The "application received" wording is a placeholder in `backend/src/messages/welcome.templates.ts` (or `DRIVER_APPLICATION_RECEIVED_TEMPLATE`). It needs a Termii email template like the welcome email (`TERMII_EMAIL_TEMPLATE_ID_DRIVER`).

## Bonuses and referrals
- **Where:** admin portal, Setup, **Bonus Rules** (admin sets the amounts; finance can look) and **Bonus Awards** (finance and admin approve or reject); **Referrals** lists who brought whom. A red count beside Bonus Awards, and a pop-up in the bell, tell the team that awards are waiting.
- **The bonus account** (`platform:bonus_fund`) cannot go below zero. Put money into it outside the app, then press **Record a top-up** on Bonus Rules (admin) with the transfer reference. Approving an award with too little in the account is refused with the figures, and the award stays waiting.
- **Maintenance bonus:** a driver's qualifying distance is the way to each pickup plus the trip, from the GPS the server kept on finished trips. It is awarded once, when the driver reaches 3,500 km (the distance is a setting), and never again. The amount starts at 0: nothing is awarded until an admin sets it, and a driver who has already reached the distance is awarded on their next finished trip after that.
- **Referral:** every rider and driver has a code (Refer a friend in the rider app; Bonus eligibility in the driver app). A new person enters it before their first trip; after that first finished trip both get ₦500 (the amount is a setting), each waiting for approval.
- **Try it:** two test accounts, one entering the other's code, then finish a trip as the new rider. Two awards appear in Bonus Awards; fund the account, approve, and check each wallet.
- **Fare so far:** during a trip the rider app shows "₦X so far" under the minutes left. It is worked out with the same fare rules as the final price, so it never ends above the final fare.
- **Trip time:** a finished trip is priced on the time from its start to its end by the server's clock.

## Taking one more ride near the end of a trip
- **What happens:** a driver whose trip is in transit and who is within 1 km of where it ends may be offered one more ride. The offer appears as a "New trip request" sheet on the trip screen (with the booking alert), and **Accept** puts that ride behind the current trip: the trip screen then shows a "Next trip - starts after this one" card. Only one ride can wait.
- **When the trip ends,** the waiting ride becomes the driver's current ride at once (they go straight to its pickup screen). The finished trip is priced exactly as before: nothing about the waiting ride touches its fare.
- **If the waiting ride is cancelled** by its rider, the current trip carries on and another ride may be taken. If the current trip is cancelled or ends, the waiting ride is promoted the same way.
- **The drop-off:** if the rider changes the destination mid-trip, the "1 km from the end" test follows the new place.
- **Try it (two phones or the emulator):** start a trip with a test rider, drive (or use a mock location) to within 1 km of its drop-off, and book a second ride whose pickup is nearby from another rider account. The driver gets the sheet; accept it, finish the first trip, and check the second is now the current ride.
- **Database:** migration 053 adds `rides.follows_ride_id` and relaxes "one active ride per driver" to "one current and one waiting". It carries the `-- contract: approved` marker the migration check asks for, because it replaces an index; it only widens what is allowed.

## When the network or a phone fails during a trip
- **Billable time** is worked out by the server: from the trip's start to the moment the **drive ended**. That is the moment the driver's GPS first reached the destination (the reading's own time, so a batch sent late is right); else the time the driver tapped End trip (when the phone saved it offline); else now. A car standing in traffic is billed like any other minute, and a silent phone never shortens the trip: **the 5-minute rule never changes a fare.**
- **Distance with holes in the record:** if the car moved while no phone reported (switched off, no GPS), the missing stretch is added by **road distance** between the last reading before it and the first after it (or the destination, at the end), or by the rider's phone's own trail when it reported meanwhile. Time is unaffected (it comes from the clock). A phone's own count is not used when there are holes, since it has the same ones. A bridge is written on the trip; one that is more than half of the quoted distance also goes on the Trip Reviews page.
- **End trip offline (driver app):** with no network the tap is kept with its time, the trip screen says "Trip ended. Saving it...", and it is sent every few seconds (also after the app is closed and reopened). The readings saved on the phone are sent first, then the end of the trip. The attempt times go with it as proof.
- **"Are you okay?":** when the car has not moved for 5 minutes (its phone still reporting, not at the destination), both the rider's and the driver's app show "Are you okay?". One tap on "I am fine, still on the way" closes it and nobody else hears. Staff are told only if nobody answers within 2 minutes (urgent pop-up) or someone taps "I need help" (urgent pop-up).
- **What staff see.** Pop-ups in the bell, safety only: someone not okay, no answer to the check, nobody's phone reporting a trip. The Trip Reviews page (Operations, with a count in the menu) holds what needs a decision: those, plus a fare held and a large bridged stretch. Everything the system settles itself (driver's phone quiet, rider's phone reporting instead, waiting at the destination, End trip saved late, a small bridge) is only written on the trip: choose All on the Trip Reviews page to see it.
- **Rider's phone as a backup:** only when the driver's phone has been quiet for a minute, the server asks the rider's app (`shareYourLocation` in the driver-location answer) and the app sends its position at most every 45 seconds. The server ignores readings at any other time. They are deleted with the other GPS points after the retention period. It works while the rider's app is open (or allowed to run in the background by the phone).
- **Fare guard:** a fare more than `FARE_HOLD_MULTIPLIER` (default 1.5) times the top of the quote is **charged at the quoted distance and time** instead and put on the Trip Reviews page, so staff can approve the difference by an adjustment if it was real. `0` switches it off. A trip that nobody reported at all is priced at the quote the same way. If the rider changed the drop-off during the trip the guard does not apply (the quote no longer describes the trip).
- **Try it:** start a trip, switch the driver phone to flight mode near the end, tap End trip (the banner appears), switch it back on: the trip saves with the time of the tap. To see the safety check, keep a test car still for 5 minutes during a trip. To see a bridge, switch the driver phone off for a few minutes while the rider's stays on.

## Stopover
- **What it is:** the rider stops along the trip to get something. On the driver's trip screen, **Stopover** (a row above "Stopped? Tell us why") asks to confirm, then starts the stop. The rider's trip card shows "Stopover" with the price and a **No, this is not a stopover** button. The driver's card shows a timer, "The first 90 seconds are free", and **Resume trip**. There can be several stops on one trip.
- **The money:** the first 90 seconds of each stop are free; after that the waiting is paid by the minute at the **Stopover waiting** price on the fee version the ride was booked under, as its own receipt line ("Stopover waiting"). The trip's normal per-minute charge **pauses** for the stop, so the rider is not charged for both. A stop still open when the trip ends ends with it. The 1.5 fare guard does not take the stopover money away.
- **The price:** admin portal, Setup, **Trip Fees**, Propose new fees, "Stopover waiting (₦ per minute, 0 = no stopovers)". Like every fee change it needs a second admin's approval. **Starts** is "As soon as it is approved" (the default: live the moment a different admin approves) or "On a date and time I choose" (live from then, never earlier than the approval). Trips already in progress keep the fees they started with. Until a fee version with a price is live, the Stopover row does not appear in the driver app.
- **The rider's No:** the charge stops from that moment and the driver is told ("Not a stopover"). What was counted before the tap stays; a No inside the first 90 seconds means nothing is charged; the minutes after a No are ordinary trip time. Nobody on staff is alerted.
- **Safety check:** the 5-minute "Are you okay?" is not asked while a stopover is running (the car is meant to be stopped), and is asked again once the rider has said No or the driver has resumed.
- **Running fare:** the rider's "so far" figure includes the stopover waiting and leaves the stopped minutes out of the time charge.
- **Try it:** set a Stopover price in Trip Fees and approve it with a second admin. On a test trip, tap Stopover on the driver app, watch the rider's card, wait past 90 seconds, then Resume trip (or tap No on the rider app). End the trip and check the receipt has the "Stopover waiting" line.

## Where bonus top-ups come from
- Admin portal, Setup, **Bonus Rules**: "Top-ups are taken from". Admin chooses the account from the list (Platform cash by default) and can **Add a source account** (a name, for example the bank account the bonus money is held in). Finance can see which one is chosen but not change it.
- **Record a top-up** then moves the amount from the chosen source into the bonus account. A source account you add is kept outside the app's own books, so it shows as negative as it funds the bonus account. It can never be a person's wallet or the bonus account itself.

## Feedback the support team answers first, and flagging a rider
- **Sentiment:** every support report and every rating comment is read (`backend/src/sentiment/sentiment.ts`): negative, neutral or positive, and urgent when the words speak of harm or danger (harassment, threats, weapons, assault...). It is a plain open word list in English and common Nigerian Pidgin, with "not good" turnarounds; **it only orders the queue and marks tickets, it never closes or hides anything**, and it will sometimes be wrong. The stars have the last word on unhappiness (1 or 2 stars is unhappy); a safety report is always urgent.
- **Support Desk (admin):** urgent first, then unhappy, then the rest, oldest first. A new "Answer first" count, and "Urgent" and "Unhappy" marks on tickets. Only unhappy or urgent reports reach the bell (urgent ones as critical), so routine reports do not add to the pop-ups.
- **Unhappy ratings:** a rating of 1 or 2 stars, or with unhappy words, becomes a ticket for the support team ("From a rating"). The rider's rating form already has a comment box.
- **Flag rider (driver app):** on the "Trip complete" screen, **Flag the rider** (insult, harassment, confrontation, something else, and a few words). It reaches the support team as an urgent safety report, is kept, and says how many times drivers have flagged that rider. Once per trip. The rider is not told, and nothing about them changes by itself.

## Driver performance, and the driver's trip log
- **Admin, Users, Driver Performance:** for the chosen period (day, week or month) each driver with trips shows: revenue and hours on trips, revenue **against peers** (drivers in the same area, the pickup area most used, working between half and one and a half times their hours on trips; shown only when there are at least 3 such peers); trips completed out of trips accepted; cancellations (by the driver after accepting); the rolling rating (last 100 ratings) **with how many ratings stand behind it**; and safety and compliance. Each measure is Good, Watch, Needs attention, or Not enough yet when too little stands behind it (under 5 trips, under 10 ratings). One word for the driver: the worst of what is known. There is no single score.
- **Completion and cancellation** look back a week at least (a month when Month is chosen), because one day says too little.
- **Safety is judged apart.** An SOS on one of their trips or a safety report from a rider (last 90 days) marks the driver "Safety issue" and is never averaged into anything; "Only safety issues" filters to them. Papers that have expired (poor) or expire within 30 days (watch), and trip distances waiting for review (watch), count under safety and compliance but are not critical.
- **Hours:** "similar hours" uses the hours spent on trips, since the server does not record how long a driver is online. If you want online hours, that needs a new record of going online and offline.
- **Driver app trip log:** each trip shows the fare line by line as the rider was charged it (booking fee, distance, time, waiting, stopover, tax), the distance and time, the way to the pickup, and the time spent on a stopover and on waiting.

## Receipt to share, driver Appearance, and the "bookings over this device" step
- **Share receipt (rider app, Android and iPhone):** on the Receipt screen, **Share receipt** opens a **Share Receipt** screen that shows the receipt exactly as it will be sent, with **Share as image** (PNG, best for WhatsApp) and **Share as PDF** (an A4 page, best to print or email) at the bottom; either opens the phone's own share sheet. The file is made on the phone, laid out like the concept: Trip details, Journey, Fare details (every line as charged), Payment method, with the normal logo, small. It has **no driver name, number, vehicle or plate**. Check: share both from a finished trip, open them, and confirm the total, the lines and the addresses match the screen. (The on-screen receipt is unchanged.) Android needs the app's file provider (added); the files are written to the app's cache.
- **Driver's receipt and heavier prices:** the driver's Collect screen and the trip log (Trips, open a trip) show the same clean layout as the rider's receipt: FARE DETAILS, the Fare, YOUR EARNINGS (service charge, what you earn, vehicle payment, what you keep), then the small logo and a thank-you line. Prices are in the heaviest stroke (weight 800) on the driver receipt, and on the rider's receipt, picture and PDF. Check them in light and dark, and that nothing overflows with a long label.
- **Appearance in the driver app (Profile, Appearance):** Light, Dark, or Match my phone. **The default is Light, how the app has always looked, so nothing changes until a driver chooses.** The driver screens' white cards now use the theme's surface colour, which is the same white in light mode. Look through the main driver screens in dark: trip screens, Home, Earnings, Profile, sheets.
- **Bookings over the lock screen:** the check that used to be Xiaomi-only is now "Let bookings show over this device" for every Android phone (it opens the Xiaomi permissions page on Xiaomi, Redmi and Poco, and the app's own permissions page everywhere else). The app cannot read those phone-maker switches, so it asks once per install. If bookings stop appearing over the lock screen after a reinstall, this is the first thing to check: phone makers put those switches back to off when an app is reinstalled. On Android 14 and later the separate full-screen alert permission is read and asked for as well.
