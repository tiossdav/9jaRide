import { ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Public } from '../auth/auth.types';
import { NoRateLimit, RateLimit, RateLimitGuard, hit } from './rate-limit';

/** A stand-in for the cache that counts like the real one: a count per key, and the seconds left in its window. */
class FakeCache {
  counts = new Map<string, number>();
  down = false;
  async eval(_script: string, _n: number, key: string, window: string): Promise<[number, number]> {
    if (this.down) throw new Error('cache down');
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return [count, Number(window)];
  }
}

class Routes {
  @RateLimit({ limit: 2, windowSeconds: 60 }) limited() {}
  @RateLimit({ limit: 2, windowSeconds: 60 }) other() {}
  @NoRateLimit() exempt() {}
  @Public() open() {}
  @RateLimit({ limit: 1, windowSeconds: 30, per: 'ip' }) byAddress() {}
  signedIn() {}
}

function contextFor(handler: () => void, req: Record<string, unknown>) {
  const headers: Record<string, string> = {};
  const res = { setHeader: (k: string, v: string) => { headers[k] = v; } };
  const ctx = {
    getHandler: () => handler,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { ctx, headers };
}

const request = (path: string, who: { ip?: string; user?: string } = {}) => ({ method: 'POST', path, route: { path }, ip: who.ip ?? '1.1.1.1', principal: who.user ? { id: who.user } : undefined });

describe('RateLimitGuard', () => {
  let cache: FakeCache;
  let guard: RateLimitGuard;
  const routes = new Routes();

  beforeEach(() => {
    delete process.env.RATE_LIMIT;
    cache = new FakeCache();
    guard = new RateLimitGuard(new Reflector(), cache as never);
  });

  const call = (handler: () => void, req: Record<string, unknown>) => guard.canActivate(contextFor(handler, req).ctx);
  const refusal = async (handler: () => void, req: Record<string, unknown>) => {
    const { ctx, headers } = contextFor(handler, req);
    const e = await guard.canActivate(ctx).then(() => null, (err: unknown) => err as HttpException);
    return { e, headers };
  };

  it('lets a route be called up to its ceiling and then answers 429, saying how long to wait', async () => {
    expect(await call(routes.limited, request('/a', { user: 'u1' }))).toBe(true);
    expect(await call(routes.limited, request('/a', { user: 'u1' }))).toBe(true);
    const { e, headers } = await refusal(routes.limited, request('/a', { user: 'u1' }));
    expect(e).toBeInstanceOf(HttpException);
    expect(e!.getStatus()).toBe(429);
    expect(e!.getResponse()).toMatchObject({ code: 'rate_limited', retryAfterSeconds: 60 });
    expect(headers['Retry-After']).toBe('60');
  });

  it('counts each person apart, and each route apart', async () => {
    await call(routes.limited, request('/a', { user: 'u1' }));
    await call(routes.limited, request('/a', { user: 'u1' }));
    expect(await call(routes.limited, request('/a', { user: 'u2' }))).toBe(true); // someone else
    expect(await call(routes.other, request('/b', { user: 'u1' }))).toBe(true); // another route
  });

  it('counts a person who is not signed in by their address', async () => {
    expect(await call(routes.limited, request('/a', { ip: '9.9.9.9' }))).toBe(true);
    await call(routes.limited, request('/a', { ip: '9.9.9.9' }));
    expect((await refusal(routes.limited, request('/a', { ip: '9.9.9.9' }))).e).toBeInstanceOf(HttpException);
    expect(await call(routes.limited, request('/a', { ip: '8.8.8.8' }))).toBe(true);
  });

  it('can count by address even for a signed-in person', async () => {
    await call(routes.byAddress, request('/c', { ip: '5.5.5.5', user: 'u1' }));
    expect((await refusal(routes.byAddress, request('/c', { ip: '5.5.5.5', user: 'u2' }))).e).toBeInstanceOf(HttpException); // another person, same address
  });

  it('does not count routes that are exempt, and can be switched off altogether', async () => {
    for (let i = 0; i < 50; i++) expect(await call(routes.exempt, request('/x'))).toBe(true);
    expect(cache.counts.size).toBe(0);
    process.env.RATE_LIMIT = 'off';
    for (let i = 0; i < 50; i++) expect(await call(routes.limited, request('/a', { user: 'u1' }))).toBe(true);
    expect(cache.counts.size).toBe(0);
  });

  it('gives public routes and signed-in routes their own default ceilings', async () => {
    for (let i = 0; i < 60; i++) expect(await call(routes.open, request('/p', { ip: '2.2.2.2' }))).toBe(true);
    expect((await refusal(routes.open, request('/p', { ip: '2.2.2.2' }))).e).toBeInstanceOf(HttpException); // the 61st in a minute
    for (let i = 0; i < 300; i++) expect(await call(routes.signedIn, request('/s', { user: 'u3' }))).toBe(true);
    expect((await refusal(routes.signedIn, request('/s', { user: 'u3' }))).e).toBeInstanceOf(HttpException); // the 301st
  });

  it('keeps the API working when the cache is down (the limit is skipped, not the request)', async () => {
    cache.down = true;
    expect(await call(routes.limited, request('/a', { user: 'u1' }))).toBe(true);
  });
});

describe('hit', () => {
  it('counts and reports the time left, never less than a second', async () => {
    const cache = new FakeCache();
    expect(await hit(cache as never, 'k', 30)).toEqual({ count: 1, retryAfter: 30 });
    expect(await hit(cache as never, 'k', 30)).toEqual({ count: 2, retryAfter: 30 });
  });
});
