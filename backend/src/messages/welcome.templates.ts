/**
 * THE WELCOME MESSAGES. Paste your final wording into the two templates below (or set the environment variables of the same name on the
 * server, which win over what is written here, so the text can change without a new release).
 *
 *   DRIVER_WELCOME_MESSAGE_TEMPLATE   sent once, when a driver finishes signing up
 *   RIDER_WELCOME_MESSAGE_TEMPLATE    sent once, when a rider finishes signing up
 * Each is shown in the app's Inbox, sent as a push notification, emailed (when the person has given an email address and mail is set up) and
 * texted (when text messages are set up).
 *
 * Words in curly brackets are filled in for each person:
 *   {firstName}  the first word of the name they gave          {fullName}  everything they gave
 *
 * The title is the bold first line in the Inbox and on the notification. Set DRIVER_WELCOME_MESSAGE_TITLE / RIDER_WELCOME_MESSAGE_TITLE to change it.
 * The two defaults below are PLACEHOLDERS; they say so on purpose, so they cannot be mistaken for the real text.
 */
export const DRIVER_WELCOME_MESSAGE_TEMPLATE =
  'Welcome to 9jaRide Pro! Together, we are making transportation in Lagos safer, more efficient, and accessible to everyone. Let’s keep Lagos moving! Promises made. Promises kept.';

export const RIDER_WELCOME_MESSAGE_TEMPLATE =
  'Welcome to 9jaRide, {firstName}! Your account is ready. Book your first ride whenever you are ready.';

/**
 * The TEXT MESSAGE (SMS) versions. A text should be short: up to 160 characters is one text, and every extra 153 is another one you pay for.
 * Leave these as they are to send the full message above by text too. Environment variables of the same names override.
 *   DRIVER_WELCOME_SMS_TEMPLATE        RIDER_WELCOME_SMS_TEMPLATE
 */
export const DRIVER_WELCOME_SMS_TEMPLATE = '';
export const RIDER_WELCOME_SMS_TEMPLATE = '';

export const DRIVER_WELCOME_MESSAGE_TITLE = 'Welcome to 9jaRide Pro';

/**
 * The longer EMAIL a driver gets once, when staff APPROVE their application: the end of onboarding, not the start. (The Inbox message, the push and the text
 * keep the short wording above and still go out at sign-up; a rider's welcome email still goes out at sign-up.) {firstName} and {fullName} are filled in.
 * Environment variables of the same names override:
 *   DRIVER_WELCOME_EMAIL_TEMPLATE      DRIVER_WELCOME_EMAIL_TITLE
 */
export const DRIVER_WELCOME_EMAIL_TITLE = 'Welcome to 9jaRide Pro! 🚗';
export const DRIVER_WELCOME_EMAIL_TEMPLATE = [
  'Welcome to 9jaRide Pro! 🚗',
  'Congratulations, {firstName}! Your onboarding is complete and your driver account has been approved. We are excited to have you join us on our mission to make transportation in Lagos, Nigeria, more efficient, safer, and accessible to everyone.',
  'What happens next?',
  'Open the 9jaRide Pro driver app and sign in with the phone number you registered with. Follow the steps shown to go online and start receiving ride requests.',
  "Please keep your documents up to date, and renew your driver's licence and insurance before they expire.",
  'At 9jaRide Pro, we believe in creating better journeys, empowering drivers, and connecting people to reliable transportation opportunities.',
  'Thank you for choosing to be part of the journey. We look forward to moving Lagos forward together!',
  ['9jaRide Pro', 'Promises made. Promises kept.'].join('\n'),
].join('\n\n');

export function driverWelcomeEmail(env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  return {
    title: env.DRIVER_WELCOME_EMAIL_TITLE?.trim() || DRIVER_WELCOME_EMAIL_TITLE,
    body: env.DRIVER_WELCOME_EMAIL_TEMPLATE?.trim() || DRIVER_WELCOME_EMAIL_TEMPLATE,
  };
}
export const RIDER_WELCOME_MESSAGE_TITLE = 'Welcome to 9jaRide';

/**
 * The email a driver gets when their application has been sent (from the app or from the website), once per application. It says the application
 * was RECEIVED and will be reviewed: it never says approved. Same placeholders as above; environment variables of the same names override.
 *   DRIVER_APPLICATION_RECEIVED_TEMPLATE      DRIVER_APPLICATION_RECEIVED_TITLE
 */
export const DRIVER_APPLICATION_RECEIVED_TEMPLATE =
  'Hi {firstName}, we have received your application to drive with 9jaRide Pro. Our agents will review it and email you as soon as there is a decision.';
export const DRIVER_APPLICATION_RECEIVED_TITLE = 'We received your application';

export function applicationReceivedTemplate(env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  return {
    title: env.DRIVER_APPLICATION_RECEIVED_TITLE?.trim() || DRIVER_APPLICATION_RECEIVED_TITLE,
    body: env.DRIVER_APPLICATION_RECEIVED_TEMPLATE?.trim() || DRIVER_APPLICATION_RECEIVED_TEMPLATE,
  };
}

/**
 * WHEN STAFF ASK AN APPLICANT TO CORRECT THEIR DOCUMENTS ("Request changes" on the admin portal): the text message that goes out at once, the same wording in
 * their Inbox. It names no one and no document (what to change is shown in the application itself); the environment variables below override the wording.
 *   CHANGES_REQUESTED_SMS      CHANGES_REQUESTED_TITLE
 */
export const CHANGES_REQUESTED_SMS =
  'Hello, your 9jaRide Pro registration requires document corrections. Please visit https://9jaridepro.com/drive/apply/ to update your documents and complete verification. Thank you.';
export const CHANGES_REQUESTED_TITLE = 'Your application needs an update';

export function changesRequestedMessage(env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  return { title: env.CHANGES_REQUESTED_TITLE?.trim() || CHANGES_REQUESTED_TITLE, body: env.CHANGES_REQUESTED_SMS?.trim() || CHANGES_REQUESTED_SMS };
}

/** The template for a role, with the environment overriding the file. */
export function welcomeTemplate(role: 'rider' | 'driver', env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  if (role === 'driver') {
    return { title: env.DRIVER_WELCOME_MESSAGE_TITLE?.trim() || DRIVER_WELCOME_MESSAGE_TITLE, body: env.DRIVER_WELCOME_MESSAGE_TEMPLATE?.trim() || DRIVER_WELCOME_MESSAGE_TEMPLATE };
  }
  return { title: env.RIDER_WELCOME_MESSAGE_TITLE?.trim() || RIDER_WELCOME_MESSAGE_TITLE, body: env.RIDER_WELCOME_MESSAGE_TEMPLATE?.trim() || RIDER_WELCOME_MESSAGE_TEMPLATE };
}

/** Fills in {firstName} and {fullName}. A word in brackets that is not one of those is left as typed, so a typo shows up instead of vanishing. */
export function fillTemplate(template: string, fullName: string): string {
  const name = fullName.trim().replace(/\s+/g, ' ');
  const first = name.split(' ')[0] || 'there';
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return template.replace(/\{(firstName|fullName)\}/g, (_, key: string) => (key === 'firstName' ? cap(first) : name || 'there'));
}

/** What goes out by text for a role: its own SMS wording when one is set, otherwise the main message. */
export function welcomeSmsTemplate(role: 'rider' | 'driver', env: NodeJS.ProcessEnv = process.env): string {
  const own = role === 'driver' ? env.DRIVER_WELCOME_SMS_TEMPLATE?.trim() || DRIVER_WELCOME_SMS_TEMPLATE : env.RIDER_WELCOME_SMS_TEMPLATE?.trim() || RIDER_WELCOME_SMS_TEMPLATE;
  return own || welcomeTemplate(role, env).body;
}

/**
 * THE REMINDERS to a driver who signed up but has not sent their application. Up to three on the days staff set in the admin dashboard (Setup, Driver reminders;
 * 1, 3 and 7 days after sign-up), then one every week until eight weeks after sign-up (ten at most), between 9:00 and 18:00 Lagos time. They stop the moment an
 * application is sent. The first three go by text, email and in the Inbox; the weekly ones by email (by text only for a driver with no email address) and in the Inbox.
 * Each stage has its own wording: a friendly reminder (after 24 hours), an encouraging follow-up (after 72 hours), a stronger call to action (after a week) and the
 * weekly check-in.
 * The email and the Inbox carry the full wording below (the email's own heading already says "Hello, <first name>", so the wording does not greet again); the text
 * message is the short one. {link} is the Driver Onboarding Portal (APPLY_URL on the server changes it). Environment variables override the wording:
 * INCOMPLETE_REMINDER_1 to _4 (the bodies), INCOMPLETE_REMINDER_TITLE (every subject) or INCOMPLETE_REMINDER_TITLE_1 to _4, and INCOMPLETE_REMINDER_SMS.
 */
export const INCOMPLETE_REMINDER_TITLE = 'Finish your 9jaRide Pro registration';
export const INCOMPLETE_REMINDER_TITLES = [
  'Friendly reminder: finish your 9jaRide Pro registration',
  'You are one step closer: finish your 9jaRide Pro registration',
  'Your 9jaRide Pro registration is still incomplete',
  'We are checking in: finish your 9jaRide Pro registration',
];
export const DEFAULT_APPLY_URL = 'https://9jaridepro.com/drive/apply/';
const SIGN_OFF = '9jaRide Pro \u2014 Promises Made. Promises Kept.';
export const INCOMPLETE_REMINDER_TEMPLATES = [
  // after 24 hours: a friendly reminder
  [
    'Thank you for choosing 9jaRide Pro, your trusted journey partner! \u{1F91D}',
    'We noticed that you started your driver registration but are yet to complete it. We understand you may have been busy, so this is a gentle reminder to pick up where you stopped and complete your registration.',
    'Kindly log in to your onboarding portal to complete the remaining steps:',
    '\u{1F517} {link}',
    'We look forward to having you on board!',
    SIGN_OFF,
  ].join('\n\n'),
  // after 72 hours: an encouraging follow-up
  [
    'We hope you are doing well!',
    'It has been a few days since you started your registration with 9jaRide Pro, and we would love to see you complete the process.',
    'You have already taken the first step towards joining our community of journey partners. Kindly complete the outstanding requirements so we can proceed with your verification.',
    'Complete your registration here:',
    '\u{1F517} {link}',
    'We are looking forward to welcoming you fully to the 9jaRide Pro family. Thank you for choosing to drive with us! \u{1F697}',
  ].join('\n\n'),
  // after a week: a stronger call to action
  [
    'It has been a week since you began your registration with 9jaRide Pro, but your registration is still incomplete.',
    'We would not want you to miss out on the opportunity to join our growing community of drivers and journey partners.',
    'Please take a few minutes to log in and complete your outstanding registration steps:',
    '\u{1F517} {link}',
    'Your journey with 9jaRide Pro starts with completing your registration. We look forward to having you on board!',
    'Thank you for your interest and trust in us.',
    SIGN_OFF,
  ].join('\n\n'),
  // every week after that, until eight weeks after sign-up: the weekly check-in (the same wording each time)
  [
    'We are checking in on you! \u{1F44B}',
    'Your registration with 9jaRide Pro, your trusted journey partner, is still awaiting completion, and we would love to have you join us.',
    'If you have not had the chance to finish your registration, kindly use the link below to continue where you stopped:',
    '\u{1F517} {link}',
    'If you have already completed your registration, please disregard this reminder.',
    'Thank you for considering 9jaRide Pro. We look forward to welcoming you to the family as we work together to improve transportation across Nigeria. \u{1F91D}',
    SIGN_OFF,
  ].join('\n\n'),
];
export const INCOMPLETE_REMINDER_SMS = '9jaRide Pro: Hi {firstName}, you are yet to complete your registration. Finish it here so we can verify you: {link}';
export const DEFAULT_REMINDER_DAYS = [1, 3, 7];
/** The weekly reminders stop this many days after sign-up (eight weeks). */
export const REMINDER_WEEKLY_UNTIL_DAYS = 56;

/**
 * Every day a reminder is due, counted from the start of the person's clock: the days staff chose, then one a week after the last of them while that is still
 * within eight weeks (1, 3, 7, 14, 21, 28, 35, 42, 49, 56 by default: ten at most).
 */
export function reminderDays(afterDays: number[], untilDays = REMINDER_WEEKLY_UNTIL_DAYS): number[] {
  const out = [...afterDays];
  for (let d = (afterDays[afterDays.length - 1] ?? 0) + 7; d <= untilDays; d += 7) out.push(d);
  return out;
}

/** Which wording stage number `index` (0 for the first reminder) uses: the weekly wording repeats from the fourth on. */
export const reminderStageOf = (index: number) => Math.min(index, INCOMPLETE_REMINDER_TEMPLATES.length - 1);

const applyLink = (env: NodeJS.ProcessEnv) => env.APPLY_URL?.trim() || DEFAULT_APPLY_URL;

export function incompleteReminder(index: number, env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  const stage = reminderStageOf(index);
  const body = env[`INCOMPLETE_REMINDER_${stage + 1}`]?.trim() || INCOMPLETE_REMINDER_TEMPLATES[stage] || '';
  const title = env[`INCOMPLETE_REMINDER_TITLE_${stage + 1}`]?.trim() || env.INCOMPLETE_REMINDER_TITLE?.trim() || INCOMPLETE_REMINDER_TITLES[stage] || INCOMPLETE_REMINDER_TITLE;
  return { title, body: body.replace('{link}', applyLink(env)).trim() };
}

/** The short text-message version of the reminder (one text, not three). */
export function incompleteReminderSms(env: NodeJS.ProcessEnv = process.env): string {
  return (env.INCOMPLETE_REMINDER_SMS?.trim() || INCOMPLETE_REMINDER_SMS).replace('{link}', applyLink(env));
}
