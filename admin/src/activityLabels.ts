/** Turns the route a staff member used into the words a person would say ("POST /admin/team/:id/role" -> "Changed a team member's role"). */
const LABELS: [string, RegExp, string][] = [
  // sign-in and passwords
  ['POST', /^\/auth\/staff\/login$/, 'Signed in'],
  ['POST', /^\/auth\/staff\/forgot-password$/, 'Asked for a password reset link'],
  ['POST', /^\/auth\/staff\/reset-password$/, 'Reset their password'],
  ['POST', /^\/auth\/staff\/change-password$/, 'Changed their password'],
  ['POST', /^\/auth\/sessions\/:id\/revoke$/, 'Signed a device out'],
  // team
  ['POST', /^\/admin\/team$/, 'Added a team member'],
  ['POST', /^\/admin\/team\/:id\/role$/, "Changed a team member's role"],
  ['POST', /^\/admin\/team\/:id\/active$/, 'Switched a team member on or off'],
  ['POST', /^\/admin\/team\/:id\/reset-password$/, "Reset a team member's password"],
  // people and drivers
  ['POST', /^\/admin\/users\/:id\/suspend$/, 'Suspended an account'],
  ['POST', /^\/admin\/users\/:id\/reinstate$/, 'Reinstated an account'],
  ['POST', /^\/admin\/driver-applications\/:id\/approve$/, 'Approved a driver'],
  ['POST', /^\/admin\/driver-applications\/:id\/reject$/, 'Rejected a driver application'],
  ['POST', /^\/admin\/driver-applications\/:id\/request-changes$/, 'Asked a driver for changes'],
  ['POST', /^\/admin\/driver-applications\/:id\/check-licence$/, "Checked a driver's licence"],
  ['POST', /^\/admin\/driver-applications\/:id\/qoreid\/run$/, "Ran an identity check on a driver's licence"],
  ['POST', /^\/admin\/driver-applications\/:id\/qoreid\/run-nin$/, "Ran an identity check on a driver's NIN"],
  ['POST', /^\/admin\/driver-applications\/:id\/accept-nin$/, "Accepted a driver's NIN"],
  ['POST', /^\/admin\/driver-applications\/:id\/verification\/:doc\/confirm$/, 'Confirmed a NIN or licence verification'],
  ['GET', /^\/admin\/driver-applications\/:id$/, "Opened a driver's application"],
  ['GET', /^\/admin\/driver-applications\/:id\/qoreid$/, "Looked at a driver's identity check result"],
  ['GET', /^\/admin\/riders\/:id\/kyc$/, "Looked at a rider's identity details"],
  ['GET', /^\/admin\/console\/people\/:id$/, "Opened a person's profile"],
  ['GET', /^\/admin\/console\/people\/:id\/ratings$/, "Looked at a person's ratings"],
  ['GET', /^\/admin\/console\/people\/:id\/referrals$/, "Looked at a person's referrals"],
  ['GET', /^\/files\/:id$/, 'Opened an uploaded document or photo'],
  ['GET', /^\/admin\/console\/(drivers|customers|trips)\.csv$/, 'Downloaded a list as a spreadsheet'],
  ['GET', /^\/admin\/console\/activity\.csv$/, 'Downloaded the activity log'],
  // live location and trips
  ['GET', /^\/admin\/console\/live-trips$/, 'Looked at live trip locations'],
  ['GET', /^\/admin\/console\/live-trips\/:id$/, 'Followed a live trip on the map'],
  ['GET', /^\/admin\/console\/trips\/:id\/trail$/, "Looked at a trip's GPS trail"],
  ['POST', /^\/admin\/console\/trips\/:id\/keep-trail$/, "Kept a trip's GPS trail"],
  ['POST', /^\/admin\/trip-checks\/:rideId\/review$/, 'Reviewed a trip check'],
  ['POST', /^\/admin\/trip-reviews\/:id\/resolve$/, 'Resolved a trip review'],
  ['GET', /^\/admin\/recordings\/:id\/audio$/, 'Listened to a trip recording'],
  ['POST', /^\/admin\/recordings\/:id\/incident$/, 'Marked a trip recording as an incident'],
  // safety
  ['POST', /^\/admin\/sos\/:id\/acknowledge$/, 'Acknowledged an SOS'],
  ['POST', /^\/admin\/sos\/:id\/resolve$/, 'Resolved an SOS'],
  ['POST', /^\/admin\/sos\/:id\/notes$/, 'Added an SOS note'],
  ['POST', /^\/admin\/sos\/:id\/assign$/, 'Assigned an SOS'],
  ['POST', /^\/admin\/security\/events\/:id\/review$/, 'Reviewed a security alert'],
  // support
  ['POST', /^\/admin\/support\/:id\/take$/, 'Took a support ticket'],
  ['POST', /^\/admin\/support\/:id\/notes$/, 'Added a note to a support ticket'],
  ['POST', /^\/admin\/support\/:id\/status$/, "Changed a support ticket's status"],
  // vehicles
  ['POST', /^\/admin\/console\/vehicles$/, 'Added a vehicle'],
  ['POST', /^\/admin\/console\/vehicles\/:id\/suspend$/, 'Suspended a vehicle'],
  ['POST', /^\/admin\/console\/vehicles\/:id\/reinstate$/, 'Reinstated a vehicle'],
  ['POST', /^\/admin\/vehicle-plans\/:id\/payments$/, 'Recorded a vehicle plan payment'],
  ['POST', /^\/admin\/vehicle-plans\/:id\/status$/, "Changed a vehicle plan's status"],
  ['POST', /^\/admin\/vehicle-savings\/:id\/terms$/, "Changed a driver's vehicle savings terms"],
  ['POST', /^\/admin\/vehicle-savings\/:id\/suspend$/, "Paused a driver's vehicle savings"],
  ['POST', /^\/admin\/vehicle-savings\/:id\/resume$/, "Resumed a driver's vehicle savings"],
  ['POST', /^\/admin\/vehicle-savings\/:id\/complete$/, "Completed a driver's vehicle savings"],
  ['POST', /^\/admin\/vehicle-savings\/:id\/cancel$/, "Cancelled a driver's vehicle savings"],
  // money
  ['POST', /^\/admin\/adjustments$/, 'Requested an adjustment'],
  ['POST', /^\/admin\/adjustments\/:id\/approve$/, 'Approved an adjustment'],
  ['POST', /^\/admin\/adjustments\/:id\/reject$/, 'Rejected an adjustment'],
  ['POST', /^\/admin\/payouts$/, 'Requested a payout'],
  ['POST', /^\/admin\/payouts\/:id\/approve$/, 'Approved a payout'],
  ['POST', /^\/admin\/payouts\/:id\/reject$/, 'Rejected a payout'],
  ['POST', /^\/admin\/stakeholders\/payouts$/, 'Requested a partner payout'],
  ['POST', /^\/admin\/stakeholders\/payouts\/:id\/approve$/, 'Approved a partner payout'],
  ['POST', /^\/admin\/stakeholders\/payouts\/:id\/reject$/, 'Rejected a partner payout'],
  ['POST', /^\/admin\/wallet\/topups$/, 'Topped up a wallet'],
  ['POST', /^\/admin\/payment-exceptions\/resolve$/, 'Resolved a payment exception'],
  ['POST', /^\/admin\/reconciliation\/run$/, 'Ran reconciliation'],
  // pricing and settings
  ['POST', /^\/admin\/console\/pricing$/, 'Proposed new trip fees'],
  ['POST', /^\/admin\/console\/pricing\/:id\/approve$/, 'Approved trip fees'],
  ['DELETE', /^\/admin\/console\/pricing\/:id$/, 'Withdrew proposed trip fees'],
  ['POST', /^\/admin\/settings\/:key$/, 'Proposed a rule change'],
  ['POST', /^\/admin\/settings\/versions\/:id\/approve$/, 'Approved a rule change'],
  ['DELETE', /^\/admin\/settings\/versions\/:id$/, 'Withdrew a proposed rule change'],
  ['PUT', /^\/admin\/app-config$/, 'Changed app settings'],
  ['POST', /^\/admin\/asset-types$/, 'Added a ride category'],
  ['PATCH', /^\/admin\/asset-types\/:code$/, 'Changed a ride category'],
  ['POST', /^\/admin\/asset-types\/pause$/, 'Paused or resumed ride categories'],
  ['POST', /^\/admin\/pricing-zones$/, 'Added a pricing zone'],
  ['PUT', /^\/admin\/pricing-zones\/:id$/, 'Changed a pricing zone'],
  ['POST', /^\/admin\/pricing-zones\/:id\/propose$/, 'Asked for a pricing zone to be approved'],
  ['POST', /^\/admin\/pricing-zones\/:id\/approve$/, 'Approved a pricing zone'],
  ['POST', /^\/admin\/pricing-zones\/:id\/off$/, 'Switched off a pricing zone'],
  ['DELETE', /^\/admin\/pricing-zones\/:id$/, 'Deleted a pricing zone'],
  ['POST', /^\/admin\/promos$/, 'Created a promo'],
  ['PATCH', /^\/admin\/promos\/:id$/, 'Changed a promo'],
  ['POST', /^\/admin\/home-cards$/, 'Added a home card'],
  ['PUT', /^\/admin\/home-cards\/:id$/, 'Changed a home card'],
  ['DELETE', /^\/admin\/home-cards\/:id$/, 'Removed a home card'],
  ['PUT', /^\/admin\/.*reminders$/, 'Changed driver reminders'],
];

const VERB: Record<string, string> = { POST: 'Made a change', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Removed', GET: 'Looked at' };

export function describeAction(method: string, path: string): string {
  const p = path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').replace(/\?.*$/, '').replace(/\/$/, '');
  const m = method.toUpperCase();
  const hit = LABELS.find(([mm, re]) => mm === m && re.test(p));
  if (hit) return hit[2];
  // a route nobody has named yet: say it in plain words from the path rather than show the route itself
  const words = p.split('/').filter((s) => s && !s.startsWith(':') && s !== 'admin' && s !== 'console').join(' ').replace(/[-_.]/g, ' ');
  return `${VERB[m] ?? 'Made a change'}${words ? `: ${words}` : ''}`;
}
