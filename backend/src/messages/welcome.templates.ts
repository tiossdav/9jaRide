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
  'Welcome to 9jaRide Pro, {firstName}! [PLACEHOLDER: replace this with your final driver welcome message in backend/src/messages/welcome.templates.ts]';

export const RIDER_WELCOME_MESSAGE_TEMPLATE =
  'Welcome to 9jaRide, {firstName}! [PLACEHOLDER: replace this with your final rider welcome message in backend/src/messages/welcome.templates.ts]';

/**
 * The TEXT MESSAGE (SMS) versions. A text should be short: up to 160 characters is one text, and every extra 153 is another one you pay for.
 * Leave these as they are to send the full message above by text too. Environment variables of the same names override.
 *   DRIVER_WELCOME_SMS_TEMPLATE        RIDER_WELCOME_SMS_TEMPLATE
 */
export const DRIVER_WELCOME_SMS_TEMPLATE = '';
export const RIDER_WELCOME_SMS_TEMPLATE = '';

export const DRIVER_WELCOME_MESSAGE_TITLE = 'Welcome to 9jaRide Pro';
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
