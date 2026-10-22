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
 * THE REMINDERS to a driver who signed up but has not sent their application. Up to three, on the days staff set in the admin dashboard (Setup, Driver reminders; 1, 3 and 7 days after sign-up until they do), each at 10:00 Lagos time,
 * by text and email and in the Inbox; then no more. They stop the moment an application is sent. {firstName} is filled in; {link} is the address in
 * APPLY_URL (left out, with its space, when APPLY_URL is not set). Environment variables override the wording: INCOMPLETE_REMINDER_1, _2, _3 (and _TITLE).
 */
export const INCOMPLETE_REMINDER_TITLE = 'Finish your 9jaRide Pro application';
export const INCOMPLETE_REMINDER_TEMPLATES = [
  'Hi {firstName}, you started your application to drive with 9jaRide Pro. Your details are saved, so you can pick up where you stopped and send it in. {link}',
  'Hi {firstName}, your 9jaRide Pro application is still waiting to be sent. It only takes a few minutes to finish, and we cannot review it until you do. {link}',
  'Hi {firstName}, this is our last reminder: your 9jaRide Pro application has not been sent yet. Sign in and finish it whenever you are ready. {link}',
];
export const DEFAULT_REMINDER_DAYS = [1, 3, 7];

export function incompleteReminder(stage: number, env: NodeJS.ProcessEnv = process.env): { title: string; body: string } {
  const body = env[`INCOMPLETE_REMINDER_${stage + 1}`]?.trim() || INCOMPLETE_REMINDER_TEMPLATES[stage] || '';
  const link = env.APPLY_URL?.trim() ?? '';
  return { title: env.INCOMPLETE_REMINDER_TITLE?.trim() || INCOMPLETE_REMINDER_TITLE, body: body.replace('{link}', link).replace(/\s+$/, '') };
}
