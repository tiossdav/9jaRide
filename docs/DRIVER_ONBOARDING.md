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

## Vehicle step, by arrangement

| Arrangement | What the driver does | Recorded |
|---|---|---|
| My Car, Fully Paid (`own`) | confirms the car is fully paid; sees that no vehicle repayment deduction applies | `{fullyPaid, vehicleRepayment: none}` |
| My Car, Payment in Progress (`own_payment_plan`) | enters what is still owed and the share of daily earnings; accepts it | balance, share, basis (earnings after service charge and tax), the wording |
| Business Vehicle (`business_vehicle`) | **nothing.** The vehicle step (step 5 of 6 on the website, 4 of 5 in the apps) is skipped completely | nothing |
| 9jaRide plan | nothing | none |

- The tick box is only ever ticked by the driver and belongs to the exact terms on the screen: changing a figure afterwards clears it. The backend refuses an application without `agreement.accepted === true` (400 `agreement_invalid`) for the two personal-car arrangements.
- The server stores the terms as data plus the exact wording shown (`driver_applications.agreement`), when the driver accepted and, when staff approve, who confirmed it and when. Staff see this on the application page.
- A driver fixing only a document after staff asked for changes is not asked to accept again, unless the terms changed.
- **Nothing is deducted because of this record.** Category B money moves only under the vehicle payment plan an administrator approves and the driver accepts again in the app (see `VEHICLE_PAYMENT_PLANS.md`).

### Business vehicles: administrator-controlled

- The driver never selects, reserves or assigns a vehicle and never enters or changes repayment terms. The client sends only `vehicle: {category}` and no agreement; the server stores none.
- **Only an administrator assigns a vehicle or takes it back** (`POST /fleet/vehicles/:id/assign`, `POST /fleet/assignments/:id/end` are `admin` only; a business user gets 403). A business still manages its own vehicle list (add, import, verify, pictures). The driver must have been approved first (409 `not_approved`) and the vehicle verified and free.
- **Default repayment plan:** each business has a default share (`businesses.default_deduction_bps`), set by an administrator when the business is created or later (`POST /fleet/businesses/:id/default-plan`, admin only; admin portal: Businesses, Default plan). An assignment without an explicit share uses it; an administrator may still name a different share for one assignment.
- **If the default changes**, it applies to vehicles given out afterwards only. A running assignment keeps the terms the driver accepted; changing those is a separate, explicit action with re-acceptance by the driver.
- After the assignment the driver sees the vehicle and the plan in the app (`GET /driver/vehicle-terms`) and accepts it as it is. The driver cannot change it (409 `set_by_owner`).

## LASDRI card

One document, the **front of the card**, everywhere. The backend never had a "back" document (older clients joined two photos into one picture); the website no longer asks for two photos, and all three clients say "front". Other documents are unchanged.

## Dates and the photo

- Every date field (date of birth, licence expiry, insurance expiry) shows a calendar icon and opens the picker when the field or the icon is pressed (website `Field`, Android and iOS `DateField`).
- The driver photo is taken with the camera only (website camera window, Android `TakePicture`, iOS camera): no gallery. The car photo is camera-only too; other documents may still come from the gallery.

## What the server checks when the application is sent

The website and the apps make the same checks beside the fields, so a mistake is caught early, but the server makes them itself
(`DriverApplicationsService.submit`, `FilesService.save`): nothing relies on the sender being one of our apps. Every refusal is a 400 with a `code`, a plain
`message` and, where it belongs to one field, a `field` the website and the apps use to take the driver back to it.

| Rule | Answer when broken |
|---|---|
| An application of this driver is already waiting for review | 409 `application_pending`. Checked **first**, before anything that costs money; the website and both apps treat it as "the first send got through" and show where the application stands |
| Date of birth is sent, is a real day (not before 1900) and the driver is 18 **today by the calendar in Lagos** | `invalid_dob`, `too_young`; `field: dob` |
| Every document the chosen arrangement needs is there. A re-sent application replaces the whole set, so a partial one would silently drop documents | `documents_missing`; `items` lists the missing kinds |
| Licence and insurance have an expiry date that is a real day, **after today in Lagos**, and no further ahead than a licence (10 years) or a policy (3 years) can run | `expiry_missing`, `invalid_expiry`, `expired_document`, `expiry_too_far`; `field: licenceExpiry` or `insuranceExpiry` |
| Every file is the driver's own and exists | `file_not_yours` |
| One picture is not used for two documents | `same_file_twice` |
| Only the insurance policy (and the older vehicle papers and road-worthiness certificate) may be a PDF; every other document is a photo | `wrong_file_type` |
| NIN, LASDRI number and licence number belong to one driver each (database primary key on kind and value) | 409 `duplicate_identifier`; `field` names it |

Dates are counted in **Lagos time** on the server whatever time zone the machine is set to (`backend/src/common/dates.ts`). The website and the apps use the
phone's or computer's own calendar for the same rules (`website-next/src/lib/applyRules.ts`), which is the same day for anyone in Nigeria.

### Files (`POST /files`)

- What a file is comes from its **first bytes** (JPEG, PNG, WebP or PDF), never from its name or the type the sender says. A picture whose header claims an
  absurd size (more than 16,000 pixels on a side or 100 megapixels), or whose header cannot be read, is refused: a few bytes can describe a picture that
  fills the memory of whoever opens it (the staff in the admin portal).
- 8 MB at most. Over that, 413 `file_too_large` with the words "that file is too big (8 MB at most)".
- **The same bytes from the same person are stored once** and give back the same id (SHA-256, `uploaded_files.sha256`, unique per owner): a double tap or a retry
  after a lost answer cannot create a second file. A different person's identical file is their own copy.
- A person has an allowance of 80 files and 200 MB in all (`UPLOAD_MAX_FILES`, `UPLOAD_MAX_BYTES_TOTAL`); past it, 429 `upload_limit`. A repeat of a file they
  already have does not use the allowance.
- 30 uploads in ten minutes per person (the general ceiling, see `docs/WEB_SECURITY.md`).
- Replaced files stay in the database (the table is append-only on purpose); the allowance is what bounds them.

### The NIN check

- **The NIN is not looked up in any official record, and it does not decide approval.** It is checked for its 11 digits and kept unique per driver (the admin portal
  says "Format checked"); the driver's licence is what is checked against the official record ([LICENCE_VERIFICATION.md](LICENCE_VERIFICATION.md)). The code still asks a
  NIN verifier when an application is sent, so a real provider can be added later without a rewrite.
- With no provider connected on a live service (`NODE_ENV=production`, `NIN_PROVIDER` unset) the answer is always **pending** with a note that staff confirm it, so the
  record never says "verified" for a check that was not made. (Before this, a stand-in called every 11-digit number "verified".) The admin endpoint to accept a NIN by
  hand still exists and records who did it and why, but nothing waits for it.
- `NIN_PROVIDER=stub` selects the stand-in on purpose (the Render test copy sets it, so testers are not held up). Unset, it is also the stand-in on a developer's
  machine and in the tests. Numbers ending 999 fail and 000 stay pending once, to try the other outcomes.
- A settled answer (verified or failed) for exactly the same driver, number, birth date and name is reused for 15 minutes (`NinService.checkOnce`): a provider may
  charge for each look-up, and a repeated send must not pay twice. "Pending" is never reused.
- The forms say "Our team checks this number" (not "we check this number for you") until a provider is connected.

### Numbers claimed by an application

NIN, LASDRI number and licence number are claimed when the application is sent. **A rejected application gives its claims back**, so the person the numbers really
belong to can apply with them; asking for changes keeps them (the same driver is still sorting out the same application). Staff cannot yet release a number by
hand without rejecting; that would be a small admin action to add.

### The spelling "lassdri"

Everything a person reads says **LASDRI**. The double-s `lassdri` is an internal name: the database column `driver_applications.lassdri_number`, the document kind
`lassdri` (two tables check it), the key in saved drafts (on the server, in browsers and on phones), the API field `personal.lassdri` and the identifier kind. It is
also in the apps already installed. It was kept on purpose: renaming it needs a database change plus a release that accepts both spellings for as long as old
apps and old drafts exist, for no benefit anyone can see. `DOCUMENT_LABELS` (backend) and `admin/src/ui.tsx` are where internal names become words.

## Asking the server no more often than needed

| Where | What stops a repeated request |
|---|---|
| Is this number taken? (website) | `lib/availability.ts`: an answer is kept for 5 minutes, the same question asked twice at once is sent once, a question the person has moved past is called back, a failure is "unknown" for 20 s and is not retried at once. Each number's answer is its own, so a slow reply for an older value can never replace the reply for the value now in the box (it used to leave the field on "Checking..." for ever) |
| Is this number taken? (apps) | 0.6 s after the last key, the earlier question is cancelled; checked only when the field is edited |
| Is this number taken? (server) | 30 a minute per driver, counted in the cache |
| Uploads | one at a time, held by a flag outside the page's state; the same file chosen again for the same document does nothing; the server returns the same id for the same bytes |
| Sending the application | one at a time; a second send meets 409 `application_pending` before any paid check; both apps and the website treat that as success |
| Sign-in code | one request at a time; if the code was accepted but creating the account failed on a bad connection, the next try uses the same proof and does not need (or pay for) another text message |
| Email status | kept for a minute and shared; not asked again when the form already shows the address as verified |
| Loading the form after sign-in | the three requests are retried **each on its own** |
| Saving progress | one request at a time, 1.5 s after the last change, nothing sent when nothing changed; the draft is removed by the server when the application arrives, so the page does not ask for that a second time |
| API | every route has a ceiling per person or per address (`backend/src/common/rate-limit.ts`, `docs/WEB_SECURITY.md`) |

In the development server (`next dev`) the page runs every effect twice on purpose, so the network tab shows doubled calls that do not exist in the live site.

## Limitations and decisions still open

- No tiers or layers, no business revenue-share calculation, no fixed-amount-per-week repayment.
- Refunds and reversals do not reverse repayment contributions automatically (there is no trip reversal flow yet). This needs a future financial-processing design.
- Business vehicle: one default share per business. Per-vehicle or per-tier plans, a fixed daily amount, a pay-by time and a separate revenue share are not modelled; ask before building them.
- iOS has not been compiled (no Mac): `AgreementRules.swift`, `OnboardingVerification.swift` and the view-model changes need a build and the iOS test run.
- Email codes by real email need `TERMII_EMAIL_CONFIG_ID` on the server; until then production says "codes by email are not available right now".

## Tests

- `backend/src/onboarding-checks.int.spec.ts`: everything in "What the server checks" above, a repeated send, the NIN look-up not repeated, numbers given back on rejection.
  `backend/src/uploads.int.spec.ts`: bytes not names, one copy of the same file, the size and allowance limits. `backend/src/application-drafts.int.spec.ts`: also the
  pictures it does not know, expired copies, and the clean-up. Unit: `common/dates.spec.ts`, `files/image-info.spec.ts`, `nin/*.spec.ts`.
- `website-next/src/**/*.test.ts` (`npm test`): the number-check cache and out-of-order replies, the file checks, dates in the person's own calendar, saving progress.
- `backend/src/onboarding-verification.int.spec.ts` (17): code sent and never shown, wrong/expired/replayed/attempts/cooldown/limits, per-account and per-address binding, delivery failure, changed address, server-side enforcement, the three agreements, staff view and confirmation, resubmission, LASDRI.
- Android: `driver/src/test/.../AgreementRulesTest.kt` (6). iOS: `DriverTests.swift` (updated and added, not run).
- Website: the browser script exercised the form on a phone and a desktop viewport against a mocked API (113 checks).

## Messages for number checks (NIN, LASDRI, licence)

One set of sentences, `backend/src/common/verification-messages.ts` and `website-next/src/lib/messages.ts`: already in use, invalid format, could not be confirmed, service unavailable, details do not match, manual review, success, please correct. A number already held by someone else says only that it is in use, never by whom.

## Shared interface rules (website, admin portal, apps)

- **Buttons:** the height is a minimum, never fixed, so a long label wraps and the button grows instead of the label spilling out (root cause: fixed heights and `white-space: nowrap`). Two buttons side by side stack on a narrow screen with the main action on top.
- **Progress bars** appear only inside a multi-step form: creating an account and the application steps. Not on sign-in, the thank-you, or the status screen. A business vehicle's flow has one step fewer and its progress counts accordingly.
- **Information icons** on the three ways to drive: the description is hidden until the icon is pressed (hover on desktop, tap, or keyboard), opens inside the card so it cannot be clipped, closes with the icon, Close, Escape or a press elsewhere, and never changes the choice.
- **Money boxes** show thousands separators while typing and keep the cursor in place; the stored value is plain digits (website `lib/money.ts`, admin `moneyChange`, Android `MoneyTransformation`, iOS `groupThousands`/`moneyDigits`). The number sent to the server is kobo made from those digits and the server validates it again. Whole-naira boxes drop pasted decimals.
- **Input states:** default, hover, focus (border and ring, not clipped), error (associated message), disabled and read-only (flat, dashed, with a reason when given); reduced motion is respected.
