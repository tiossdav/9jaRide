# Driver onboarding: email proof, vehicle agreements, LASDRI

Applies to the website form, the Android driver app and the iOS driver app. All three talk to the same backend, and the **backend decides**: the apps only mirror its rules.

## Email address: proved before the driver goes on

On the Personal details step the driver enters their email, asks for a code, types it, and only then can continue.

| Step | Endpoint | Notes |
|---|---|---|
| Status | `GET /driver/email` | the address this account has already proved, if any |
| Send a code | `POST /driver/email/code` `{email}` | the answer never contains the code |
| Verify | `POST /driver/email/verify` `{email, code}` | 400 `email_code_invalid` for a wrong or expired code, 429 `email_code_attempts` after too many wrong guesses |
| Send the application | `POST /driver/application` | refused with 400 `email_not_verified` unless the address is the one proved |

Security rules (all enforced in `backend/src/auth/email-verification.service.ts`):

- A code belongs to one account **and** one address; only a hash is stored; it works once and expires (`OTP_TTL_SECONDS`, 5 minutes).
- Only the newest code works; asking again kills older ones.
- `OTP_MAX_ATTEMPTS` (5) wrong guesses kill a code. Guesses are counted atomically, so parallel guessing cannot get extra tries.
- Requests are limited per account (gap between requests, per 15 minutes, hour and day) and per source address, with the same `OTP_*` settings as sign-in codes. The check and the new code are recorded in one locked step, so two requests at once cannot both pass. A refused request sends nothing.
- The code is not in any answer, log line or error message. A failed send kills that code and says so (`email_code_not_sent`, `email_code_unavailable`).
- Changing the address leaves the earlier proof behind: the application is accepted only for the exact address proved.
- A wrong code is a 400, not a 401, on purpose: the apps read 401 as "your sign-in ended".
- Phone sign-in codes are untouched. In test mode (`OTP_MODE` not `live`) the code is 0000 and request limits are off; guess limits stay on.

Tables: `email_verifications` (codes), `verified_emails` (one proved address per account), `driver_applications.email_verified_at`.

## Vehicle agreements (collected and recorded, not enforced)

| Arrangement | What the driver does | Recorded |
|---|---|---|
| My Car, Fully Paid (`own`) | confirms the car is fully paid; sees that no vehicle repayment deduction applies | `{fullyPaid, vehicleRepayment: none}` |
| My Car, Payment in Progress (`own_payment_plan`) | enters what is still owed and the share of daily earnings; accepts it | balance, share, basis (earnings after service charge and tax), the wording |
| Business Vehicle (`business_vehicle`) | business name, optional plate and model, daily amount (₦), pay-by time, other obligations, whether a **separate** revenue share applies (and its percent or terms); acknowledges the consequence text | all of it, with the revenue share kept apart from the daily payment |
| 9jaRide plan | nothing | none |

- The tick box is only ever ticked by the driver and belongs to the exact terms on the screen: changing a figure afterwards clears it. The backend refuses an application without `agreement.accepted === true` (400 `agreement_invalid`).
- The server stores the terms as data plus the exact wording shown (`driver_applications.agreement`), when the driver accepted (`agreement_accepted_at`) and, when staff approve the application, who confirmed it and when (`agreement_confirmed_at/by`). Staff see this on the application page in the admin portal.
- A driver fixing only a document after staff asked for changes is not asked to accept again, unless the terms they accepted changed.
- **Nothing is deducted because of this record.** Category B money still moves only under the vehicle payment plan an administrator approves and the driver accepts again in the app (see `VEHICLE_PAYMENT_PLANS.md`). Category C's daily payment is a business agreement; the application does not collect or enforce it, and the vehicle-collection text is a policy acknowledgement, not an action the system performs.

## LASDRI card

One document, the **front of the card**, everywhere. The backend never had a "back" document (older clients joined two photos into one picture); the website no longer asks for two photos, and all three clients say "front". Other documents are unchanged.

## Dates and the photo

- Every date field (date of birth, licence expiry, insurance expiry) shows a calendar icon and opens the picker when the field or the icon is pressed (website `Field`, Android and iOS `DateField`).
- The driver photo is taken with the camera only (website camera window, Android `TakePicture`, iOS camera): no gallery. The car photo is camera-only too; other documents may still come from the gallery.

## Limitations and decisions still open

- No tiers or layers, no business revenue-share calculation, no fixed-amount-per-week repayment: onboarding only records what was agreed.
- Refunds and reversals do not reverse repayment contributions automatically (there is no trip reversal flow yet). This needs a future financial-processing design.
- The calculation basis for category C is not defined by the business terms yet; the record states the daily amount and deadline only.
- iOS has not been compiled (no Mac): `AgreementRules.swift`, `OnboardingVerification.swift` and the view-model changes need a build and the iOS test run.
- Email codes by real email need `TERMII_EMAIL_CONFIG_ID` on the server; until then production says "codes by email are not available right now".

## Tests

- `backend/src/onboarding-verification.int.spec.ts` (17): code sent and never shown, wrong/expired/replayed/attempts/cooldown/limits, per-account and per-address binding, delivery failure, changed address, server-side enforcement, the three agreements, staff view and confirmation, resubmission, LASDRI.
- Android: `driver/src/test/.../AgreementRulesTest.kt` (6). iOS: `DriverTests.swift` (updated and added, not run).
- Website: the browser script exercised the form on a phone and a desktop viewport against a mocked API (113 checks).
