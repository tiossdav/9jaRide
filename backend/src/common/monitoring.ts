import * as Sentry from '@sentry/node';

/**
 * Error alerts through Sentry. Switched on only when SENTRY_DSN is set (nothing is sent, and nothing is slowed down, without it), so a missing setting
 * can never stop the API from starting.
 *
 * What is sent: unexpected server errors (the ones that answer 500, and crashes nobody caught): the error, where in the code it happened, which
 * environment and release. What is never sent: request bodies, cookies, headers (so no sign-in tokens), the caller's address, phone numbers or emails
 * that appear inside a message. Answers the API gives on purpose (wrong code, not enough money, not allowed) are not errors and are not reported.
 *
 *   SENTRY_DSN          the key from the Sentry project (looks like https://abc@o123.ingest.sentry.io/456)
 *   SENTRY_ENVIRONMENT  names the place in Sentry (production, staging); falls back to APP_ENV, then NODE_ENV
 *   APP_RELEASE         the release number, so an error says which version had it (the deploy tool sets it when it can)
 */
let active = false;

const PHONE = /(\+?234|0)[789][01]\d{8}\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Takes personal details out of a piece of text. */
export function scrubText(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}

/** Removes what must never leave the server from an event, then hands it on. Exported so a test can prove it. */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split('?')[0];
  }
  delete event.user;
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
  for (const crumb of event.breadcrumbs ?? []) { delete crumb.data; if (crumb.message) crumb.message = scrubText(crumb.message); }
  return event;
}

export function initMonitoring(env: NodeJS.ProcessEnv = process.env): boolean {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment: env.SENTRY_ENVIRONMENT?.trim() || env.APP_ENV?.trim() || env.NODE_ENV || 'development',
    release: env.APP_RELEASE?.trim() || undefined,
    sendDefaultPii: false,
    tracesSampleRate: 0, // errors only: no performance traces, which keeps it inside the free plan
    maxBreadcrumbs: 20,
    beforeSend: (event) => scrubEvent(event),
  });
  active = true;
  return true;
}

/** Reports one unexpected error (does nothing when monitoring is off). `where` is a route such as "POST /driver/application". */
export function reportError(e: unknown, where?: string): void {
  if (!active) return;
  Sentry.withScope((scope) => {
    if (where) scope.setTag('route', where);
    Sentry.captureException(e);
  });
}

/** Lets pending reports go out before the process stops (a deploy or a restart). */
export async function flushMonitoring(timeoutMs = 2000): Promise<void> {
  if (active) await Sentry.flush(timeoutMs).catch(() => undefined);
}
