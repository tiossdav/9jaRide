# How a driver stays signed in on the website

Written for whoever maintains the API or the website.

## What went wrong before
* The sign-in (access **and** refresh token) lived in `sessionStorage`, which belongs to one browser tab. A closed browser, a tab the phone discarded while the
  driver was in the camera or another app, or an in-app browser that starts a fresh tab all lost it. The page then fell back to "Create your account", which
  looked like starting over, and the driver had to sign up and verify a code again.
* The first screen after sign-in waited for its requests one after another, each allowed 30 seconds, with only "Loading..." to show. The production log shows
  database connections timing out after the API sat idle (the database wakes slowly), so the first requests after a pause could stall or fail with nothing
  said and no way to retry.

## What happens now
* **Cookie session (website only).** After a code is verified, the API sets an `HttpOnly` cookie `ninja_rt` (path `/auth`, 30 days) holding the refresh token and
  does not put that token in the response body. Scripts on the page cannot read it, and it survives closing the browser. The page keeps only the 15-minute access
  token (this tab) and a plain "signed in before" flag in `localStorage`. Code: `backend/src/auth/web-session.ts`, `auth.controller.ts`, `website-next/src/lib/driverApi.ts`.
* **Coming back.** The page sees the flag (an inline script hides the sign-up card before first paint), asks `POST /auth/refresh` (the cookie rides along), and goes
  to the driver's real state: an application already sent shows its status, otherwise the saved form (see `FORM_AUTOSAVE.md`) at the saved step. No code is asked for.
* **Expiry.** An expired access token is renewed silently from the cookie. Only when the server no longer accepts the cookie (30 days, signed out elsewhere, suspended)
  does the page say "Your sign-in expired" and show the **sign-in** screen (not create-account). A bad connection is never taken for a sign-out.
  If it ends while the form is open, the status line offers "Sign in again"; signing back in as the same person keeps the form, including what was typed since the last save.
* **Loading.** The three first requests run together, each retried twice for a connection or server hiccup, reads give up after 15 s, the page says "Still loading" after
  6 s, and a failure ends in a message with **Try again** and **Sign in again**, never an endless "Loading...". Local storage that never answers is abandoned after 3-4 s.
* **Sign out** revokes the session on the server and removes the cookie and the flag.

## Rules that keep it safe
* Only requests whose `Origin` is one of `WEBSITE_ORIGIN` get the cookie, and the cookie is only accepted back from those origins (so another site cannot make the browser spend it).
  Apps and the admin portal are unchanged: tokens in the body, no cookie.
* Refresh tokens still rotate on every use, with the existing reuse detection.
* CORS now answers `Access-Control-Allow-Credentials: true` for the listed origins.

## Settings
* `WEBSITE_ORIGIN` (already used): must equal the site's exact origin, e.g. `https://9jaridepro.com`.
* `AUTH_COOKIE_SAMESITE`: `lax` (default) when the site and API share a registrable domain (9jaridepro.com / api.9jaridepro.com). Use `none` where they do not, as on the
  Render test copy (`*.onrender.com`); `none` forces the `Secure` flag and some browsers block it as a third-party cookie.
* `AUTH_COOKIE_SECURE`: defaults to true when `WEBSITE_ORIGIN` is https.

## Deploying
No database change. Deploy the **API first** (the new site expects the cookie), then the website. Drivers who were signed in the old way sign in once more.
