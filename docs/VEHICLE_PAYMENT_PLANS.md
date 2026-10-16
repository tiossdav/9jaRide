# Vehicle payment plans ("My Car — Payment in Progress")

A driver who is still paying for their own car can set aside a share of every trip's earnings toward it. The money is kept in a **Vehicle Payment Savings** balance that is separate from the spendable wallet, backed by the ledger.

## Order of money on every trip

1. Fare (includes the flat Lagos tax line).
2. 9jaRide service charge (commission; by default calculated on the fare without tax).
3. Lagos tax.
4. **Vehicle line**, a percentage of what is left (the driver's share), never of the fare.
5. Net payout to the driver.

| Category | Vehicle line |
|---|---|
| A. My Car — Fully Paid | none |
| B. My Car — Payment in Progress | share goes to the driver's own `vehicle_savings:<driverId>` ledger account |
| C. Business Vehicle | repayment to the business (existing `vehicle_deductions` flow, unchanged) |

A and B or C never run together: approving or assigning a different vehicle is refused while a plan is live (`payment_plan_in_progress`).

## Lifecycle

`awaiting_agreement` -> (driver accepts) -> `active` <-> `suspended` -> `completed` | `cancelled`.

- Admin approval of an application for this arrangement creates the plan (admin role only; support and finance cannot approve).
- The driver must accept the terms before anything is deducted. The database refuses `active`/`suspended` without an acceptance time.
- Any change of percentage or outstanding balance returns the plan to `awaiting_agreement` until re-accepted.
- The plan completes automatically when the outstanding balance reaches zero; the last contribution is capped at the remaining balance, and the driver is notified (in-app and push).
- Completed and cancelled plans are final (guard trigger).

## Settings

Setting `vehicle_savings` (maker-checker, `/admin/settings/vehicle_savings`): `defaultBps` (2000 = 20%) and `maxBps` (5000 = 50%). A plan's own percentage is chosen at approval within 1–90% and the setting's maximum.

## Ledger and audit

- `vehicle_payment_contributions`: append-only, one row per ride (`ride_id` UNIQUE), recording the rate in force (`bps`), driver share, amount, saved-after and remaining-after. Historical rates are therefore preserved when a percentage changes.
- `vehicle_payment_events`: append-only record of every plan action with who did it.
- Ledger transaction key `trip:<rideId>` makes posting idempotent: replays, retries and concurrent settlements cannot deduct twice.
- Savings are never platform revenue and are excluded from the platform account list in the finance console.
- Savings can only leave the account by an explicit, audited action; payouts of savings through the normal wallet payout are refused.

## Where it shows

- Driver apps (Android, iOS): wallet card (saved, owed, remaining, percent, history, status), agreement step, and a per-trip breakdown: service charge, earnings before the vehicle payment, vehicle payment with percent, saved/repaid so far, still owed, amount kept.
- API: `GET /driver/vehicle-savings`, `POST /driver/vehicle-savings/accept`; trips and earnings responses carry `serviceChargeKobo`, `payoutBeforeVehicleKobo`, `vehicle`, `otherDeductions`, `netPayoutKobo`.
- Admin portal: Vehicle savings list and detail, terms/suspend/resume/complete/cancel, rules setup, and a payment section in onboarding review.

## Rolling out

Migrations 039 and 040 must be applied by the migrator role **before** the new API is deployed (the production override skips migrations). Deploy only after the suites pass and with the owner's approval.

## Tests

`backend/src/vehicle-savings.int.spec.ts`, `backend/src/earnings-categories.int.spec.ts` (same gross, service charge and tax for categories A, B and two C tiers), `savings.calc.spec.ts`.
