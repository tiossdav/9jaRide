# 9jaRide Pro for iPhone

Two iPhone apps, ported from the Android apps screen for screen and rule for rule:

| App | Folder | Bundle id | Same as Android |
|---|---|---|---|
| **9jaRide** (rider) | `RiderApp/` | `com.naijaridepro.rider` | `android/rider` |
| **9jaRide Pro Driver** | `DriverApp/` | `com.naijaridepro.driver` | `android/driver` |

They talk to the same backend (`X-App-Platform: ios` is already accepted by `/app-config`).

## How it is built

```
ios/
  Packages/Ninejaride/      Swift package: everything that is not a screen
    Sources/NinejaCore      server client, money/places/routes, chat, drop-off change, top-ups, inbox, icon paths
    Sources/RiderKit        every decision the rider app makes (RiderViewModel)
    Sources/DriverKit       every decision the driver app makes (DriverViewModel), location queue, trip-audio store
    Sources/NinejaUI        SwiftUI building blocks shared by both apps (buttons, inputs, map, chat, receipts...)
    Tests/                  182 XCTest tests
  RiderApp/  DriverApp/     the screens, plus the parts that touch the phone
  Shared/                   Keychain sign-in, CoreLocation, push (used by both apps)
  Config/                   build settings (API address, Mapbox token, team id)
  project.yml               XcodeGen description of the two Xcode projects
```

The rule from Android is kept: **screens hold no decisions**. A screen reads a view model and calls its functions, so the logic is tested without a phone.
The pieces that need an iPhone are small and live in one place each: `Shared/DeviceServices.swift` (Keychain, CoreLocation, push) and
`DriverApp/DriverPlatformIOS.swift` (background location, booking ring, trip audio).

## Build it (needs a Mac)

1. Install Xcode 16 or newer and XcodeGen: `brew install xcodegen`.
2. `cp Config/Local.xcconfig.example Config/Local.xcconfig` and fill in your Apple **Team ID** and the **Google Maps key for iOS** (restricted to the apps' bundle ids).
   This file is ignored by git.
3. **Push notifications:** create the iOS apps in the same Firebase project as Android (bundle ids above), download each `GoogleService-Info.plist`, and put
   one in `RiderApp/` and one in `DriverApp/` (ignored by git). Upload an **APNs key** (.p8) to Firebase (Project settings, Cloud Messaging). Without the plist
   the apps still run; they just get no push (the same "no Firebase" behaviour as Android).
4. `xcodegen generate && open NinejaRide.xcodeproj`, pick the `RiderApp` or `DriverApp` scheme and run on a **real iPhone** (location in the background, the
   microphone, push and the camera do not work in the Simulator).
5. For TestFlight / App Store: set the signing team and archive. The push setting follows the build type by itself (`APS_ENVIRONMENT` in `Config/`: development when run from Xcode, production for a Release/archive build). See `docs/STORE_RELEASE.md`.

To test against a backend on your own network instead of production, uncomment `API_BASE` in `Local.xcconfig` (plain http to a local address is allowed).

Run the shared-logic tests without a Mac (needs Docker): `cd Packages/Ninejaride && ./test.sh`.

## What was and was not verified (read this)

**Verified (26 Oct 2026, on a Mac with Xcode 27.1):**
- Both apps compile for the iOS Simulator (`xcodebuild -scheme RiderApp` and `-scheme DriverApp`, signing off), and all the shared-logic tests pass when run through
  Xcode on a simulator.
- The apps match the Android apps as of `develop` at `d634550`: the tab bar, the balance box with the eye (and every amount that hides with it), the driver's
  Earnings, Home and go-online checks, the rider's Wallet tab, location asked by iOS and explained only when it is off or refused, the 9 mark on the launch and
  sign-in screens, "Powered by 9jaRidePro", the dark map, a destination change reaching the driver at once, and the calendar-style date field.

**Not verified (needs an iPhone, or someone looking at the screens):**
- **Looked at on an iPhone 17 simulator** (26 Oct 2026, by the end-to-end tests above, which keep a screenshot of each step): the welcome, sign-up, code, Home, Trips, Wallet (also with amounts hidden),
  Add money, Account, Personal details and the Appearance sheet in the rider app, in dark and light; and the driver's sign-in, Home, Earnings (with amounts hidden), Profile and go-online switch. That showed the status bar
  unreadable on green headers (fixed: `lightStatusBar()` in `NinejaUI/Theme.swift`) and the SOS button wrapping (fixed). Not yet looked at: ride screens (offer, trip, collect), the go-online checks, onboarding, chat, the dark map with real tiles.
- Background location with the screen off, the booking ring, trip-audio recording, push delivery, the camera and gallery, the Google map and Paystack inside
  the app are written but untested on a device.
- Layout on different iPhone sizes and Dynamic Type has not been looked at. Text sizes follow the Android design scaled by `textScale` (0.9), as on Android.
- Android-only: the battery guidance for phone makers that close background apps (`BatteryGuidance.kt`). iOS has no equivalent; Low Power Mode is checked instead.

## Test it in Xcode

1. `cd ios && xcodegen generate && open NinejaRide.xcodeproj` (the project file is generated and not kept in git).
2. Pick the **RiderApp** or **DriverApp** scheme and an iPhone Simulator at the top, then press Run (Cmd R). Use a real iPhone for background location, push, camera.
3. Run the logic tests: choose the **NinejaCore**, **RiderKit** or **DriverKit** scheme and press Cmd U (or Product, Test). Results appear in the Test navigator (Cmd 6).
4. Dark mode: in the Simulator use Features, Toggle Appearance (Shift Cmd A); the rider app also has Account, Appearance (it starts dark).
5. Sign in with a number that exists on the server your `API_BASE` points at. Locally, uncomment `API_BASE` in `Config/Local.xcconfig`; staging and production codes
   come from the backend (the test code `0000` works only where the server runs in test mode).
6. Location in the Simulator: Features, Location, then Custom Location or City Run.

## End-to-end tests (the real apps against a real backend)

`UITests/RiderUITests.swift` signs up a new rider through the app and visits every tab, the wallet, the eye, Add money, Account, Personal details and the light and dark looks.
`UITests/DriverUITests.swift` signs in as an approved driver and checks Home, Earnings, the eye, Fund wallet, Profile (full marks, 5.0, for a driver nobody has rated) and the go-online switch.
They need a backend on this Mac in test mode (every code is 0000), so nothing real is sent:

1. Postgres with PostGIS, and Valkey: `brew install postgresql@17 postgis valkey`. Start them, then create the role and database the backend expects
   (`jaride` / `jaride`, database `jaride`, `CREATE EXTENSION postgis`). See `backend/docker-compose.yml` for the same settings.
2. `cd backend && npm ci && npx ts-node scripts/migrate.ts` (with `DATABASE_URL` set), then `npx nest build` and start it:
   `OTP_MODE=test RATE_LIMIT=off JWT_SECRET=<32+ characters> DATABASE_URL=... REDIS_URL=... PORT=3000 node dist/src/main.js`.
3. The driver test signs in as +2348055550001. Make that one approved driver once (the backend's `e2e.int.spec.ts` shows the calls: sign up, application, staff approval).
4. Run: `cd ios && xcodegen generate`, then
   `xcodebuild test -scheme RiderApp -destination 'id=<simulator id>' -only-testing:RiderUITests API_BASE=http://localhost:3000 CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=YES CODE_SIGNING_ALLOWED=YES DEVELOPMENT_TEAM=`
   (and `-scheme DriverApp -only-testing:DriverUITests`). Set `TEST_RUNNER_SCREENSHOT_DIR=<folder>` to keep a picture of every step.
   In Xcode itself: set `API_BASE` in `Config/Local.xcconfig`, pick the scheme, press Cmd U.

Build with **signing on** (an ad-hoc `-` identity is enough on the simulator). An unsigned build (`CODE_SIGNING_ALLOWED=NO`) cannot use the Keychain, so the app forgets
its sign-in and shows "Rider" with no name; that is the build, not the app. Grant location once with `xcrun simctl privacy <id> grant location <bundle id>`; the tests answer the notification question themselves.

## Things you must do or decide

- **Backend push for iPhones.** `backend/src/push/push.service.ts` sends *data-only* messages with an `android` block. iPhones show nothing for those. Add an
  `apns` block so a booking can ring a driver whose app is closed. For an offer: `apns: { headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
  payload: { aps: { alert: { title, body }, sound: 'booking_ring.wav', 'interruption-level': 'time-sensitive' } } }`; for trip updates the same without the sound
  name. This was not changed because that file has other uncommitted edits in the working tree. Without it, riders' trip updates and drivers' closed-app
  booking alerts will not arrive on iPhone; everything else works.
- **App icon** is made from the Android launcher artwork scaled up to 1024 px, so it is slightly soft. Replace
  `*/Assets.xcassets/AppIcon.appiconset/icon-1024.png` with a vector-sharp export when you have one.
- **Font:** Plus Jakarta Sans is used if you add `PlusJakartaSans-Regular.ttf` (variable font) to the target and list it under `UIAppFonts`; otherwise the system
  font is used, so nothing breaks.
- **App Store review** will want a privacy policy URL, the reason for "Always" location (written in the driver `Info.plist`), and for the driver app a demo
  driver account.
- Driver "Always" location: iPhone first asks "While using"; the app then asks for "Always" when the driver goes online (and shows the blue bar while sharing).
- The booking ring is a notification sound plus an in-app loop; unlike Android's full-screen incoming-call screen, an iPhone cannot take over a locked screen
  without CallKit. CallKit was not used; it can be added later if the plain notification proves too easy to miss.
