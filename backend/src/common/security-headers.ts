import type { NextFunction, Request, Response } from 'express';

/**
 * Headers every answer of the API carries, so a browser (the admin portal, the website, or a person opening an API address by hand) treats what it
 * receives as data and nothing more. The API serves JSON and uploaded pictures and PDFs, never pages:
 *
 *  - X-Content-Type-Options: nosniff     a picture or PDF is only ever shown as the type the server stored, never guessed from its content;
 *  - X-Frame-Options: DENY               nothing from the API may be shown inside another site's page;
 *  - Referrer-Policy: no-referrer        an address of the API is never passed on to a third party;
 *  - Cache-Control: no-store             answers about a person are not kept by a shared cache (a route that wants caching, such as a file, says so itself);
 *  - Strict-Transport-Security           over HTTPS only (the proxy in front tells us), so a browser keeps using HTTPS for this address.
 *
 * A route sets its own value for any of these simply by setting the header (the route runs after this).
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.NODE_ENV === 'production' && req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}
