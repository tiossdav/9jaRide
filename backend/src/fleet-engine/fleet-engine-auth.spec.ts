import { generateKeyPairSync } from 'crypto';
import { mkdtempSync, writeFileSync } from 'fs';
import * as jwt from 'jsonwebtoken';
import { tmpdir } from 'os';
import { join } from 'path';
import { misconfiguredAccount, assertResourceId, FLEET_ENGINE_AUDIENCE, parseServiceAccount, ServiceAccount, signFleetEngineToken, tokenSeconds } from './fleet-engine-auth';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const account: ServiceAccount = { clientEmail: 'driver-sa@my-project.iam.gserviceaccount.com', privateKey, privateKeyId: 'key-id-123' };
const VEHICLE = '6f1c2b84-0a43-4d5e-9d6f-0a1b2c3d4e5f';

describe('Fleet Engine tokens', () => {
  it('signs RS256 with the key id in the header and the claims Google asks for, scoped to the one vehicle', () => {
    const now = Date.UTC(2026, 10, 19, 10, 0, 0);
    const t = signFleetEngineToken(account, { vehicleid: VEHICLE }, 3000, now);
    const decoded = jwt.verify(t.token, publicKey, { algorithms: ['RS256'], audience: FLEET_ENGINE_AUDIENCE, issuer: account.clientEmail, clockTimestamp: Math.floor(now / 1000) + 5, complete: true });
    expect(decoded.header).toMatchObject({ alg: 'RS256', typ: 'JWT', kid: 'key-id-123' });
    expect(decoded.payload).toEqual({ iss: account.clientEmail, sub: account.clientEmail, aud: 'https://fleetengine.googleapis.com/', iat: now / 1000, exp: now / 1000 + 3000, authorization: { vehicleid: VEHICLE } });
    expect(t.expiresAt.getTime()).toBe(now + 3_000_000);
    expect(t.expiresInSeconds).toBe(3000);
  });

  it('scopes a rider token to one trip with the tripid claim', () => {
    const t = signFleetEngineToken(account, { tripid: VEHICLE }, 600);
    expect((jwt.decode(t.token) as jwt.JwtPayload).authorization).toEqual({ tripid: VEHICLE });
  });

  it('is not valid under another key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const t = signFleetEngineToken(account, { vehicleid: VEHICLE }, 600);
    expect(() => jwt.verify(t.token, other.publicKey, { algorithms: ['RS256'] })).toThrow();
  });

  it.each(['*', '', '.', '..', 'a/b', 'a:b', 'a?b', 'a,b', 'a#b', 'a b', 'x'.repeat(65)])('refuses the id %j (a wildcard or something Fleet Engine would refuse)', (id) => {
    expect(() => assertResourceId(id)).toThrow(RangeError);
    expect(() => signFleetEngineToken(account, { vehicleid: id }, 600)).toThrow(RangeError);
  });

  it('accepts a UUID', () => expect(() => assertResourceId(VEHICLE)).not.toThrow());

  it('keeps the lifetime between a minute and 58 minutes, 50 by default', () => {
    expect(tokenSeconds({})).toBe(3000);
    expect(tokenSeconds({ FLEET_ENGINE_TOKEN_SECONDS: '900' })).toBe(900);
    expect(tokenSeconds({ FLEET_ENGINE_TOKEN_SECONDS: '5' })).toBe(60);
    expect(tokenSeconds({ FLEET_ENGINE_TOKEN_SECONDS: '999999' })).toBe(3480);
    expect(tokenSeconds({ FLEET_ENGINE_TOKEN_SECONDS: 'soon' })).toBe(3000);
  });
});

describe('reading a service account key', () => {
  const json = JSON.stringify({ type: 'service_account', client_email: account.clientEmail, private_key: privateKey, private_key_id: 'key-id-123' });
  const expected = { clientEmail: account.clientEmail, privateKey, privateKeyId: 'key-id-123' };

  it('reads the JSON itself, a file path, or the file in base64', () => {
    expect(parseServiceAccount(json)).toEqual(expected);
    const file = join(mkdtempSync(join(tmpdir(), 'fe-')), 'key.json');
    writeFileSync(file, json);
    expect(parseServiceAccount(file)).toEqual(expected);
    expect(parseServiceAccount(Buffer.from(json).toString('base64'))).toEqual(expected);
  });

  it.each([undefined, '', '   ', 'not a key', '{"client_email":"a"}', '{bad json', '/no/such/file.json'])('gives nothing for %j', (v) => {
    expect(parseServiceAccount(v)).toBeNull();
  });
});

describe('Fleet Engine key checks', () => {
  const key = (email: string) => JSON.stringify({ client_email: email, private_key: 'k', private_key_id: 'i' });
  it('refuses an admin-looking account and the same account used for both roles', () => {
    expect(misconfiguredAccount('driver', { FLEET_ENGINE_DRIVER_CREDENTIALS: key('fleet-engine-admin@p.iam.gserviceaccount.com') })).toMatch(/admin/);
    const same = { FLEET_ENGINE_DRIVER_CREDENTIALS: key('sa@p.iam.gserviceaccount.com'), FLEET_ENGINE_CONSUMER_CREDENTIALS: key('sa@p.iam.gserviceaccount.com') };
    expect(misconfiguredAccount('consumer', same)).toMatch(/same service account/);
  });
  it('accepts separate driver and consumer accounts, and no key at all', () => {
    const ok = { FLEET_ENGINE_DRIVER_CREDENTIALS: key('fleet-engine-driver-sdk@p.iam.gserviceaccount.com'), FLEET_ENGINE_CONSUMER_CREDENTIALS: key('fleet-engine-consumer-sdk@p.iam.gserviceaccount.com') };
    expect(misconfiguredAccount('driver', ok)).toBeNull();
    expect(misconfiguredAccount('consumer', ok)).toBeNull();
    expect(misconfiguredAccount('driver', {})).toBeNull();
  });
});
