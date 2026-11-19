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

1. In Google Cloud, with Fleet Engine enabled, create **two service accounts**: one for drivers and one for riders. Give each only its own Fleet Engine role (the Driver SDK user role and the Consumer SDK user role; check the exact names under "roles" in Google's Fleet Engine basics guide). Never use an administrator account: the token would let a phone do far more than it should.
2. For each, create a key (JSON). **The file is the secret.** Do not put it in git, chat or an email.
3. On the server, turn each file into one line and put it in `/opt/9jaride/deploy/hostinger/.env`:
   ```
   FLEET_ENGINE_DRIVER_CREDENTIALS=$(base64 < driver-key.json | tr -d '\n')
   FLEET_ENGINE_CONSUMER_CREDENTIALS=$(base64 < consumer-key.json | tr -d '\n')
   ```
   (paste the resulting text after the `=`; the value may also be the JSON itself or a file path). Then `docker compose --env-file .env up -d api` and look for `Fleet Engine tokens on for: driver, consumer` in the log. Delete the key files from the server.
4. `FLEET_ENGINE_TOKEN_SECONDS` is optional: 3000 by default, never under 60 or over 3480.

Rotate a key by creating a new one, changing the line, restarting the API, and then deleting the old key in Google Cloud.

## Still to do (not part of this change)

* Create each vehicle and trip in Fleet Engine (with the same ids) from the API when a driver goes online and a ride is booked.
* The Driver SDK and Consumer SDK in the apps, each with an auth-token provider that calls the two endpoints above.
