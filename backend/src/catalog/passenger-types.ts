import type Redis from 'ioredis';
import { Pool, PoolClient } from 'pg';

/** Parcel delivery is its own kind of work: its drivers are never moved to a passenger type, and sign-up does not offer it. */
export const PACKAGE = 'package';
const KEY = 'catalog:types';
const CACHE_SECONDS = 60;

export interface TypeRow { code: string; label: string; active: boolean }

async function allTypes(db: Pool | PoolClient, redis: Redis): Promise<TypeRow[]> {
  const cached = await redis.get(KEY);
  if (cached) return JSON.parse(cached) as TypeRow[];
  const { rows } = await db.query(`SELECT code, label, active FROM asset_types ORDER BY sort_order, code`);
  await redis.set(KEY, JSON.stringify(rows), 'EX', CACHE_SECONDS);
  return rows;
}

/** Call after an admin adds, renames or switches a type, so the change applies at once. */
export const forgetTypes = async (redis: Redis) => { await redis.del(KEY); };

const passenger = (types: TypeRow[]) => types.filter((t) => t.active && t.code !== PACKAGE);

/** What a driver can sign up for now: the passenger types that are switched on. */
export async function signupTypes(db: Pool | PoolClient, redis: Redis): Promise<{ code: string; label: string }[]> {
  return passenger(await allTypes(db, redis)).map(({ code, label }) => ({ code, label }));
}

/**
 * The type a vehicle (or a ride already booked) counts as today. When a passenger type is switched off and exactly one passenger type is left on, it
 * counts as that one; the vehicle's own record is not changed, so switching the old type back on restores things as they were. With more than one
 * left on there is no telling which is meant, so the code is returned as it is.
 */
export async function operatingAs(db: Pool | PoolClient, redis: Redis, code: string): Promise<string> {
  const types = await allTypes(db, redis);
  const own = types.find((t) => t.code === code);
  if (!own || own.active || own.code === PACKAGE) return code;
  const on = passenger(types);
  return on.length === 1 ? on[0].code : code;
}
