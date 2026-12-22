# The admin portal: what each tab is for

Written for the people who run the platform, so you know where to go. The descriptions come from what each page says about itself. "Who sees it" is the menu as each role gets it.

Roles: **Admin** (everything), **Support**, **Finance**, **Business** (a fleet company, its own vehicles only), **Partner** (view only: sees every tab an admin sees, except Trip Recordings, and can change nothing).

## Overview

| Tab | What it is for | Who sees it |
|---|---|---|
| **Dashboard** | Today at a glance: people and vehicle counts, trips today, revenue, open safety alerts and payouts waiting. Start the day here. | Admin, Support, Partner |
| **Business overview** | A short summary of the business: counts, fares, commission, tax, payouts and trips by type. | Partner only |

## Fleet

| Tab | What it is for | Who sees it |
|---|---|---|
| **Fleet** | Vehicles supplied by businesses, and who drives them. A business sees only its own. | Admin, Support, Partner, Business |
| **Businesses** | The companies that supply vehicles to drivers. Add a company, give its staff a login, and set its default plan. | Admin, Support, Partner |

## Operations (the day-to-day running)

| Tab | What it is for | Who sees it |
|---|---|---|
| **Live operations** | Drivers and rides right now, on a map. Updates every few seconds. | Admin, Support, Partner |
| **Live trip GPS** | Every trip in progress and where its driver is. Updates every 5 seconds. | Admin, Support, Partner |
| **Trip Reviews** | Only what needs a person: someone who may not be okay, a car that stopped with nobody answering, a quiet phone, a held fare. The system settles the rest itself. | Admin, Support, Partner |
| **Safety Center** | SOS alerts, open ones first. Open an alert to acknowledge, assign, add notes and resolve it. | Admin, Support, Partner |
| **Users → Drivers** | All driver accounts and the onboarding queue: applications waiting for review, drivers still filling in, and approved drivers. | Admin, Support, Partner |
| **Users → Driver Performance** | Each driver's earnings compared with drivers in the same area working similar hours, plus trips, rating, cancellations and safety. | Admin, Support, Partner |
| **Users → Customers** | All rider accounts. | Admin, Support, Partner |
| **Vehicles** | Every vehicle a driver registered. Open one to see its details and suspend it. | Admin, Support, Partner |
| **Trips** | Two tabs. **Overview**: counts and the last 7 days. **Logs**: every trip with rider and driver phones, searchable and filterable by status, payment and date; open a trip for its fare, route and timeline. | Admin, Support, Partner |
| **Support** | Problems reported from the rider and driver apps. Take a ticket, add notes, resolve or reopen it. | Admin, Support, Partner |
| **Trip Recordings** | Audio recorded on trips, to be used only to look into a reported incident. Every play is logged. | Admin only |

## Finance

| Tab | What it is for | Who sees it |
|---|---|---|
| **Wallet** | Money movements in riders' and drivers' wallets: totals (credit, funding, driver bonus, debit, unused funds) and a transaction history you can filter by user type, credit or debit, and date. A second tab, **Platform accounts**, shows where the platform's own money sits. | Finance, Admin, Partner |
| **Revenue** | Totals for completed trips (fares, paid after promos, collected, not collected, promo), a **Monthly Trips** chart of collected against not collected for a chosen year, and a day-by-day breakdown. Click a day to open that day's trips; click the failed amount to see only the trips whose payment was not collected. | Finance, Admin, Partner |
| **Reconciliation** | One row per day: what trips charged, how many trips, the service charge and tax, and how the service charge is shared between the parties in Revenue Setup (the platform keeps all of it until you set a split). A second tab, **Payment problems**, lists mismatches found against Paystack, each needing a decision. | Finance, Admin, Partner |
| **Payout** | Two tabs. **Stakeholder Payouts**: what each party is owed from the commission and the payouts asked for. **Driver Payouts**: withdrawal requests from drivers. Both show four totals and can be filtered by approval, payment and date. A different person approves every payout; you cannot approve your own request. | Finance, Admin, Partner |

*Hidden from the menu but still working: stakeholder and driver payouts as separate pages (they redirect to Payout), driver debts, vehicle plans, vehicle savings, adjustments and the ledger. They are reached from links inside other pages, for example the "Needs attention" box on Wallet → Platform accounts.*

| **Promo** | Discount codes riders type when booking. The platform pays for every discount; drivers are paid in full. | Finance, Admin, Partner |

## Administration

| Tab | What it is for | Who sees it |
|---|---|---|
| **Setup → Asset Type** | The kinds of ride riders can book. Add a type and switch types on or off. **Pause categories** turns categories off for everyone: riders just book a ride, drivers just sign up, and one set of fees (Ride) is used. | Support, Finance, Admin, Partner |
| **Setup → Trip Fees** | The items that make up a trip fare. A change is proposed and a second admin approves it. | Support, Admin, Partner |
| **Setup → Pricing Zones** | Areas drawn on the map where a trip costs more, and when. Riders see one price with it already in. Two admins: one asks, another approves. | Support, Finance, Admin, Partner |
| **Setup → Revenue Setup** | How much the platform keeps from each trip, and who the commission is shared with. A change is proposed and approved by a second person. | Support, Finance, Admin, Partner |
| **Setup → Rider home content** | The cards in the "For you" strip on the rider home screen. | Support, Finance, Admin, Partner |
| **Setup → Bonus Rules** | What drivers and riders can earn. Every award waits in Bonus Awards for approval. | Finance, Admin, Partner |
| **Setup → Bonus Awards** | Maintenance and referral bonuses. Approving pays the person from the bonus account. | Finance, Admin, Partner |
| **Setup → Cancellation Policy** | Drivers who cancel often are offered fewer rides. | Support, Finance, Admin, Partner |
| **Setup → Operating Area** | Where drivers work and riders can book. | Support, Finance, Admin, Partner |
| **Setup → Vehicle Savings Share** | The share of a trip's earnings a driver sets aside toward a car they are still paying for. | Support, Finance, Admin, Partner |
| **Setup → Driver reminders** | Reminders to drivers who signed up but have not sent their application. | Support, Finance, Admin, Partner |
| **Team → Members** | Everyone who can sign in to this portal. Invite someone, change a role, switch an account off, reset a password. | Admin, Partner (view) |
| **Team → Roles** | What each role can open. Fixed by the server; this is a reference. | Admin, Partner (view) |
| **Referrals** | People who joined with someone's referral code. Both are rewarded after the new person's first finished trip. | Finance, Admin, Partner |
| **Activity Logs** | The record of what staff did and were refused: changes, sign-ins, refused attempts and private looks. Cannot be edited or deleted. | Admin, Partner (view) |

## "I need to…" quick finder

| I need to… | Go to |
|---|---|
| See what is happening right now | Dashboard, then Live operations |
| Handle an emergency alert | Safety Center, then open the alert |
| Review a new driver application | Users → Drivers |
| Suspend or reinstate a driver or rider | Users → Drivers or Customers, open the person |
| Suspend a vehicle | Vehicles, open the vehicle |
| Answer a customer's problem | Support |
| Approve a driver's withdrawal | Finances → Payout → Driver Payouts |
| Approve or raise a refund | Finances → Adjustments |
| Change fares | Setup → Trip Fees (a second admin approves) |
| Add, switch on or switch off a ride type | Setup → Asset Type |
| Run one general ride with no categories (and bring categories back later) | Setup → Asset Type → Pause categories / Resume categories |
| Split the commission between parties | Setup → Revenue Setup |
| Invite someone, change a role, switch someone off, reset a password | Team → Members |
| Find out who did something | Activity Logs |
