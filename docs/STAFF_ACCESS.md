# Staff access: who can do what in the admin portal

Written for the people who run the platform. For a tour of every tab, see ADMIN_TABS.md. The server enforces every rule below. The admin portal only hides what a role cannot use.

## The five staff roles

| Role | Who it is for | Short version |
|---|---|---|
| `admin` | The operations manager and other platform managers | Everything, including the team, prices, settings and money approvals |
| `support` | Customer-support staff | Tickets, trips, safety reports and day-to-day operations. No team, prices, settings or money approvals |
| `finance` | Finance staff | Wallets, payouts, adjustments, reconciliation. Approves money requests |
| `business` | A fleet company | Only that company's own vehicles. Not changed by this work |
| `partner` | An owner or business partner | Look only. Totals and summaries, no personal details, nothing can be changed |

## Setting up the accounts (nobody types a password for someone else)

An admin does this in the portal: **Team → Members → Invite team member**. Use each person's own work email address.

1. Choose the role: `Admin` for the operations manager, `Support` for each support person, `Business partner` for each partner. One account per person; never share one.
2. The person gets an **email** with the sign-in link and their **8-character one-time password**, saying they were added and in which role. (If email is not set up or fails, the portal says so, and you pass the password on yourself.)
3. The portal also shows the one-time password once, hidden behind an eye icon, in case you need to pass it on another way. It cannot be looked up again.
4. At first sign-in the person can do only two things: see who they are and choose their own password. Everything else is refused until they have.
5. If someone is locked out, an admin uses **Reset password** on their row. That gives a new one-time password and signs them out everywhere.

Changing a person's role, or switching them off, signs them out of every device at once.

**The password rules** (shown live, with a tick for each rule met, when choosing a password): at least 8 characters, letters and numbers, and different from the current one. Spaces and symbols are allowed. Well-known passwords such as `password1` are refused. The one-time password is 8 random letters and numbers, with no characters that look alike (no 0/O, 1/l/I). Eight is short, so the protections around it matter: five wrong tries lock the account for a while, and a one-time password stops working the moment the person chooses their own.

**Security emails to the person.** Two kinds, sent to the team member's own address, never containing a password:
- *"Your password was changed"*: after they choose a new password (including the forced one at first sign-in), with the time and the address it came from, and "if this was not you, tell your administrator".
- *"Your access was changed"* / *"Your password was reset"*: when an administrator changes their role, switches them off or on, or resets their password, naming the administrator.

If email is not set up or fails, the change still goes through; the email is only a warning. A reset still shows the new one-time password to the administrator only; it is not emailed.

**The eye icon** (show or hide what is typed) is on the admin portal's sign-in, change-password and one-time-password screens only. The website and the mobile apps are unchanged.

**The invite email** carries the password, so anyone who can read that mailbox before the person signs in could use it. That is why it is short-lived in practice: it stops working the moment the person chooses their own password, which the portal forces at first sign-in. Send invites only to the person's own work mailbox. It is sent through the same email service as the welcome emails (Termii). It uses the shared template (`TERMII_EMAIL_TEMPLATE_ID`), or a staff-only one if you set `TERMII_EMAIL_TEMPLATE_ID_STAFF`. The link in it is the admin address from `ADMIN_ORIGIN`.

## The activity log: what it records

The Activity Logs page is the record of **what staff did, and what they were refused**. It is for answering "who changed this, and when?".

It records:
- every change a team member makes (approve, reject, suspend, edit a setting, create an account, change a role, reset a password), with who, when, from which address, and the reason they gave;
- every sign-in and password change;
- every refused attempt, such as a team member trying something their role does not allow (several in a row raise a security alert);
- a short list of **private looks**: opening a person's identity details, a driver's documents, a trip's GPS trail, or downloading a full list. These are written because they expose personal data, even though nothing is changed.

It does **not** record ordinary page views: opening the dashboard, a list of trips or a revenue chart. A partner's reading is not written down either; a partner's only entries are their sign-ins and anything they were refused. (An earlier version of this change did write every partner read, which would have filled the log with page views. That was removed.)

## Forgot password, and checking a password

- **Forgot password (everyone on the team, admins included):** on the sign-in page, "Forgot your password?" asks for the work email. If it belongs to an active team member, a one-time link is emailed. The link works once, expires in 30 minutes, and a newer request cancels an older link. The page gives the same answer for any address, so it cannot be used to find out who is on the team. Choosing the new password signs the person out everywhere, lifts any lock from wrong attempts, and sends the usual "your password was changed" email. It needs email to be set up (see the Termii settings); if email is down, another administrator can use Team, then Reset password.
- **Nobody can read a password, you included.** Only a one-way scrambled form (scrypt) is stored, so the database cannot show what a password is. To check whether someone's password works, sign in as them. To fix a password you do not know, reset it: the person uses the forgot-password link, or an administrator resets it from Team and the person gets a new one-time password.
- **Locked-out last administrator:** if no administrator can sign in and email does not work, run `create-staff` on the server (backend/scripts/create-staff.ts) to add a new administrator.

## Operations manager

Use the existing `admin` role. It matches the need: the day-to-day running of the platform, including onboarding, safety, trips, people, vehicles, pricing proposals, team accounts, and money approvals. Two things to know:

- **Two people are needed for money.** Fee changes, adjustments and payouts need a second approval from a different account. Keep at least two admin accounts (or one admin and one finance) so work is never stuck.
- **The last active admin cannot be switched off or demoted.** The server refuses it.

## Support

What support has (existing, kept):

- Support tickets: see the queue, take a ticket, add internal notes, resolve it (the resolution text is what the person sees in their app) and reopen it.
- Safety (SOS): see alerts, acknowledge, assign, add notes, resolve. Review flagged trips (Trip Reviews, Trip Checks).
- View trips, customers, drivers, vehicles, live operations and the dashboard.
- Review driver applications (approve, ask for changes, reject).
- Suspend and reinstate rider, driver and vehicle accounts.
- Request a refund or adjustment. Support can raise it; only finance or an admin can approve it.
- View settings, ride types, fees and surge areas. Support cannot change any of them.

What support does not have: the team page, role changes, fee or setting changes, any payout or adjustment approval, ledger and wallets, activity logs, trip recordings.

**Changed in this release:** support can no longer download the full CSV lists of drivers, customers and trips. Those hold names, phone numbers and emails for everyone at once, and no support task needs them. Admins can still download them, and every download is written to the activity log (trip downloads were not logged before; they are now). Support still sees the same people one at a time, on screen.

## Business partner (new, view only)

A partner sees **everything an administrator can see, and can change nothing.** Their menu is the admin menu without Trip Recordings, and a banner says "View only". They can open the lists and summaries: dashboard, trips, drivers, customers, vehicles, support queue, safety, revenue, wallets and ledger, payouts, stakeholder payouts, settings and fees, the team list and the activity log.

Kept hidden from partners, because they show a person's private details (the server refuses them even if someone types the address):

- a person's own detail page, a driver application with its documents, a rider's identity check, and every uploaded document or photo;
- trip recordings, and the GPS trail of a trip;
- every download (the CSV lists of drivers, customers, trips and activity);
- a driver's bank account number is shown only as the last four digits.

How "view only" is enforced (`backend/src/auth/auth.guard.ts`), in one rule:

- A partner gets through only to a **GET** on a route an administrator may use, minus the private routes above, or to their own sign-in routes (who am I, choose a password, sign out).
- Anything that creates, edits, deletes, approves, pays out, suspends or exports is refused with 403, including any write route added later by mistake. A route that names no role (open to any signed-in person) is closed to them too.
- A new read route that an administrator can open is open to partners automatically. If it shows private details, mark it `@AuditReads()` (it is then closed to partners) or `@NoPartner()`.
- The screens keep their buttons, but a partner who presses one is told they have view-only access. The server is what actually refuses.
- Tests (`backend/src/partner-access.int.spec.ts`) sign in as a partner and try every write route and every route open to anyone signed in, and check the private routes are refused. A partner's refused attempts (not their reads) are written to the activity log, and a partner receives no alert feed.

## Decisions that are yours to make

I did not decide these. The first line of each is how it works today.

1. **Stakeholder payouts.** Each partner sees the full Stakeholder payouts page, including what the other parties are owed. Revenue is not split yet (Revenue Setup has one party, Platform, at 100%). If partners should not see each other's shares, say so before you split revenue.
2. **Exports and documents.** Partners get no downloads and no identity documents or recordings. Say so if any should be opened to them.
3. **Does a partner see the whole platform, or only part of it?** The whole platform. The `business` role is limited to one company; `partner` is not.
4. **The activity log.** Partners can read it, and it holds staff names, addresses and what each person did.
5. **Support and identity documents.** Today support can open driver applications, including the documents a driver uploaded, and a rider's identity check. That is needed to review applications, but it is sensitive. Options: keep as is; limit applications to admins; or limit support to the status of a check without the document.
6. **Support approving driver applications.** Today support can approve and reject them. Many companies keep that to admins or an onboarding team.
7. **Support suspending accounts.** Today support can suspend and reinstate riders, drivers and vehicles, with a written reason that is recorded. Keep, or limit to admins?
8. **Support raising adjustments.** Today support can request a refund or adjustment, and finance or an admin approves it. Keep, or limit to finance?
9. **Replying to people.** The system has no message thread on a ticket. Support's reply today is the resolution text, which the person sees in their app when the ticket is resolved. A back-and-forth conversation would be a new feature.
10. **Money totals on the support dashboard.** Support's dashboard shows today's fares and pending payout totals. Hide them from support, or keep?

## Where things are in the code

- Roles and who may use each route: `@Roles(...)` on each controller or route; checked in `backend/src/auth/auth.guard.ts`.
- The database rule on role names: migration `069_partner_role.sql`.
- Team accounts (invite, role change, switch off, reset): `backend/src/team/`.
- Menu by role: `admin/src/Layout.tsx`. Partner page: `admin/src/pages/PartnerOverview.tsx`. Role table shown to admins: `admin/src/pages/Team.tsx`.
