# Putting the apps in the stores

The iPhone ids differ from Android on purpose: `com.naijaridepro.*` was already registered in another Apple developer account, and Apple keeps bundle ids unique across all accounts.

Both apps are the same pair on both phones: **9jaRide** (rider) and **9jaRide Pro Driver**.

| | Android (Google Play) | iPhone (App Store) |
|---|---|---|
| Rider | `com.naijaridepro.rider` | `com.ninejaride.rider` |
| Driver | `com.naijaridepro.driver` | `com.ninejaride.driver` |

These names can never be changed once an app is uploaded. Both apps talk to `https://api.9jaridepro.com`.

## Android

### 1. Make your release key (once, ever)
Google wants every update signed by the same key. Make it on your Mac, keep the file OUTSIDE this project folder, and keep a copy somewhere safe (a password manager or an encrypted drive). If you lose it you can still update through Google's "reset upload key", but it takes days.

```
mkdir -p ~/9jaride-keys
keytool -genkeypair -v -keystore ~/9jaride-keys/upload.jks -alias 9jaride -keyalg RSA -keysize 2048 -validity 9125
```
- `mkdir -p ~/9jaride-keys` makes a private folder in your home folder.
- `keytool -genkeypair` is Java's tool for making a key. `-keystore ~/9jaride-keys/upload.jks` is the file it creates. `-alias 9jaride` is the key's name inside that file. `-keyalg RSA -keysize 2048` is the standard strength. `-validity 9125` is about 25 years.
- It asks for a password (twice) and some details about you. Remember the password; nobody can read it back.

### 2. Build the two upload files
```
cd android
export RELEASE_KEYSTORE=$HOME/9jaride-keys/upload.jks
export RELEASE_KEY_ALIAS=9jaride
read -s RELEASE_KEYSTORE_PASSWORD; export RELEASE_KEYSTORE_PASSWORD
read -s RELEASE_KEY_PASSWORD; export RELEASE_KEY_PASSWORD
./release-bundles.sh 1.0.0
```
- The `export` lines tell the build where the key is. `read -s` lets you type the password without it showing on screen or being saved in your history (type it, press Enter; do it twice, they are the same password unless you chose different ones).
- `./release-bundles.sh 1.0.0` builds both apps for the real server, never in demo mode, and puts `9jaRide-rider-1.0.0.aab` and `9jaRide-driver-1.0.0.aab` in `~/Desktop/9jaRide-store`.
- For the next update use a higher number, for example `1.0.1`.

### 3. Google Play Console (you, in the browser)
1. Create the two apps (name, language, free, app).
2. In each app, turn on **Play App Signing** when asked (it is the default), and upload the `.aab` under **Testing → Internal testing → Create release**.
3. Add yourself and testers by email under **Internal testing → Testers**, and send them the opt-in link.
4. Fill in the policy forms Google asks for: privacy policy link, data safety (the apps use location, phone number, name, photos for documents, and the driver app records trip audio), content rating, and target audience. Location in the background (driver app) needs a short explanation and a video; Google will tell you what it wants.
5. Add the SHA-1 of the Play signing key to the Firebase project and the Google Maps key restrictions (Play Console shows it under **Setup → App signing**), or maps and sign-in with push will not work for the store builds.

## iPhone

### 1. One time, in your Apple developer account
1. **Identifiers:** create two App IDs with the iPhone bundle ids above and tick **Push Notifications**.
2. **App Store Connect → Apps:** create the two apps with the same bundle ids.
3. **Keys:** create an APNs key (.p8), download it once, and upload it in Firebase (Project settings → Cloud Messaging).
4. **Firebase:** add the two iPhone apps, download each `GoogleService-Info.plist`, and put one in `ios/RiderApp/` and one in `ios/DriverApp/` (git ignores them).

### 2. On your Mac
1. `cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig` if you have not, and set your Team ID and the Google Maps key for iOS.
2. In `ios`, run `xcodegen generate`, then open `NinejaRide.xcodeproj`.
3. In Xcode: sign in under **Settings → Accounts**, pick the scheme (RiderApp), choose **Any iOS Device**, then **Product → Archive**.
4. In the Organizer window press **Distribute App → App Store Connect → Upload**. Do the same for DriverApp.
5. In App Store Connect → TestFlight, add testers once the build finishes processing (a few minutes).

The push setting is automatic: development when you run from Xcode, production for an archive.

## Before you invite testers
- The backend with the pause-categories release must be live (it is), with Ride fees set and Pause categories pressed in the admin, or riders will find no ride to book.
- Test: sign up as a rider, request a ride, sign up and be approved as a driver, accept it, finish it, pay, and rate.
