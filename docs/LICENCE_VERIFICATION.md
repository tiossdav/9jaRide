# Driver's licence verification (QoreID)

Written for whoever runs or maintains the API. The NIN is **not** looked up (it is format-checked and kept unique, as before). Only the driver's licence is
checked against the official record.

## The three layers
1. **Format** (free, instant): 6 to 20 letters and digits once spaces, dashes and slashes are removed. Anything else never leaves our server.
2. **Duplicate** (free, our database): a licence number can belong to one driver only (the existing rule at the moment the application is saved).
3. **QoreID lookup** (billed on 200 and 404 only): `POST /v1/ng/identities/drivers-license/{number}` with the driver's first and last name (the API requires both).
   Layers 1 and 2 take milliseconds; layer 3 is as fast as QoreID answers (the form waits up to 3 seconds, then carries on and the check finishes in the background).

## What happens
* **When:** as soon as the driver leaves the licence box on the Documents step, and once when a saved form comes back with a number in it. Sending the application
  asks again only if it was never asked.
* **Once per driver and number.** The answer is stored (`identity_checks`) with a keyed hash of the number, so closing the browser, another device, a reload, sending the
  application or a reviewer opening it never costs another lookup. Changing the number is the only thing that does, and a few new numbers per driver per day are allowed.
* **Verified** means the number exists in the record. **Not found** (404) stops the application from being sent until the driver corrects the number, and is not retried by itself.
* **Outages are free and invisible:** a timeout, 5xx, 424 or 429 leaves the check *pending* and it is asked again after 1, 5, 30, 120 and 360 minutes, then gives up (`error`; staff can
  press "Check now"). The driver is never told it failed and is never held up.
* **Name hint:** the driver's account name is compared with the record's first and last name in either order (middle names, case, accents and one typo in a long word are forgiven).
  Result `match`, `partial` or `mismatch`, shown to staff as a flag on the waiting list and the review page. It blocks nothing and the driver never sees it.
* **Kept from the record** (QoreID deletes its copy after 24 hours): the verdict, the name hint, the record's **expiry date and date of birth** (so those can be compared later without paying
  again), the provider's reference and the time. Not kept: the photo, the address, the names, the number (only its last four characters and a hash; the number itself is held only while a retry is waiting).
* **Approval** needs the licence verified by QoreID, and only that: there is no "accept by hand" for the licence, so while QoreID is down approval waits. The NIN no longer decides approval
  (the review page says "Format checked"). An older application that was never checked is asked once at approval, or with **Check now** (admins). Check again is billed again.

## Switching on
1. Put the keys in the server's environment (never in git): `LICENCE_PROVIDER=qoreid`, `QOREID_CLIENT_ID`, `QOREID_SECRET` (use the **test** pair first; the address is the same for both).
   Optional: `LICENCE_DAILY_PER_DRIVER` (5), `LICENCE_MONTHLY_BUDGET` (5000 billed lookups; 0 = no cap), `IDENTITY_HASH_KEY`.
2. Apply migration 044 and the grants (`identity_checks`), then deploy. With `LICENCE_PROVIDER` unset nothing changes for anyone.
3. Run it for a week without relying on it (watch the name flags and the number of pending/error checks), then keep it on.
4. To switch off in an emergency: set `LICENCE_PROVIDER=off` and restart; applications and approvals carry on without the check.

## Token
QoreID's token (`POST /token`, client id and secret) lasts what its answer says (`expiresIn`, "7200 secs" at the time of writing). It is read from the answer, kept in memory, renewed after 80% of
its life, renewed again once if QoreID answers 401, and shared by all checks (one request when many need it at once).

## Tests
`name-match.spec.ts`, `qoreid.verifier.spec.ts` (token life, single request, 401 retry, how each status is read), `licence-check.int.spec.ts` (once-only, outage then settle, mismatch flag,
approval gate, daily and monthly limits, staff re-check), and a browser run of the Documents step. The stand-in provider mirrors QoreID's test data (licence `63184876213` is Dillon Bunch;
numbers ending 404 are not found, 503 fail once, 777 belong to someone else).
