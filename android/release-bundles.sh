#!/usr/bin/env bash
# Builds the two store bundles (.aab) for Google Play: the rider app and the driver app, signed with YOUR release key.
# Always the real server and never demo mode, so a store build can not ship sample data by mistake.
#
#   export RELEASE_KEYSTORE=/path/to/your-release-key.jks   (the file; keep a copy somewhere safe, outside this folder)
#   export RELEASE_KEY_ALIAS=9jaride                        (the alias you gave when you made the key)
#   read -s RELEASE_KEYSTORE_PASSWORD; export RELEASE_KEYSTORE_PASSWORD   (type it; nothing is shown)
#   read -s RELEASE_KEY_PASSWORD; export RELEASE_KEY_PASSWORD
#   ./release-bundles.sh 1.0.0 [output-folder]
#
# The number after the name must go up every time you upload (Play refuses an equal or lower one); versionCode is made from the clock.
set -euo pipefail
cd "$(dirname "$0")"
VERSION="${1:-}"
OUT="${2:-$HOME/Desktop/9jaRide-store}"
API="${STORE_API:-https://api.9jaridepro.com}"
[ -n "$VERSION" ] || { echo "Say the version, for example: ./release-bundles.sh 1.0.0"; exit 1; }
for v in RELEASE_KEYSTORE RELEASE_KEY_ALIAS RELEASE_KEYSTORE_PASSWORD RELEASE_KEY_PASSWORD; do
  [ -n "${!v:-}" ] || { echo "$v is not set: see the top of this file."; exit 1; }
done
[ -f "$RELEASE_KEYSTORE" ] || { echo "No key file at $RELEASE_KEYSTORE"; exit 1; }
case "$RELEASE_KEYSTORE" in "$PWD"/*|"$(cd .. && pwd)"/*) echo "Keep the key file outside the project folder."; exit 1;; esac
sh ./gradlew :rider:bundleRelease :driver:bundleRelease -PdemoMode=false -PapiBase="$API" -PversionName="$VERSION"
mkdir -p "$OUT"
cp rider/build/outputs/bundle/release/rider-release.aab "$OUT/9jaRide-rider-$VERSION.aab"
cp driver/build/outputs/bundle/release/driver-release.aab "$OUT/9jaRide-driver-$VERSION.aab"
echo "done: $OUT"
