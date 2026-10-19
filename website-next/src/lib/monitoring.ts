import * as Sentry from "@sentry/browser";

/**
 * Error alerts for the public website, through Sentry. On only when NEXT_PUBLIC_SENTRY_DSN is set when the site is built; without it nothing is loaded
 * or sent. Never sent: what was typed in a form, cookies, headers, the address after "?", the visitor's address, phone numbers and emails inside a message.
 */
const PHONE = /(\+?234|0)[789][01]\d{8}\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const scrubText = (t: string) => t.replace(EMAIL, "[email]").replace(PHONE, "[phone]");

export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) {
    delete event.request.data; delete event.request.cookies; delete event.request.headers; delete event.request.query_string;
    if (event.request.url) event.request.url = event.request.url.split(/[?#]/)[0];
  }
  delete event.user;
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
  for (const c of event.breadcrumbs ?? []) { delete c.data; if (c.message) c.message = scrubText(c.message); }
  return event;
}

let started = false;
export function initMonitoring(dsn = process.env.NEXT_PUBLIC_SENTRY_DSN): boolean {
  if (started) return true;
  if (!dsn?.trim()) return false;
  Sentry.init({ dsn: dsn.trim(), environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT?.trim() || "production", sendDefaultPii: false, tracesSampleRate: 0, maxBreadcrumbs: 20, beforeSend: (e) => scrubEvent(e) });
  started = true;
  return true;
}
