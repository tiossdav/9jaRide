import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import { Pool } from 'pg';
import { deflateSync } from 'zlib';
import request from 'supertest';
import { AppModule } from '../app.module';
import { configureApp } from '../app.setup';
import { AuthService } from '../auth/auth.service';
import { OTP_SENDER } from '../auth/auth.types';
import { PG_POOL, REDIS } from '../common/infra.module';
import { LedgerService } from '../ledger/ledger.service';
import { PaystackClient } from '../payments/paystack.client';
import { FakeProvider } from '../payments/testing/fake-provider.testing';

/** The real app on a real port, with only SMS and Paystack faked. Shared by the HTTP integration specs. */
import { EMAIL_SENDER, SMS_SENDER } from '../messages/channels';

export async function bootApp(opts: { otpMode?: 'test' | 'live'; rateLimit?: boolean; tripLimits?: boolean; bufferSeconds?: number } = {}) {
  process.env.JWT_SECRET = 'test-secret-' + 'x'.repeat(40);
  process.env.MIN_ONLINE_BALANCE_KOBO ??= '0'; // most specs drive drivers with an empty wallet; the ₦1,000 go-online minimum has its own spec (business-rules.int.spec.ts)
  process.env.OTP_COOLDOWN_SECONDS = '0'; // specs ask for many codes in a row; the cooldown has its own spec
  process.env.OTP_MODE = opts.otpMode ?? 'live'; // real random codes and limits, unless a spec asks for the fixed test code
  process.env.RATE_LIMIT = opts.rateLimit ? 'on' : 'off'; // specs call the same routes again and again from one address; the ceilings have their own spec
  // Specs finish trips in an instant with made-up distances and times; on a live service the server holds those against its own clock and GPS records
  // (rides/trip-limits.ts). The limits have their own spec.
  process.env.TRIP_METRIC_LIMITS = opts.tripLimits ? 'on' : 'off';
  process.env.FARE_HOLD_MULTIPLIER = '0'; // the fare guard is switched on by the tests that are about it
  // Specs look in the database straight after a reading, so buffering is off unless the spec is about it (TEST_TRIP_BUFFER_SECONDS runs every spec with it on).
  process.env.TRIP_BUFFER_SECONDS = String(opts.bufferSeconds ?? process.env.TEST_TRIP_BUFFER_SECONDS ?? 0);
  const provider = new FakeProvider();
  const codes = new Map<string, string>();
  /** Every code the server tried to send, with the channel (text or email). */
  const sent: { phone: string; code: string; channel: string; email?: string }[] = [];
  /** Texts and emails the server tried to send for in-app messages. Set `up.sms` / `up.email` false to pretend the channel is not set up, and `fail` to make it refuse. */
  const texts: { phone: string; text: string }[] = [];
  const emails: { to: string; subject: string; name: string; message: string; role?: string }[] = [];
  const channels = { sms: true, email: true, failSms: false, failEmail: false, otpEmail: true, failOtp: false };
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OTP_SENDER)
    .useValue({ emailAvailable: () => channels.otpEmail, send: async (phone: string, code: string, channel: string, email?: string) => { if (channels.failOtp) throw new Error('provider down'); sent.push({ phone, code, channel, email }); codes.set(phone, code); } })
    .overrideProvider(SMS_SENDER)
    .useValue({ get configured() { return channels.sms; }, send: async (phone: string, text: string) => { if (channels.failSms) throw new Error('Termii: unavailable'); texts.push({ phone, text }); } })
    .overrideProvider(EMAIL_SENDER)
    .useValue({ get configured() { return channels.email; }, send: async (m: { to: string; subject: string; name: string; message: string; role?: string }) => { if (channels.failEmail) throw new Error('Termii: unavailable'); emails.push(m); } })
    .overrideProvider(PaystackClient)
    .useValue(provider)
    .compile();
  const app: INestApplication = mod.createNestApplication({ rawBody: true });
  (app.getHttpAdapter().getInstance() as any).set('trust proxy', true);
  configureApp(app);
  await app.listen(0);
  const baseUrl = (await app.getUrl()).replace('[::1]', 'localhost');

  // Each spec starts with an empty cache, so drivers left online by an earlier spec cannot be matched to this spec's rides.
  await app.get<import('ioredis').default>(REDIS).flushdb();
  // Set TEST_OWNER_DATABASE_URL to run the application as a restricted database role (see docs/DB_ROLES.md): the app keeps its own
  // pool, while the specs' direct set-up SQL uses this owner pool, as a test would on a database it created.
  const ownerPool = process.env.TEST_OWNER_DATABASE_URL ? new Pool({ connectionString: process.env.TEST_OWNER_DATABASE_URL, max: 5 }) : null;
  const pool: Pool = ownerPool ?? app.get(PG_POOL);
  const ledger = app.get(LedgerService);
  const authService = app.get(AuthService);
  const http = () => request(baseUrl);
  const freshIp = () => `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const key = () => `key-${randomUUID()}`;
  const newPhone = () => `+23480${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;

  async function login(role: 'rider' | 'driver', fullName = 'Test Person') {
    const phone = newPhone();
    await http().post('/auth/otp/request').set('X-Forwarded-For', freshIp()).send({ phone }).expect(200);
    const ticket = await http().post('/auth/otp/verify').send({ phone, code: codes.get(phone) }).expect(422);
    const res = await http().post('/auth/register').send({ registrationTicket: ticket.body.registrationTicket, role, fullName }).expect(200);
    const me = await http().get('/me').set(auth(res.body.accessToken)).expect(200);
    return { phone, id: me.body.id as string, token: res.body.accessToken as string, refresh: res.body.refreshToken as string };
  }

  async function staff(role: 'support' | 'finance' | 'admin') {
    const email = `${role}-${randomUUID()}@example.test`;
    const password = 'correct horse battery staple';
    const id = await authService.createStaff(email, 'Staff Person', role, password);
    const res = await http().post('/auth/staff/login').send({ email, password }).expect(200);
    return { id, email, password, token: res.body.accessToken as string };
  }

  /**
   * A new team member's first sign-in as it really goes: in with the one-time password, choose their own (the only thing the API lets them do while
   * they are on the one-time one), and in again. Returns the token that works for everything.
   */
  async function firstSignIn(email: string, temporaryPassword: string) {
    const password = 'a brand new passphrase 2026';
    const first = await http().post('/auth/staff/login').send({ email, password: temporaryPassword }).expect(200);
    await http().post('/auth/staff/change-password').set(auth(first.body.accessToken)).send({ currentPassword: temporaryPassword, newPassword: password }).expect(204);
    const second = await http().post('/auth/staff/login').send({ email, password }).expect(200);
    return { token: second.body.accessToken as string, password, role: second.body.role as string };
  }

  const wallet = (id: string) => ledger.withTransaction((c) => ledger.balanceKobo(c, `wallet:${id}`));
  const platform = (code: string) => ledger.withTransaction((c) => ledger.balanceKobo(c, code));
  const fund = (id: string, kobo: number) => ledger.withTransaction((c) => ledger.awardBonus(c, id, kobo, `fund-${randomUUID()}`));

  /** A finished, priced ride, written directly so tests of refunds do not depend on the dispatch flow. */
  async function completedRide(riderId: string, driverId: string, totalKobo: number): Promise<string> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const pv = await client.query(
        `INSERT INTO pricing_versions (category, effective_from, base_kobo, per_km_kobo, per_minute_kobo, created_by, approved_by, approved_at)
         VALUES ('regular', now() - interval '2 years' - (random() * 1000000 || ' microseconds')::interval, 0, 0, 0, $1, $2, now()) RETURNING id`,
        [randomUUID(), randomUUID()],
      );
      const ride = await client.query(
        `INSERT INTO rides (short_code, rider_id, driver_id, category, status, payment_status, payment_method, pickup, dropoff, idempotency_key)
         VALUES ($1, $2, $3, 'regular', 'TRIP_COMPLETED', 'PAID', 'cash',
                 ST_SetSRID(ST_MakePoint(3.3, 6.5), 4326)::geography, ST_SetSRID(ST_MakePoint(3.4, 6.4), 4326)::geography, $4) RETURNING id`,
        [randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase(), riderId, driverId, randomUUID()],
      );
      const id = ride.rows[0].id as string;
      await client.query(
        `INSERT INTO ride_fares (ride_id, pricing_version_id, distance_m, duration_s, waiting_s, subtotal_kobo, rounding_kobo, tax_kobo, total_kobo)
         VALUES ($1, $2, 1000, 100, 0, $3, 0, 0, $3)`,
        [id, pv.rows[0].id, totalKobo],
      );
      await client.query(`INSERT INTO ride_fare_lines (ride_id, position, kind, label, amount_kobo) VALUES ($1, 0, 'service', 'Service', $2)`, [id, totalKobo]);
      await client.query('COMMIT');
      return id;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /**
   * A real (tiny) PNG, uploaded as this person. Returns the file id to attach to an application. Each call sends different bytes, as different
   * documents would be: the server gives back the same id for the same bytes, and refuses one picture used for two documents.
   */
  async function upload(token: string): Promise<string> {
    const res = await http().post('/files').set(auth(token)).attach('file', uniquePng(), 'proof.png').expect(201);
    return res.body.id as string;
  }

  /**
   * Records that this person has proved they own `email`, as a correct code would. For specs about something other than email verification:
   * the verification itself has its own spec (email-verification.int.spec.ts), and the server refuses an unverified address.
   */
  async function verifyEmail(token: string, email = 'driver@example.com', keepExisting = false) {
    const userId = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub as string;
    await pool.query(`INSERT INTO verified_emails (user_id, email) VALUES ($1, $2) ON CONFLICT (user_id) DO ${keepExisting ? 'NOTHING' : 'UPDATE SET email = EXCLUDED.email, verified_at = now()'}`, [userId, email.toLowerCase()]);
  }

  /** What a driver accepts about the vehicle while applying, for each arrangement that has an agreement. */
  const agreement = (arrangement = 'own', over: object = {}) => {
    if (arrangement === 'own') return { accepted: true, fullyPaid: true, ...over };
    if (arrangement === 'own_payment_plan') return { accepted: true, ...over };
    // a business vehicle has no agreement at onboarding: an administrator assigns it and the business's default plan applies
    return undefined;
  };

  /** Every document an owner-driver must show, each with its own uploaded proof. The licence number is new each time: one number, one driver. Also verifies the usual test email. */
  async function ownerDocs(token: string, soon = 400) {
    await verifyEmail(token, 'driver@example.com', true); // unless the spec already verified another address for this person
    const future = new Date(Date.now() + soon * 86_400_000).toISOString().slice(0, 10);
    const doc = async (kind: string, extra: object = {}) => ({ kind, fileId: await upload(token), ...extra });
    return [
      await doc('selfie'), await doc('drivers_licence', { number: uniqueLicence(), expiresOn: future }), await doc('nin'), await doc('lassdri'),
      await doc('vehicle_photo'), await doc('insurance', { number: 'POL-1', expiresOn: future }),
    ];
  }

  const personal = () => ({
    email: 'driver@example.com', contactPreference: 'whatsapp', dateOfBirth: '1990-05-15', nin: uniqueNin(), lassdri: uniqueLasdri(), address: '12 Marina Road, Lagos',
    nextOfKin: { name: 'Ngozi Test', phone: '08031230000', relationship: 'Sister', address: '4 Allen Avenue, Ikeja' },
  });

  return { sent, texts, emails, channels, upload, ownerDocs, verifyEmail, agreement, personal, app, pool, ledger, provider, codes, http, auth, key, freshIp, newPhone, login, staff, firstSignIn, wallet, platform, fund, completedRide, close: async () => { await app.close(); await ownerPool?.end(); } };
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const pngChunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
/** A real, valid 1x1 PNG whose bytes are different every time (a random comment is inside it). Pass `width`/`height` to claim another size in the header. */
export function uniquePng(width = 1, height = 1): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('tEXt', Buffer.from(`Comment\0${randomUUID()}`, 'latin1')),
    pngChunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 0, 0]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
/** A valid plate that nobody else has: three letters, three digits, two letters (ABC123XY). */
export const uniquePlate = () => `${letters(3)}${digits(3)}${letters(2)}`;
/** Eleven digits, never ending in 000 or 999, which the stand-in NIN check treats as "pending" and "not found". */
export const uniqueNin = (ending = '12') => `${digits(11 - ending.length)}${ending}`;
export const uniqueLasdri = () => `LAS-${digits(8)}`;
export const uniqueLicence = () => `LIC${digits(8)}`;
