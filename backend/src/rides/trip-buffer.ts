import { randomUUID } from 'crypto';
import Redis from 'ioredis';

/**
 * What a driver's readings produce (the trail and the running distance) changes every few seconds, so it is kept in Valkey and saved to the database every
 * TRIP_BUFFER_SECONDS (5 minutes) in one go. Anything that must read it from the database saves it first. 0 writes straight to the database, as before.
 * Bookings, statuses, money and SOS never go through here.
 */
export const bufferSeconds = (env: NodeJS.ProcessEnv = process.env): number => {
  const raw = env.TRIP_BUFFER_SECONDS?.trim();
  const n = raw ? Math.floor(Number(raw)) : 300;
  return Number.isFinite(n) && n >= 0 ? n : 300;
};

const UNLOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;

/** One writer at a time for a buffered thing, across every copy of the API. */
export async function withLock<T>(redis: Redis, key: string, fn: () => Promise<T>): Promise<T> {
  const token = randomUUID();
  const until = Date.now() + 5_000;
  while (!(await redis.set(key, token, 'PX', 15_000, 'NX'))) {
    if (Date.now() > until) throw new Error(`could not lock ${key}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  try {
    return await fn();
  } finally {
    await redis.eval(UNLOCK, 1, key, token);
  }
}
