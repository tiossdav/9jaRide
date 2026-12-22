# 9jaRide: the business rules, and what each admin screen deals with

Written for the owner of the business. Part 1 states the rules the platform follows. Part 2 goes through every screen of the admin portal and says what it deals with and which rules apply there. Where a number is a starting value that you can change, it says so. Where a decision is still yours to make, it is listed in Part 3.

For a plain list of tabs and who sees them, see ADMIN_TABS.md. For who may do what, see STAFF_ACCESS.md.

---

## Part 1: The rules

### 1. Who can do what

| Role | Rule |
|---|---|
| **Admin** | Everything, including prices, setup and the team. |
| **Support** | Day-to-day operations: look at trips and people, answer support tickets, handle safety alerts and driver applications. Cannot change prices or move money. |
| **Finance** | The money screens. Approves what others propose. |
| **Business** | A fleet company: sees only its own vehicles and drivers. |
| **Partner** | View only. Sees every screen an administrator sees (except Trip Recordings and the private details of people) and can change, add or delete nothing. |

- A new team member receives an email with a one-time password and must choose their own before doing anything else (at least 8 characters, letters and numbers).
- A team member who forgets their password asks for an emailed link (works once, 30 minutes). Changing a role or switching someone off signs them out at once.
- Every change a team member makes is written to the Activity Logs and cannot be edited or deleted afterwards. Ordinary looking-at-a-page is not recorded; refused attempts, sign-ins and password changes are.

### 2. The two-person rule

Anything that changes money or prices is proposed by one person and approved by a **different** person. Nobody can approve their own request. This applies to:

- fare changes (trip fees and surge)
- the service charge (Revenue Setup, and who it is shared with)
- vehicle savings
- refunds
- financial corrections (Adjustments)
- payouts (driver and stakeholder)

A price or revenue change starts from a date and time that you choose, so past trips stay explainable.

### 3. What a rider is charged

The fare is built from lines, set per ride type:

| Line | What it is |
|---|---|
| Booking fee | The base amount for starting a trip. |
| Distance fee | A rate per kilometre actually driven with the rider. |
| Time fee | A rate per minute of the trip. |
| Waiting fee | A rate per minute the driver waits at the pickup, after a free waiting window. |
| LSG Tax | A flat tax amount added to each trip and remitted to the tax account. |
| Toll fee / Car park fee | Added when the trip passed a recorded toll gate, or started or ended inside a recorded car park. Paid to the driver in full, with no service charge taken. |
| Surge | A multiplier for busy places and times, set as zones. Zones are never added together: the highest that applies is used, and never more than the ceiling (1.5 times unless changed, never above 3). |
| Promo | A discount from a promo code, shown with a minus sign. |

- The rider sees a price range before booking. The final fare is worked out from the distance and time actually driven.
- The real distance comes from the driver's GPS, ignoring bad readings. If the distance a driver reports is much longer than the route driven, the trip is flagged for review.
- Money is kept in the smallest unit (kobo), so there are no rounding errors.

### 4. What the platform keeps

- The **9jaRide service charge** is 10% of the fare before tax, after the booking fee has come off. The owner can change the percentage in Revenue Setup.
- It applies to **drivers only**. It is taken from the driver's share, is never added on top of the rider's bill, and does not appear on the rider's receipt or anywhere in the rider app.
- The **booking fee** belongs to the platform. The booking fee, the LSG tax and any toll charges are taken off before the driver's share is worked out; a toll is paid to the driver in full, and the service charge is not taken on it.
- Until you set a split, the platform keeps all of the service charge. In Revenue Setup you can name other parties and the percentage each receives; the shares must add up to 100%. Each trip is shared using the setup that was in force when it was booked.
- A promo discount is paid for by the platform. The driver is paid in full.

**Worked example.** The rider pays ₦4,970, which includes ₦30 LSG tax. The fare before tax is ₦4,940. The booking fee is ₦1,000, so the service charge (10%) is 10% of ₦3,940 = ₦394. The driver's share is ₦4,940 − ₦1,000 − ₦394 = ₦3,546.

### 5. Paying and getting paid

- **Cash:** the rider pays the driver in hand and the driver confirms it. 9jaRide recovers its service charge and the tax from the driver's wallet, which can take it below zero.
- **Wallet:** the fare is held from the rider's wallet when the search starts and settled when the trip ends. The platform then pays the driver's share into the driver's wallet.
- **Driver debt:** a driver's debt is simply a negative wallet. Money that reaches the wallet (earnings, a top-up, a bonus) pays the debt first. A driver must have at least **₦1,000** in their wallet the first time they go online each day (Nigeria time). It is not checked again that day, and never while they are online. So that it never comes as a surprise, a driver whose wallet is below ₦1,000 after a trip is told to top up (a notification, and a notice in the trip result). A driver with a negative wallet must top up until the balance is at least ₦1,000 before going online again.
- **Driver payouts:** a driver asks to withdraw from their wallet. Finance approves or rejects. The approver sees warnings: first payout to this account, account name differs from the driver's name, and how much was asked for in the last 24 hours. Money only moves after approval, and cannot be taken back once the transfer starts. A rejected request returns the money to the wallet.
- **Stakeholder payouts:** what each party is owed from the service charge is worked out automatically. Paying a party is requested by one person and approved by another, and cannot exceed what is owed.
- **Refunds and corrections:** raised as a request by one person and approved by a different person. Refund requests are also listed under **Wallet** in the Finance menu.
- **The ledger:** every movement of money is written as a pair of equal and opposite entries, so the books always balance. It can only be added to, never edited or deleted.
- **Reconciliation:** the platform's records are compared with the payment provider every day, and any difference is listed for a person to decide.

### 6. Vehicles and how a driver drives

A driver chooses one arrangement when they apply:

| Arrangement | Money rule |
|---|---|
| **My car, fully paid** | Nothing is taken beyond the service charge. |
| **My car, payment in progress** | The driver chooses the share of their net earnings (0% to 50%) to set aside into a separate savings balance toward the car. They choose it when they register, can change it at any time within 0% to 50%, and must tick an agreement after every change. The admin does not set it. The plan ends by itself when the car is paid off. Savings are not platform revenue. |
| **A business vehicle** | A share of the earnings from each trip goes to the business until the agreed financial target is reached. A business sees only information about its own vehicles and drivers. |
| **Someone else's car** | The vehicle owner's details and the agreed revenue-sharing percentage are recorded; the share is deducted from the driver's earnings after each trip. |

A vehicle plan cannot be changed to another arrangement while it is running. A driver is never ranked lower for cancelling unless you switch that rule on.

### 7. Who may drive: verification

A driver cannot take rides until staff approve them. Staff check the national ID (checked automatically), driver's licence and its expiry, the LASDRI card, the vehicle photo, insurance and inspection certificates and their expiry dates, next of kin, and a photo of the driver's face. Staff then:

- **Approve:** the driver is told and can go online.
- **Request changes:** staff tick exactly which parts need fixing; the driver fixes only those and resubmits.
- **Reject:** the driver is told why and may apply again as a new application.

Only an administrator approves an application that involves a vehicle payment plan. Staff can suspend a driver, a rider or a single vehicle at once; a suspended driver leaves the map immediately.

### 8. Finding a driver and running a trip

- Trip requests go first to nearby available drivers. If none accepts, the search radius widens gradually, up to a maximum of **3 km**, for up to **90 seconds**. Each driver has **15 seconds** to answer a request. The 3 km maximum is a setting, edited in Setup → Driver Search.
- A rider can book ahead, once or weekly. The earliest booking is about 30 minutes ahead, and the search starts shortly before pickup.
- If no driver is found, the rider is told and is not charged.
- Bookings may be limited to an operating area (all of Nigeria to start). Only where a trip starts and where drivers are matters, not where it ends.
- A cancellation policy, which can penalise drivers who cancel too often, exists but is **off** until you switch it on.

### 9. Safety and trust

- **SOS:** a rider or driver presses SOS. The alert keeps their location and trip, raises the red counter in the portal, and stays open until someone acknowledges it and later resolves it with a written outcome.
- **Trip Reviews** lists only what needs a person: someone who may not be okay, a car that stopped, a quiet phone, a held fare. The system settles the rest.
- **Ratings** go both ways, with quick comments.
- **Privacy:** phone numbers are not shown in the apps; chat works only during a trip, between that rider and that driver.
- **Trip recordings:** audio is recorded on trips and may be listened to only by an administrator, only to look into a reported incident, and every play is logged. Recordings are kept for 30 days and then deleted, unless tied to a reported incident.

### 10. Bonuses, promos and referrals

- **Referral:** when a person who joined with someone's code finishes their first trip, the person who referred them is paid ₦500. Only the referrer is paid; the new member receives no reward.
- **Maintenance bonus:** a driver reaching a distance target is rewarded. It is switched off until an amount is set.
- **Bonuses are paid from a funded bonus account** that an administrator tops up, and each award is approved before it is paid.
- **Promo codes:** a percentage or fixed discount with limits. The platform pays for every discount.

---

## Part 2: What each admin screen deals with

### Overview

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Dashboard** | Today at a glance: people and vehicle counts, trips today, revenue, open safety alerts and payouts waiting. | Read only. Partners see it too. |
| **Business overview** (partners) | A short summary of counts, fares, commission, tax, payouts and trips by type. | View only. |

### Fleet

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Fleet** | Vehicles supplied by businesses and who drives them. | A business sees only its own vehicles. |
| **Businesses** | The companies that supply vehicles; add a company, give its staff a login, set a default plan. | A business login can see nothing outside its own fleet. |

### Operations

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Live operations** | Drivers and rides on a map, updating every few seconds, plus people waiting for a car and rides where no driver was found. | Read only. |
| **Live trip GPS** | Every trip in progress and where its driver is. | Read only. |
| **Trip Reviews** | The few trips that need a person. | The system settles everything else automatically. |
| **Safety Center** | SOS alerts, open ones first. Acknowledge, assign, add notes, resolve. | An alert stays open until resolved with a written outcome. The counter never resets at midnight. |
| **Users → Drivers** | All driver accounts and the onboarding queue: waiting for review, still filling in, approved. | Approve, request changes or reject (section 7). Suspend at once. |
| **Users → Driver Performance** | Each driver's earnings compared with similar drivers, plus trips, rating, cancellations and safety. | Read only. |
| **Users → Customers** | All rider accounts. Open one for Profile, Trips, Wallet, Ratings and Referrals. | Suspend or activate. A partner cannot open a person's private details. |
| **Vehicles** | Every vehicle a driver registered. Open one to see it and suspend it. | A vehicle can be suspended or reinstated with a reason. |
| **Trips** | **Overview** (counts, last 7 days) and **Logs** (every trip with rider and driver phones; filter by status, payment and date). Open a trip for the fare, route, GPS distances and rider-driver chat. | Used to settle disputes. Finance does not see Trips. |
| **Support** | Problems reported from the apps. Take a ticket, add notes, resolve or reopen. | Support can raise an Adjustment request; an administrator or finance approves it. |
| **Trip Recordings** | Audio from trips. | Administrators only; every play is logged (section 9). |

### Finance

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Wallet** | Money movements in riders' and drivers' wallets: total credit, funding, driver bonus, total debit and unused funds, and a transaction history (filter by user type, credit or debit, and date). A tab lists refund requests. A further tab shows where the platform's own money sits. | Read only, except refund requests, which follow the two-person rule. Everything shown comes from the ledger. |
| **Revenue** | Completed trips: total amount, paid after promos, collected, not collected, and promo; a monthly chart of collected against not collected for a chosen year; a day-by-day table. Click a day to see its trips, or the failed amount to see the trips not collected. | "Collected" means the rider's payment was received; "not collected" means the trip finished but payment was not received. |
| **Reconciliation** | One row per day: what trips charged, number of trips, the service charge and tax, and how the service charge is shared between the parties in Revenue Setup. A second tab lists differences found against the payment provider. | Each difference needs a person's decision. |
| **Payout** | **Stakeholder Payouts** and **Driver Payouts**, each with four totals (total, awaiting approval, approved but unpaid, paid) and filters for approval, payment and date. | Two-person rule. The approver sees the warnings in section 5. |
| **Promo** | Discount codes riders enter when booking. | The platform pays for every discount; drivers are paid in full. |

*Hidden from the menu but still working, reached from links inside other pages: driver debts, vehicle plans, vehicle savings, adjustments and the ledger.*

### Setup

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Trip Fees** | The fare lines per ride type. | Two-person rule; starts from a chosen date. |
| **Pricing Zones** | Areas drawn on the map where fares are multiplied at set days and times. A zone counts only after a second admin approves it; any change makes it a draft again. | Highest zone wins; never above the ceiling. |
| **Asset Type** | The ride types riders can book, and the switch that pauses categories. | A ride type with no fees cannot be booked. While categories are paused nobody is asked for a type: one general ride ("Ride") is booked and driven, and its fees (Trip Fees) apply to every trip. To pause, every category must be switched off first and Ride must have approved fees; resuming means choosing which categories come back. |
| **Revenue Setup** | The service charge percentage and who shares it. | Two-person rule; shares add up to 100%. |
| **Driver Search** | The largest radius a driver is looked for (3 km to start). | Two-person rule; starts from a chosen date. |
| **Cancellation Policy** | Penalties for drivers who cancel too often. | Off until switched on. |
| **Operating Area** | Where bookings can start. | All of Nigeria to start. |
| **Driver reminders** | Reminders sent to drivers. | |
| **Rider home content** | The cards on the rider app's home screen, including Invite and Earn. | |
| **Bonus Rules / Bonus Awards** | The maintenance and referral bonuses, and each award waiting for approval. | Paid from a funded account; approved before paying. |
| **Vehicle Savings Share** | The 0% to 50% limits on the share of earnings set aside toward a car. Each driver chooses their own share within it. | Two-person rule. |

### Administration

| Screen | What it deals with | Rules that apply |
|---|---|---|
| **Referrals** | Who brought in whom, and whether the new person has finished a first trip. | Only the referrer is rewarded (₦500), after the new member's first trip. |
| **Team → Members** | Add team members, change roles, switch people off, reset a password. | Administrators only. An invited person gets a one-time password by email. |
| **Team → Roles** | What each role may see and do. | |
| **Activity Logs** | Everything team members changed, and refused attempts, sign-ins and password changes. | Cannot be edited or deleted. Administrators only. |

---

## Part 3: Decisions that are still yours

1. **Stakeholders.** Who shares the service charge and in what percentages. Until you decide, the platform keeps all of it and the stakeholder columns show ₦0.
2. **Support access.** Whether support may keep reviewing driver applications and identity checks (documents), or whether that becomes administrators only.
3. **Switches.** Whether administrators should be able to turn individual support permissions on or off from the portal, for emergencies, and what the starting settings should be.
4. **Service charge.** Decided: 10% of the fare before tax, after the booking fee has come off.
5. **Bonus and referral amounts.** What each pays and when; whether drivers get a distance bonus.
6. **Cancellation policy.** Whether to switch it on and with what penalties.
7. **Launch.** Which ride types to open with, the launch city, and the operating area.
8. **Email.** Termii delivery for some addresses is still stuck. A dedicated email provider may be needed for team emails.
