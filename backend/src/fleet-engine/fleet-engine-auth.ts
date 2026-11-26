import { existsSync, readFileSync } from 'fs';
import * as jwt from 'jsonwebtoken';

/**
 * Tokens for Google Fleet Engine (the live-map and trip-sharing backend behind the Driver SDK and the Consumer SDK).
 *
 * Google's "Fleet Engine Authentication Library" exists for Java only. Google's own guide says that where it cannot be used the tokens are built by hand with the
 * claims below, which is what this file does (https://developers.google.com/maps/documentation/mobility/fleet-engine/essentials/set-up-fleet/jwt):
 *   header   alg RS256, typ JWT, kid = the service account's private_key_id
 *   claims   iss and sub = the service account's client_email, aud = https://fleetengine.googleapis.com/, iat and exp in seconds (exp at most one hour after iat),
 *            and "authorization" naming the one resource the token may touch: { vehicleid } for the Driver SDK, { tripid } for the Consumer SDK.
 * Two different service accounts sign them (a driver one and a consumer one), so a phone can only ever do what its own role allows.
 */

export const FLEET_ENGINE_AUDIENCE = 'https://fleetengine.googleapis.com/';
export type FleetEngineKind = 'driver' | 'consumer';

export interface ServiceAccount { clientEmail: string; privateKey: string; privateKeyId: string }

/**
 * Reads a service account key (the JSON file Google gives out). The value may be the JSON itself, the path of the file, or the file's content in base64
 * (easiest to keep in a .env file:  base64 < key.json | tr -d '\n' ). Returns null when there is none or it is not a usable key. Nothing is ever logged from it.
 */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | null {
  const value = raw?.trim();
  if (!value) return null;
  let text: string | null = null;
  try {
    if (value.startsWith('{')) text = value;
    else if (existsSync(value)) text = readFileSync(value, 'utf8');
    else text = Buffer.from(value, 'base64').toString('utf8');
    const json = JSON.parse(text) as Record<string, unknown>;
    if (typeof json.client_email === 'string' && typeof json.private_key === 'string' && typeof json.private_key_id === 'string' && json.client_email && json.private_key && json.private_key_id) {
      return { clientEmail: json.client_email, privateKey: json.private_key, privateKeyId: json.private_key_id };
    }
  } catch { /* not a key */ }
  return null;
}

/**
 * Keys that must never sign a token for a phone. Google says tokens for a device have to come from the Driver or Consumer SDK account, because a token from an
 * admin account would let the device change data it should not touch. We cannot see the role from the key file, so this catches the two mistakes the file does
 * show: the SAME account used for both, and an account named like an admin one (the docs name them fleet-engine-admin). Returns the reason, or null when fine.
 */
export function misconfiguredAccount(kind: FleetEngineKind, env: NodeJS.ProcessEnv = process.env): string | null {
  const mine = serviceAccountFromEnv(kind, env);
  if (!mine) return null;
  if (/admin|superuser|super-user/i.test(mine.clientEmail.split('@')[0])) return `the ${kind} key belongs to an account that looks like an admin account`;
  const other = serviceAccountFromEnv(kind === 'driver' ? 'consumer' : 'driver', env);
  if (other && other.clientEmail === mine.clientEmail) return 'the driver and consumer keys belong to the same service account';
  return null;
}

export const credentialsEnvName = (kind: FleetEngineKind) => (kind === 'driver' ? 'FLEET_ENGINE_DRIVER_CREDENTIALS' : 'FLEET_ENGINE_CONSUMER_CREDENTIALS');

export function serviceAccountFromEnv(kind: FleetEngineKind, env: NodeJS.ProcessEnv = process.env): ServiceAccount | null {
  return parseServiceAccount(env[credentialsEnvName(kind)]);
}

/** How long a token lives, in seconds: FLEET_ENGINE_TOKEN_SECONDS, 50 minutes when unset, never under a minute or over 58 (Google refuses more than an hour, and the clocks differ a little). */
export function tokenSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const n = Math.floor(Number(env.FLEET_ENGINE_TOKEN_SECONDS));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, 60), 3480) : 3000;
}

/**
 * A Fleet Engine id (a vehicle or a trip). Ours are always UUIDs; this refuses what Fleet Engine itself would refuse, and above all the wildcard "*", which would
 * make a token that works for everyone's vehicles or trips.
 */
export function assertResourceId(id: string): void {
  if (typeof id !== 'string' || !id || id.length > 64 || id === '.' || id === '..' || /[*/:?,#\s]/.test(id)) {
    throw new RangeError('not a valid Fleet Engine id');
  }
}

export interface SignedFleetEngineToken { token: string; expiresAt: Date; expiresInSeconds: number }

export function signFleetEngineToken(account: ServiceAccount, authorization: { vehicleid: string } | { tripid: string }, ttlSeconds: number, nowMs = Date.now()): SignedFleetEngineToken {
  for (const id of Object.values(authorization)) assertResourceId(id);
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const token = jwt.sign(
    { iss: account.clientEmail, sub: account.clientEmail, aud: FLEET_ENGINE_AUDIENCE, iat, exp, authorization },
    account.privateKey,
    { algorithm: 'RS256', keyid: account.privateKeyId },
  );
  return { token, expiresAt: new Date(exp * 1000), expiresInSeconds: ttlSeconds };
}
