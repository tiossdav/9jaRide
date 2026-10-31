#!/usr/bin/env bash
# Builds the rider and driver apps against the STAGING server and copies the two .apk files to the folder given (default ~/Desktop/9jaRide-apk).
# Each build gets a newer version number than the last, so it installs over the app already on the phone and keeps the sign-in.
# They are signed with ~/.android/debug.keystore: keep a copy of that file, because an app signed with another key cannot be installed over this one.
#
#   ./staging-apks.sh [output-folder]
set -euo pipefail
cd "$(dirname "$0")"
OUT="${1:-$HOME/Desktop/9jaRide-apk}"
API="${STAGING_API:-https://ninejaride-api.onrender.com}"
sh ./gradlew :rider:assembleDebug :driver:assembleDebug -PdemoMode=false -PapiBase="$API"
mkdir -p "$OUT"
cp rider/build/outputs/apk/debug/rider-debug.apk "$OUT/9jaRide-rider-staging.apk"
cp driver/build/outputs/apk/debug/driver-debug.apk "$OUT/9jaRide-driver-staging.apk"
echo "done: $OUT"
