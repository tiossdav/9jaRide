/**
 * A load test of the whole trip journey through the same HTTP calls the apps make, against a RUNNING server and its own database (never production).
 *
 *   1. provision: N riders and N drivers sign up, the drivers apply (6 documents each) and a support account approves them.
 *   2. run:       every driver goes online and pings its position every 4 s and waits for an offer (the 20-second long poll the app uses); every rider books a cash trip, polls
 *                 it every 5 s (10 s once the driver has arrived), and when it ends rates it and books the next. Each trip lasts DRIVE seconds in transit.
 *
 * It reports, per call, how many were made and how long they took (p50, p95, p99), how many failed, how many trips were really in progress at once, how long a rider
 * waited for a driver, and how busy the API process, Postgres and the load generator itself were. Read docs/LOAD_TEST.md before trusting a number.
 *
 *   npx ts-node scripts/load-test.ts provision      (once; saves the people to STATE_FILE)
 *   N=1000 npx ts-node scripts/load-test.ts run
 *
 * Environment: BASE (default http://localhost:3400), DATABASE_URL (the server's database), N, RAMP (s, default 30), HOLD (s at full load, default 120), DRIVE (s, default 40),
 * STATE_FILE, API_PID (to report that process's CPU and memory), CONCURRENCY (provisioning, default 25).
 * The server must run with OTP_MODE=test RATE_LIMIT=off TRIP_METRIC_LIMITS=off FARE_HOLD_MULTIPLIER=0 TRUST_PROXY=1 OTP_COOLDOWN_SECONDS=0 and a long ACCESS_TOKEN_SECONDS (the same switches the integration tests use).
 */
import 'dotenv/config';
import { execFileSync, execSync } from 'child_process';
import { randomUUID } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import http from 'http';
import { Pool } from 'pg';
import { deflateSync } from 'zlib';
import { RECORDING_POLICY_VERSION } from '../src/recordings/recordings.policy';

const BASE = new URL(process.env.BASE ?? 'http://localhost:3400');
const N = Number(process.env.N ?? 100);
const RAMP = Number(process.env.RAMP ?? 30);
const HOLD = Number(process.env.HOLD ?? 120);
const DRIVE = Number(process.env.DRIVE ?? 40);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 25);
const STATE = process.env.STATE_FILE ?? '/tmp/9jaride-load-actors.json';
const REPORT = process.env.REPORT_FILE ?? '/tmp/9jaride-load-report.json';
const mode = process.argv[2] ?? 'run';

// ------------------------------------------------------------------------------------------------ calls
const agent = new http.Agent({ keepAlive: true, maxSockets: 6000 });
type Res = { status: number; body: any; ms: number };
interface Stat { n: number; fail: number; rejected: number; lat: number[] }
const stats = new Map<string, Stat>();
let recording = false;
const note = (label: string, status: number, ms: number) => {
  if (!recording) return;
  const s = stats.get(label) ?? { n: 0, fail: 0, rejected: 0, lat: [] };
  s.n++; s.lat.push(ms);
  if (status === 0 || status >= 500) s.fail++; else if (status >= 400) s.rejected++;
  stats.set(label, s);
};

function call(label: string, method: string, path: string, o: { token?: string; json?: unknown; file?: { fields: Record<string, string>; bytes: Buffer }; headers?: Record<string, string> } = {}): Promise<Res> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    let payload: Buffer | undefined;
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    if (o.json !== undefined) { payload = Buffer.from(JSON.stringify(o.json)); headers['Content-Type'] = 'application/json'; }
    if (o.file) {
      const boundary = `----load${randomUUID()}`;
      const parts: Buffer[] = Object.entries(o.file.fields).map(([k, v]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="proof.png"\r\nContent-Type: image/png\r\n\r\n`), o.file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`));
      payload = Buffer.concat(parts); headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
    }
    if (payload) headers['Content-Length'] = String(payload.length);
    const req = http.request({ agent, host: BASE.hostname, port: BASE.port, method, path, headers, timeout: 70_000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const ms = performance.now() - t0;
        let body: any = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString() || 'null'); } catch { /* not JSON */ }
        note(label, res.statusCode ?? 0, ms);
        resolve({ status: res.statusCode ?? 0, body, ms });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => { const ms = performance.now() - t0; note(label, 0, ms); resolve({ status: 0, body: null, ms }); });
    if (payload) req.write(payload);
    req.end();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function pooled<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } }));
}
const pct = (a: number[], p: number) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))] : 0);

// ------------------------------------------------------------------------------------------------ people
interface Actor { id: string; token: string; cell: number }
interface State { riders: Actor[]; drivers: Actor[] }

const digits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
function crc32(buf: Buffer): number { let c = 0xffffffff; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; }
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body)); return Buffer.concat([l, body, c]); };
function uniquePng(): Buffer {
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('tEXt', Buffer.from(`Comment\0${randomUUID()}`, 'latin1')), chunk('IDAT', deflateSync(Buffer.from([0, 0, 0, 0, 0]))), chunk('IEND', Buffer.alloc(0))]);
}

async function signUp(role: 'rider' | 'driver', name: string): Promise<{ id: string; token: string; phone: string } | null> {
  const phone = `+23480${digits(8)}`;
  // the sign-in code service limits requests per source address even with RATE_LIMIT=off; the server must run with TRUST_PROXY=1, as the integration tests do
  const ip = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  if ((await call('', 'POST', '/auth/otp/request', { json: { phone, purpose: 'signup' }, headers: { 'X-Forwarded-For': ip } })).status !== 200) return null;
  const v = await call('', 'POST', '/auth/otp/verify', { json: { phone, code: '0000' } });
  const ticket = v.body?.registrationTicket;
  if (!ticket) return null;
  const done = await call('', 'POST', '/auth/register', { json: { registrationTicket: ticket, role, fullName: name } });
  if (done.status !== 200) return null;
  const token = done.body.accessToken as string;
  const me = await call('', 'GET', '/me', { token });
  return me.body?.id ? { id: me.body.id, token, phone } : null;
}

const CELLS = 32; // drivers and riders are spread over a 32 x 32 grid of 600 m squares, so trips do not all queue for the same few drivers
const cellOf = (i: number) => ({ lat: 6.5244 + (i % CELLS) * 0.0055, lng: 3.3792 + Math.floor(i / CELLS) * 0.0055 });

async function provision(pool: Pool) {
  const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { riders: [], drivers: [] };
  const save = () => writeFileSync(STATE, JSON.stringify(state));
  // a support account, made the way real staff are, to approve the drivers
  const email = `load-support-${Date.now()}@example.test`;
  execFileSync('npx', ['ts-node', 'scripts/create-staff.ts', email, 'Load Support', 'support'], { env: { ...process.env, STAFF_PASSWORD: 'load-test-password-1234' }, stdio: 'pipe' });
  const staff = await call('', 'POST', '/auth/staff/login', { json: { email, password: 'load-test-password-1234' } });
  const staffToken = staff.body?.accessToken as string;
  if (!staffToken) throw new Error('could not sign the support account in');

  const t0 = Date.now();
  const needRiders = Array.from({ length: Math.max(0, N - state.riders.length) }, (_, k) => state.riders.length + k);
  await pooled(needRiders, CONCURRENCY, async (i) => {
    const r = await signUp('rider', `Load Rider ${i}`);
    if (r) { state.riders[i] = { id: r.id, token: r.token, cell: i }; }
  });
  state.riders = state.riders.filter(Boolean); save();
  console.log(`riders: ${state.riders.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

  const t1 = Date.now();
  const needDrivers = Array.from({ length: Math.max(0, N - state.drivers.length) }, (_, k) => state.drivers.length + k);
  const future = new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10);
  let failed = 0;
  await pooled(needDrivers, CONCURRENCY, async (i) => {
    try {
      const d = await signUp('driver', `Load Driver ${i}`);
      if (!d) throw new Error('sign-up');
      await pool.query(`INSERT INTO verified_emails (user_id, email) VALUES ($1, 'load@example.com') ON CONFLICT (user_id) DO NOTHING`, [d.id]);
      const up = async () => { const r = await call('', 'POST', '/files', { token: d.token, file: { fields: {}, bytes: uniquePng() } }); if (r.status !== 201) throw new Error('upload'); return r.body.id as string; };
      const documents = [
        { kind: 'selfie', fileId: await up() }, { kind: 'drivers_licence', fileId: await up(), number: `LIC${digits(8)}`, expiresOn: future }, { kind: 'nin', fileId: await up() },
        { kind: 'lassdri', fileId: await up() }, { kind: 'vehicle_photo', fileId: await up() }, { kind: 'insurance', fileId: await up(), number: 'POL-1', expiresOn: future },
      ];
      const sub = await call('', 'POST', '/driver/application', { token: d.token, json: {
        arrangement: 'own', vehicle: { category: 'regular', make: 'Toyota', colour: 'Black', plate: `${letters(3)}${digits(3)}${letters(2)}` }, agreement: { accepted: true, fullyPaid: true },
        personal: { email: 'load@example.com', contactPreference: 'whatsapp', dateOfBirth: '1990-05-15', nin: `${digits(9)}12`, lassdri: `LAS-${digits(8)}`, address: '12 Marina Road, Lagos', nextOfKin: { name: 'Ngozi Test', phone: '08031230000', relationship: 'Sister', address: '4 Allen Avenue, Ikeja' } },
        documents } });
      if (sub.status !== 200) throw new Error(`application ${sub.status} ${JSON.stringify(sub.body).slice(0, 120)}`);
      if ((await call('', 'POST', `/admin/driver-applications/${sub.body.id}/approve`, { token: staffToken })).status !== 204) throw new Error('approve');
      if ((await call('', 'POST', '/driver/recording/consent', { token: d.token, json: { version: RECORDING_POLICY_VERSION } })).status !== 200) throw new Error('consent');
      state.drivers[i] = { id: d.id, token: d.token, cell: i };
    } catch (e) { failed++; if (failed <= 3) console.log('driver setup failed:', (e as Error).message); }
  });
  state.drivers = state.drivers.filter(Boolean); save();
  console.log(`drivers: ${state.drivers.length} approved (${((Date.now() - t1) / 1000).toFixed(0)} s), ${failed} failed`);
}

// ------------------------------------------------------------------------------------------------ the run
const counters = { booked: 0, completed: 0, noDriver: 0, timedOut: 0, errors: 0, offers: 0 };
const assignWait: number[] = [];
let stop = false;
const TERMINAL = (s: string) => s === 'TRIP_COMPLETED' || s.startsWith('CANCELLED') || s.includes('NO_DRIVER') || s.includes('EXPIRED');

async function rider(a: Actor, startAt: number, deadline: number) {
  await sleep(Math.max(0, startAt - Date.now()));
  const c = cellOf(a.cell);
  while (!stop && Date.now() < deadline) {
    const pickup = { lat: c.lat + (Math.random() - 0.5) * 0.001, lng: c.lng + (Math.random() - 0.5) * 0.001 };
    const dropoff = { lat: pickup.lat - 0.06, lng: pickup.lng + 0.02 };
    const q = await call('rider: quote', 'POST', '/rides/quote', { token: a.token, json: { category: 'regular', distanceM: 6000, durationS: 900 } });
    if (!q.body?.quoteId) { counters.errors++; await sleep(5000); continue; }
    const booked = await call('rider: book', 'POST', '/rides', { token: a.token, headers: { 'Idempotency-Key': `load-${randomUUID()}` }, json: { quoteId: q.body.quoteId, category: 'regular', paymentMethod: 'cash', pickup, dropoff, pickupAddress: 'Marina', dropoffAddress: 'Lekki' } });
    const rideId = booked.body?.id ?? booked.body?.rideId;
    if (!rideId) { counters.errors++; await sleep(5000); continue; }
    counters.booked++;
    const t0 = Date.now(); let assigned = false; let last = '';
    const giveUp = Date.now() + (DRIVE + 150) * 1000;
    while (!stop && Date.now() < giveUp) {
      await sleep(last === 'DRIVER_ARRIVED' ? 10_000 : 5_000);
      const r = await call('rider: poll trip', 'GET', `/rides/${rideId}`, { token: a.token });
      last = r.body?.status ?? last;
      if (!assigned && last && last !== 'SEARCHING_DRIVER' && !TERMINAL(last)) { assigned = true; assignWait.push(Date.now() - t0); }
      if (last && TERMINAL(last)) break;
    }
    if (last === 'TRIP_COMPLETED') { counters.completed++; await call('rider: rate', 'POST', `/rides/${rideId}/rating`, { token: a.token, json: { stars: 5, tags: ['Polite'] } }); }
    else if (last && TERMINAL(last)) counters.noDriver++;
    else if (!stop) counters.timedOut++;
    await sleep(3000 + Math.random() * 7000);
  }
}

async function driver(a: Actor, startAt: number) {
  await sleep(Math.max(0, startAt - Date.now()));
  const c = cellOf(a.cell);
  const ping = () => call('driver: send position', 'POST', '/driver/location', { token: a.token, json: { lat: c.lat + (Math.random() - 0.5) * 0.0006, lng: c.lng + (Math.random() - 0.5) * 0.0006, accuracyM: 8 } });
  await ping();
  const timer = setInterval(() => { if (!stop) void ping(); }, 4000);
  while (!stop) {
    const o = await call('driver: wait for offer', 'GET', '/driver/offer?wait=20', { token: a.token });
    const rideId = o.body?.offer?.rideId;
    if (!rideId) { if (o.status !== 200) await sleep(3000); continue; }
    counters.offers++;
    if ((await call('driver: accept', 'POST', `/driver/rides/${rideId}/accept`, { token: a.token })).status !== 200) continue;
    await sleep(2000); await call('driver: arrive', 'POST', `/driver/rides/${rideId}/arrive`, { token: a.token });
    await sleep(2000); await call('driver: start trip', 'POST', `/driver/rides/${rideId}/start`, { token: a.token });
    await sleep(DRIVE * 1000);
    await call('driver: finish trip', 'POST', `/driver/rides/${rideId}/complete`, { token: a.token, json: { distanceM: 6000, durationS: 900, waitingS: 0 } });
  }
  clearInterval(timer);
}

interface Sample { t: number; apiCpu: number; apiRssMb: number; pgCpu: number; dbActive: number; trips: number; lagMs: number }
async function sampler(pool: Pool, samples: Sample[]) {
  let last = performance.now();
  const lagTimer = setInterval(() => { const now = performance.now(); lagMax = Math.max(lagMax, now - last - 100); last = now; }, 100);
  let lagMax = 0;
  while (!stop) {
    await sleep(5000);
    let apiCpu = 0, apiRssMb = 0;
    try { if (process.env.API_PID) { const [c, r] = execSync(`ps -o %cpu=,rss= -p ${process.env.API_PID}`).toString().trim().split(/\s+/).map(Number); apiCpu = c; apiRssMb = r / 1024; } } catch { /* the process is gone */ }
    let pgCpu = 0;
    try { pgCpu = execSync(`ps -A -o %cpu=,comm= | grep -i postgres | awk '{s+=$1} END {print s+0}'`).toString().trim() as unknown as number; pgCpu = Number(pgCpu); } catch { /* none */ }
    let dbActive = 0, trips = 0;
    try {
      dbActive = Number((await pool.query(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state <> 'idle' AND pid <> pg_backend_pid()`)).rows[0].count);
      trips = Number((await pool.query(`SELECT count(*) FROM rides WHERE status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVED','IN_TRANSIT')`)).rows[0].count);
    } catch { /* busy */ }
    samples.push({ t: Date.now(), apiCpu, apiRssMb, pgCpu, dbActive, trips, lagMs: lagMax }); lagMax = 0;
  }
  clearInterval(lagTimer);
}

async function run(pool: Pool) {
  const state: State = JSON.parse(readFileSync(STATE, 'utf8'));
  const riders = state.riders.slice(0, N), drivers = state.drivers.slice(0, N);
  if (riders.length < N || drivers.length < N) throw new Error(`only ${riders.length} riders and ${drivers.length} drivers are provisioned; run "provision" with N=${N} first`);
  const t0 = Date.now(); const full = t0 + RAMP * 1000; const deadline = full + HOLD * 1000;
  console.log(`running: ${N} riders and ${N} drivers, ramp ${RAMP} s, then ${HOLD} s at full load, each trip ${DRIVE} s in transit`);
  const samples: Sample[] = [];
  recording = false;
  const people = [
    ...drivers.map((d, i) => driver(d, t0 + (RAMP * 400 * i) / N)),
    ...riders.map((r, i) => rider(r, t0 + 10_000 + (RAMP * 1000 * i) / N, deadline)),
  ];
  const watch = sampler(pool, samples);
  await sleep(RAMP * 1000); recording = true; const measuredFrom = Date.now(); // numbers count only from full load on
  await sleep(HOLD * 1000);
  recording = false; stop = true;
  await Promise.race([Promise.all(people), sleep(30_000)]);
  await watch;

  // ---- report
  const secs = (Date.now() - measuredFrom) / 1000 - 30 < 1 ? HOLD : HOLD;
  const rows = [...stats.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, s]) => ({ call: k, count: s.n, perSecond: +(s.n / secs).toFixed(1), failed: s.fail, rejected: s.rejected, p50: Math.round(pct(s.lat, 50)), p95: Math.round(pct(s.lat, 95)), p99: Math.round(pct(s.lat, 99)), max: Math.round(Math.max(...s.lat)) }));
  console.table(rows);
  const steady = samples.filter((s) => s.t >= measuredFrom);
  const avg = (f: (s: Sample) => number) => (steady.length ? steady.reduce((a, s) => a + f(s), 0) / steady.length : 0);
  const max = (f: (s: Sample) => number) => steady.reduce((a, s) => Math.max(a, f(s)), 0);
  const total = rows.reduce((a, r) => a + r.count, 0), failed = rows.reduce((a, r) => a + r.failed, 0);
  const summary = {
    N, rampSeconds: RAMP, fullLoadSeconds: HOLD, tripSeconds: DRIVE,
    tripsInProgress: { avg: +avg((s) => s.trips).toFixed(0), max: max((s) => s.trips) },
    trips: { ...counters },
    waitForDriverSeconds: { p50: +(pct(assignWait, 50) / 1000).toFixed(1), p95: +(pct(assignWait, 95) / 1000).toFixed(1), samples: assignWait.length },
    requests: { total, perSecond: +(total / secs).toFixed(0), failed, failedPercent: +((100 * failed) / Math.max(1, total)).toFixed(2) },
    apiProcess: { cpuAvgPercent: +avg((s) => s.apiCpu).toFixed(0), cpuMaxPercent: +max((s) => s.apiCpu).toFixed(0), memoryMaxMb: +max((s) => s.apiRssMb).toFixed(0) },
    postgres: { cpuAvgPercent: +avg((s) => s.pgCpu).toFixed(0), cpuMaxPercent: +max((s) => s.pgCpu).toFixed(0), activeConnectionsAvg: +avg((s) => s.dbActive).toFixed(1), activeConnectionsMax: max((s) => s.dbActive) },
    loadGeneratorEventLoopStallMaxMs: Math.round(max((s) => s.lagMs)),
  };
  console.log(JSON.stringify(summary, null, 2));
  writeFileSync(REPORT, JSON.stringify({ summary, calls: rows }, null, 2));
  console.log(`report: ${REPORT}`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (the SERVER\'s database; this script reads and sets up people in it)');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
  try {
    const health = await call('', 'GET', '/health');
    if (health.status !== 200) throw new Error(`the server is not answering at ${BASE.href}`);
    if (mode === 'provision') await provision(pool); else await run(pool);
  } finally { await pool.end(); agent.destroy(); }
}
main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
