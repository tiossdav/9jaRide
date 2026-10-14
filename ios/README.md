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
2. `cp Config/Local.xcconfig.example Config/Local.xcconfig` and fill in your Apple **Team ID** and the **Mapbox public token** (the one the Android apps use).
   This file is ignored by git.
3. **Push notifications:** create the iOS apps in the same Firebase project as Android (bundle ids above), download each `GoogleService-Info.plist`, and put
   one in `RiderApp/` and one in `DriverApp/` (ignored by git). Upload an **APNs key** (.p8) to Firebase (Project settings, Cloud Messaging). Without the plist
   the apps still run; they just get no push (the same "no Firebase" behaviour as Android).
4. `xcodegen generate && open NinejaRide.xcodeproj`, pick the `RiderApp` or `DriverApp` scheme and run on a **real iPhone** (location in the background, the
   microphone, push and the camera do not work in the Simulator).
5. For TestFlight / App Store: set the signing team, change `aps-environment` in the two `.entitlements` files to `production`, archive.

To test against a backend on your own network instead of production, uncomment `API_BASE` in `Local.xcconfig` (plain http to a local address is allowed).

Run the shared-logic tests without a Mac (needs Docker): `cd Packages/Ninejaride && ./test.sh`.

## What was and was not verified (read this)

**Verified here (on Linux, in Docker):**
- All 182 tests of the shared logic pass: sign-in and codes, booking, fares, the ride loop, chat, drop-off change, scheduling, wallet and top-ups, the driver's
  application, going online, offers, the trip, SOS, the location queue, trip-audio storage and upload, the icon-path reader.
- Every Swift file, including all SwiftUI screens, parses (`swiftc -parse`), and every view-model member, icon and colour the screens use exists.

**Not verified (cannot be done without a Mac and an iPhone):**
- **The app layers have never been compiled or run.** SwiftUI, MapKit, CoreLocation, AVFoundation and Firebase only exist on Apple's platforms. Expect a first
  build to show some compile errors to fix (typically small: a modifier name, a type that needs an explicit annotation). None of the screens has been looked at.
- Background location with the screen off, the booking ring, trip-audio recording, push delivery, the camera and gallery, the Mapbox tiles and Paystack inside
  the app are written but untested on a device.
- Layout on different iPhone sizes and Dynamic Type has not been looked at. Text sizes follow the Android design scaled by `textScale` (0.9), as on Android.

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
