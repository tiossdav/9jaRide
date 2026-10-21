import type { CookieOptions, Request, Response } from 'express';
import { USER_REFRESH_SECONDS } from './auth.types';

/**
 * The website keeps a driver's sign-in in an HttpOnly cookie instead of in anything the page's scripts can read. The cookie holds only the refresh token;
 * the short-lived access token still goes in the response body. Why: the page's own storage is lost when the browser is closed or the tab is discarded,
 * which forced drivers to sign up and verify again, while a token kept in ordinary storage can be stolen by any script that runs on the page.
 *
 * Only the website gets this. The apps and the admin portal keep sending and receiving tokens in the body, exactly as before. A request counts as the
 * website only if the browser says it comes from one of the WEBSITE_ORIGIN addresses (a page on another site cannot claim to be it), and the cookie is
 * only accepted back on those requests, which also stops another site from making the browser spend it.
 */
export const SESSION_COOKIE = 'ninja_rt';

export const websiteOrigins = (): string[] => (process.env.WEBSITE_ORIGIN ?? '').split(',').map((v) => v.trim()).filter(Boolean);

export const isWebsite = (req: Request): boolean => {
  const origin = req.headers.origin;
  return typeof origin === 'string' && websiteOrigins().includes(origin);
};

/** SameSite=Lax is right when the site and the API share a registrable domain (9jaridepro.com and api.9jaridepro.com). Set AUTH_COOKIE_SAMESITE=none where they do not (the Render test copy). */
const options = (): CookieOptions => {
  const configured = (process.env.AUTH_COOKIE_SAMESITE ?? 'lax').toLowerCase();
  const sameSite = configured === 'none' || configured === 'strict' ? configured : 'lax';
  const secure = sameSite === 'none' || (process.env.AUTH_COOKIE_SECURE ?? (websiteOrigins().some((o) => o.startsWith('https://')) ? 'true' : 'false')) === 'true';
  return { httpOnly: true, secure, sameSite, path: '/auth' };
};

export const readSessionCookie = (req: Request): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === SESSION_COOKIE) {
      const raw = part.slice(i + 1).trim();
      try { return decodeURIComponent(raw); } catch { return undefined; } // a cookie that is not valid text is no cookie at all (a 401, not a crash)
    }
  }
  return undefined;
};

export const setSessionCookie = (res: Response, refreshToken: string) => res.cookie(SESSION_COOKIE, refreshToken, { ...options(), maxAge: USER_REFRESH_SECONDS * 1000 });
export const clearSessionCookie = (res: Response) => res.clearCookie(SESSION_COOKIE, options());

/** The body for a website caller: the refresh token moves into the cookie and is not sent to the page at all. */
export function forWebsite<T extends { refreshToken: string }>(res: Response, body: T): Omit<T, 'refreshToken'> {
  setSessionCookie(res, body.refreshToken);
  const { refreshToken: _omit, ...rest } = body;
  void _omit;
  return rest;
}
