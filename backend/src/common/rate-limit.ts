import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable, Logger, Optional, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import Redis from 'ioredis';
import { IS_PUBLIC } from '../auth/auth.types';
import { SecurityEventsService } from '../security/security-events.service';
import { REDIS } from './infra.module';

/**
 * Slowing down anyone who asks too often. Every route has a ceiling, per person (signed in) or per address (not signed in), counted in a short fixed
 * window in the cache. It is a safety net against a script or a stuck loop, set well above what the website and the apps do on their own: a person
 * using the app never meets it, and a refusal says how long to wait.
 *
 * What it does NOT replace: the per-number limits on sign-in codes and the lock on a staff account after wrong passwords, which are in their own services.
 * If the cache is down the limit is skipped (the API keeps working) and a warning is logged.
 *
 *   RATE_LIMIT=off   switches it off (the test suites do, except the one that tests it)
 */
export interface RateRule {
  /** How many requests are allowed in the window. */
  limit: number;
  windowSeconds: number;
  /** What the count is kept per: the signed-in person, or the address the request came from. Default: the person if signed in, otherwise the address. */
  per?: 'ip' | 'user';
}

export const RATE_LIMIT = 'rateLimit';
/** Sets a route's own ceiling (instead of the default for its kind). */
export const RateLimit = (rule: RateRule) => SetMetadata(RATE_LIMIT, rule);
/** Exempts a route (health checks for uptime monitors, the payment provider's webhook). */
export const NoRateLimit = () => SetMetadata(RATE_LIMIT, false);

/** Every route that is open to the public, per address and route. */
const PUBLIC_DEFAULT: RateRule = { limit: 60, windowSeconds: 60 };
/** Every route that needs a sign-in, per person and route. */
const SIGNED_IN_DEFAULT: RateRule = { limit: 300, windowSeconds: 60 };
/** Across all routes together, for one address / one person. */
const PUBLIC_OVERALL: RateRule = { limit: 300, windowSeconds: 60 };
const SIGNED_IN_OVERALL: RateRule = { limit: 1500, windowSeconds: 60 };

// Counts one request and says how long the window has left. One round trip, and the expiry is set together with the first count, so a crash
// between the two steps can never leave a key that counts for ever.
const COUNT = `local c = redis.call('INCR', KEYS[1]); local t = redis.call('TTL', KEYS[1]); if c == 1 or t < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); t = tonumber(ARGV[1]) end; return {c, t}`;

export async function hit(redis: Redis, key: string, windowSeconds: number): Promise<{ count: number; retryAfter: number }> {
  const [count, ttl] = (await redis.eval(COUNT, 1, key, String(windowSeconds))) as [number, number];
  return { count, retryAfter: Math.max(1, ttl) };
}

/** The refusal every route gives, so the apps and the website can show one sentence for it. */
export const tooManyRequests = (retryAfterSeconds: number, message = 'too many requests, wait a moment and try again') =>
  new HttpException({ code: 'rate_limited', message, retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly log = new Logger('RateLimit');

  constructor(private readonly reflector: Reflector, @Inject(REDIS) private readonly redis: Redis, @Optional() private readonly security?: SecurityEventsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (process.env.RATE_LIMIT === 'off') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const own = this.reflector.getAllAndOverride<RateRule | false | undefined>(RATE_LIMIT, targets);
    if (own === false) return true;

    const http = ctx.switchToHttp();
    const req = http.getRequest();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets) === true;
    const rule = own ?? (isPublic ? PUBLIC_DEFAULT : SIGNED_IN_DEFAULT);
    const signedIn = !!req.principal;
    const byUser = (rule.per ?? (signedIn ? 'user' : 'ip')) === 'user' && signedIn;
    const who = byUser ? `u:${req.principal.id}` : `ip:${req.ip}`;
    // the route pattern, not the address typed in, so an id in the path does not make a fresh count for every id
    const route = `${req.method}:${req.route?.path ?? req.path}`;
    const overall = signedIn ? SIGNED_IN_OVERALL : PUBLIC_OVERALL;
    try {
      const specific = await hit(this.redis, `rl:${route}:${who}`, rule.windowSeconds);
      if (specific.count > rule.limit) { this.note(route, who, req.ip); throw this.refuse(http.getResponse(), specific.retryAfter); }
      const all = await hit(this.redis, `rl:all:${signedIn ? `u:${req.principal.id}` : `ip:${req.ip}`}`, overall.windowSeconds);
      if (all.count > overall.limit) { this.note('all routes', who, req.ip); throw this.refuse(http.getResponse(), all.retryAfter); }
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.warn(`rate limit skipped, the cache did not answer: ${e}`);
    }
    return true;
  }

  /** A caller who hits a ceiling is noted once per ten minutes (not on every refused request), so repeated probing shows up without flooding the list. */
  private note(route: string, who: string, ip: string | undefined): void {
    void this.security?.recordOnce(`rl:${route}:${who}`, 600, {
      kind: 'rate_limited', severity: 'info', response: 'throttle',
      subjectKind: who.startsWith('u:') ? 'user' : 'ip', subjectId: who.slice(who.indexOf(':') + 1), ip: ip ?? null, details: { route },
    });
  }

  private refuse(res: { setHeader?: (name: string, value: string) => void }, retryAfter: number) {
    res.setHeader?.('Retry-After', String(retryAfter));
    return tooManyRequests(retryAfter);
  }
}
