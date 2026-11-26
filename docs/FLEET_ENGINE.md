# Google Fleet Engine: the tokens the apps need

Fleet Engine is Google's live-map and trip-sharing backend. Its Driver SDK (driver app) and Consumer SDK (rider app) do not use a password: every call carries a short-lived **JSON Web Token** (JWT) that **our server** signs. This is that part, and only that part. Creating vehicles and trips in Fleet Engine, and the two SDKs in the apps, are separate work.

## What was built

* `GET /driver/fleet-engine/token` (a signed-in driver): a token for the driver's **active vehicle**. Our `vehicles.id` is used as the Fleet Engine vehicle id.
* `GET /rides/:id/fleet-engine/token` (a signed-in rider): a token for **their own** trip that has not ended. Our `rides.id` is used as the Fleet Engine trip id. Someone else's trip, a finished trip and a made-up id all answer 404.
* The answer is `{ token, expiresAt, expiresInSeconds, vehicleId | tripId }`, never cached. The apps' SDKs call it again as a token runs out.
* Without a key set up the answer is `503 fleet_engine_unavailable` and nothing about the keys is shown. The startup log says which of the two are on.

Code: `backend/src/fleet-engine/` (`fleet-engine-auth.ts` signs, `fleet-engine.service.ts` checks who may have what).

## Why this is not Google's "Fleet Engine Authentication Library"

That library exists for **Java** only (`github.com/googlemaps/java-fleetengine-auth`). Our API is Node.js. Google's own guide says that where the library cannot be used, the token is built by hand with the same claims, and that is what `fleet-engine-auth.ts` does:

| | |
|---|---|
| Header | `alg` RS256, `typ` JWT, `kid` = the key's `private_key_id` |
| Claims | `iss` and `sub` = the service account's `client_email`; `aud` = `https://fleetengine.googleapis.com/`; `iat`, `exp` (at most one hour after `iat`; ours is 50 minutes) |
| Scope | `authorization`: `{ "vehicleid": "<id>" }` for the Driver SDK, `{ "tripid": "<id>" }` for the Consumer SDK. Never `"*"`: that is for backends only, and our code refuses it |

Reference: https://developers.google.com/maps/documentation/mobility/fleet-engine/essentials/set-up-fleet/jwt

## Setting it up (once)

1. In the Google Cloud project (`jaride-mobility`), with Fleet Engine enabled (`gcloud --project=PROJECT_ID services enable fleetengine.googleapis.com`; if that is refused, the project has not been approved yet and your Google representative has to do it), create **three service accounts**, using Google's names and roles for on-demand rides ([Google's guide](https://developers.google.com/maps/documentation/mobility/fleet-engine/essentials/set-up-fleet/create-project)):
   ```
   gcloud --project=PROJECT_ID iam service-accounts create fleet-engine-admin
   gcloud projects add-iam-policy-binding PROJECT_ID --member=serviceAccount:fleet-engine-admin@PROJECT_ID.iam.gserviceaccount.com --role=roles/fleetengine.ondemandAdmin

   gcloud --project=PROJECT_ID iam service-accounts create fleet-engine-driver-sdk
   gcloud projects add-iam-policy-binding PROJECT_ID --member=serviceAccount:fleet-engine-driver-sdk@PROJECT_ID.iam.gserviceaccount.com --role=roles/fleetengine.driverSdkUser

   gcloud --project=PROJECT_ID iam service-accounts create fleet-engine-consumer-sdk
   gcloud projects add-iam-policy-binding PROJECT_ID --member=serviceAccount:fleet-engine-consumer-sdk@PROJECT_ID.iam.gserviceaccount.com --role=roles/fleetengine.consumerSdkUser
   ```
   * `fleet-engine-driver-sdk` and `fleet-engine-consumer-sdk` are the two that **sign the tokens this change hands to the phones** (`FLEET_ENGINE_DRIVER_CREDENTIALS` and `FLEET_ENGINE_CONSUMER_CREDENTIALS`).
   * `fleet-engine-admin` is for the server's own calls to Fleet Engine (creating vehicles and trips), which are not part of this change. Never use it to sign a phone's token: it could do far more than a phone should. Google's guide says this role uses the server's default Google credentials (Application Default Credentials), not signed tokens, and that it ignores the custom token claims, so it is only ever used on the server, never put in an app.
2. For each, create a key (JSON). **The file is the secret.** Do not put it in git, chat or an email.
3. On the server, turn each file into one line and put it in `/opt/9jaride/deploy/hostinger/.env`:
   ```
   FLEET_ENGINE_DRIVER_CREDENTIALS=$(base64 < driver-key.json | tr -d '\n')
   FLEET_ENGINE_CONSUMER_CREDENTIALS=$(base64 < consumer-key.json | tr -d '\n')
   ```
   (paste the resulting text after the `=`; the value may also be the JSON itself or a file path). Then `docker compose --env-file .env up -d api` and look for `Fleet Engine tokens on for: driver, consumer` in the log. Delete the key files from the server.
4. `FLEET_ENGINE_TOKEN_SECONDS` is optional: 3000 by default, never under 60 or over 3480.

Rotate a key by creating a new one, changing the line, restarting the API, and then deleting the old key in Google Cloud.

## Checking the setup against the real service

Google's [verify guide](https://developers.google.com/maps/documentation/mobility/fleet-engine/essentials/set-up-fleet/verify) creates a trial vehicle with a hand-made token, signed by `gcloud iam service-accounts sign-jwt` so that no key file is needed for the test. Its claims are the same as the ones this code signs (`iss`, `sub`, `aud`, `iat`, `exp`, `authorization.vehicleid`). A correct answer is the vehicle's name, `providers/PROJECT_ID/vehicles/VEHICLE_ID`. Fleet Engine deletes vehicles that have not been updated for 7 days, so the test vehicle disappears by itself.

## Still to do (not part of this change)

* Create each vehicle and trip in Fleet Engine (with the same ids) from the API when a driver goes online and a ride is booked.
* The Driver SDK and Consumer SDK in the apps, each with an auth-token provider that calls the two endpoints above.

## Safeguards in the token endpoints

- A driver only gets a token for their **own active, unsuspended** vehicle; a rider only for their **own trip that has not ended**. Anything else is a 404.
- The server refuses to sign with a key that looks wrong: an account named like an admin one, or the same account used for both the driver and consumer key. It logs why (never the key) and answers "unavailable".
- Both endpoints are rate-limited (60 per 10 minutes per person) and answer `Cache-Control: no-store`.
- Every issue is logged with the vehicle or trip id only, never the token.
- The admin account (`fleet-engine-admin`) is never given to the apps. The server will call Fleet Engine with it through Application Default Credentials.
- The wildcard `*` can never be put in a token (`assertResourceId`).
