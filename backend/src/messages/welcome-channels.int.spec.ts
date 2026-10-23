import { bootApp } from '../testing/harness.testing';
import { MessagesService } from './messages.service';

// Real Postgres; the texts, emails and code deliveries are captured by stand-ins in the test harness, never sent.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const phone = () => `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

suite('welcome messages by text and email', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ otpMode: 'live' }); }, 60_000);
  afterAll(() => h.close());
  beforeEach(() => { h.texts.length = 0; h.emails.length = 0; h.sent.length = 0; Object.assign(h.channels, { sms: true, email: true, failSms: false, failEmail: false }) });

  async function signUp(role: 'rider' | 'driver', fullName: string, email?: string) {
    const p = phone();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: p }).expect(200);
    const code = h.sent.filter((s) => s.phone === p).at(-1)!.code;
    const ticket = (await h.http().post('/auth/otp/verify').send({ phone: p, code }).expect(422)).body.registrationTicket as string;
    const res = await h.http().post('/auth/register').send({ registrationTicket: ticket, role, fullName, ...(email ? { email } : {}) }).expect(200);
    return { p, ticket, token: res.body.accessToken as string };
  }
  const deliveries = async (p: string) => (await h.pool.query(
    `SELECT d.channel, d.status, d.attempts, d.detail FROM message_deliveries d JOIN user_messages m ON m.id = d.message_id JOIN users u ON u.id = m.user_id WHERE u.phone = $1 ORDER BY d.channel`, [p])).rows;

  it('texts every new person, and emails those who gave an address, each once, with their first name filled in', async () => {
    const a = await signUp('rider', 'ada obi', 'Ada@Example.com');
    expect(h.texts).toHaveLength(1);
    expect(h.texts[0].phone).toBe(a.p);
    expect(h.texts[0].text).toContain('Ada');
    expect(h.emails).toHaveLength(1);
    expect(h.emails[0]).toMatchObject({ to: 'ada@example.com', subject: 'Welcome to 9jaRide', name: 'ada' }); // stored lower case
    expect(h.emails[0].message).toContain('Ada');
    expect((await deliveries(a.p)).map((d) => [d.channel, d.status])).toEqual([['email', 'SENT'], ['sms', 'SENT']]);

    // a double tap, and signing in again, send nothing more
    await h.http().post('/auth/register').send({ registrationTicket: a.ticket, role: 'rider', fullName: 'ada obi', email: 'ada@example.com' }).expect(200);
    expect(h.texts).toHaveLength(1);
    expect(h.emails).toHaveLength(1);
  });

  it('only texts someone who gave no email, and a bad email address is refused before anything is created', async () => {
    const b = await signUp('rider', 'Bola Ade');
    expect(h.texts).toHaveLength(1);
    expect(h.emails).toHaveLength(0);
    expect((await deliveries(b.p)).map((d) => d.channel)).toEqual(['sms']);
    const p = phone();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: p }).expect(200);
    const ticket = (await h.http().post('/auth/otp/verify').send({ phone: p, code: h.sent.at(-1)!.code }).expect(422)).body.registrationTicket as string;
    await h.http().post('/auth/register').send({ registrationTicket: ticket, role: 'rider', fullName: 'No Mail', email: 'not-an-email' }).expect(400);
  });

  it('skips a channel that is not set up, writes nothing for it, and the in-app message is still there', async () => {
    Object.assign(h.channels, { sms: false, email: false });
    const c = await signUp('rider', 'Chika Eze', 'chika@example.com');
    expect(h.texts).toHaveLength(0);
    expect(h.emails).toHaveLength(0);
    expect(await deliveries(c.p)).toEqual([]);
    expect((await h.http().get('/me/messages').set(h.auth(c.token)).expect(200)).body.items).toHaveLength(1);
  });

  it('records a failure with its reason, then retries it after a few minutes, and it goes once', async () => {
    h.channels.failSms = true;
    const d = await signUp('rider', 'Dayo Bello');
    expect(await deliveries(d.p)).toEqual([{ channel: 'sms', status: 'FAILED', attempts: 1, detail: 'Termii: unavailable' }]);
    expect(h.texts).toHaveLength(0);

    const svc = h.app.get(MessagesService);
    expect(await svc.retryFailed()).toBe(0); // too soon: it waits five minutes
    h.channels.failSms = false;
    await h.pool.query(`UPDATE message_deliveries SET attempted_at = now() - interval '6 minutes' WHERE message_id IN (SELECT m.id FROM user_messages m JOIN users u ON u.id = m.user_id WHERE u.phone = $1)`, [d.p]);
    await svc.retryFailed();
    expect(h.texts.filter((t) => t.phone === d.p)).toHaveLength(1);
    expect(await deliveries(d.p)).toEqual([{ channel: 'sms', status: 'SENT', attempts: 2, detail: null }]);
    await svc.retryFailed();
    expect(h.texts.filter((t) => t.phone === d.p)).toHaveLength(1); // already sent: never again
  });

  it('stops retrying after three tries', async () => {
    h.channels.failSms = true;
    const e = await signUp('rider', 'Efe Okon');
    const svc = h.app.get(MessagesService);
    for (let i = 0; i < 4; i++) {
      await h.pool.query(`UPDATE message_deliveries SET attempted_at = now() - interval '6 minutes' WHERE message_id IN (SELECT m.id FROM user_messages m JOIN users u ON u.id = m.user_id WHERE u.phone = $1)`, [e.p]);
      await svc.retryFailed();
    }
    expect((await deliveries(e.p))[0]).toMatchObject({ status: 'FAILED', attempts: 3 });
  });

  it('emails a driver the welcome when their application gives an email address, once, and also keeps it on their account', async () => {
    const f = await h.login('driver', 'Femi Alabi');
    h.texts.length = 0; h.emails.length = 0;
    const docs = await h.ownerDocs(f.token);
    await h.verifyEmail(f.token, 'Femi@Example.com');
    await h.http().post('/driver/application').set(h.auth(f.token)).send({
      arrangement: 'own', vehicle: { category: 'regular', make: 'Honda', colour: 'Grey', plate: `ABC${Math.floor(100 + Math.random() * 899)}XY` },
      agreement: h.agreement('own'), personal: { ...h.personal(), email: 'Femi@Example.com' }, documents: docs,
    }).expect(200);
    await new Promise((r) => setTimeout(r, 600)); // long enough to see that nothing follows in the background
    const mine = () => h.emails.filter((m) => m.to === 'femi@example.com');
    expect(mine()).toHaveLength(1); // the welcome email goes out now that the address is known (the approval email is separate, and comes later)
    expect(mine()[0]).toMatchObject({ role: 'driver', subject: 'Welcome to 9jaRide Pro' });
    expect((await h.pool.query(`SELECT email FROM users WHERE id = $1`, [f.id])).rows[0].email).toBe('femi@example.com'); // the address is kept
    await h.app.get(MessagesService).emailKnown(f.id); // asking again sends nothing more
    expect(mine()).toHaveLength(1);
    // the notice and the in-app welcome are in their Inbox, as before
    const inbox = await h.http().get('/me/messages').set(h.auth(f.token)).expect(200);
    expect(inbox.body.items.map((m: { title: string }) => m.title)).toContain('We received your application');
    expect(inbox.body.items.map((m: { title: string }) => m.title)).toContain('Welcome to 9jaRide Pro');
  });

  const applyAs = async (name: string, email: string) => {
    const f = await h.login('driver', name);
    const docs = await h.ownerDocs(f.token);
    await h.verifyEmail(f.token, email);
    const plate = `ABC${Math.floor(100 + Math.random() * 899)}XY`;
    const sub = await h.http().post('/driver/application').set(h.auth(f.token)).send({
      arrangement: 'own', vehicle: { category: 'regular', make: 'Honda', colour: 'Grey', plate },
      agreement: h.agreement('own'), personal: { ...h.personal(), email }, documents: docs,
    }).expect(200);
    return { f, id: sub.body.id as string };
  };

  it('emails the driver a separate approval email once, when staff approve them, and a repeat sends nothing more', async () => {
    const { f, id } = await applyAs('Gbenga Ola', 'gbenga@example.com');
    await new Promise((r) => setTimeout(r, 400)); // the sign-up welcome goes out in the background
    const mine = () => h.emails.filter((m) => m.to === 'gbenga@example.com' && m.subject.includes('🚗')); // the approval email, not the welcome
    expect(h.emails.filter((m) => m.to === 'gbenga@example.com')).toHaveLength(1);
    expect(mine()).toHaveLength(0);
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${id}/approve`).set(h.auth(support.token)).expect(204);
    for (let i = 0; i < 50 && mine().length < 1; i++) await new Promise((r) => setTimeout(r, 100)); // it goes out in the background
    await new Promise((r) => setTimeout(r, 300));
    expect(mine()).toHaveLength(1);
    expect(mine()[0]).toMatchObject({ role: 'driver', subject: 'Welcome to 9jaRide Pro! 🚗', name: 'Gbenga' });
    expect(mine()[0].message).toContain('Congratulations, Gbenga!');
    expect(mine()[0].message).toContain('your driver account has been approved');
    await h.app.get(MessagesService).driverApproved(f.id); // a repeat changes nothing
    await h.http().post(`/admin/driver-applications/${id}/approve`).set(h.auth(support.token)).expect(409);
    expect(mine()).toHaveLength(1);
  });

  it('a driver who is asked for changes gets no approval email', async () => {
    const { id } = await applyAs('Hauwa Musa', 'hauwa@example.com');
    const support = await h.staff('support');
    await h.http().post(`/admin/driver-applications/${id}/request-changes`).set(h.auth(support.token)).send({ note: 'Please check your address', items: ['about_you'] }).expect(204);
    await new Promise((r) => setTimeout(r, 500));
    expect(h.emails.filter((m) => m.to === 'hauwa@example.com' && m.subject.includes('🚗'))).toHaveLength(0);
  });

  it('sends the welcome email to a rider and to a driver at registration, and nothing at sign-in or when a code is asked for again', async () => {
    const rider = await signUp('rider', 'ada obi', 'ada.rider@example.com');
    const driver = await signUp('driver', 'femi bello', 'femi.driver@example.com');
    const toRider = h.emails.filter((m) => m.to === 'ada.rider@example.com');
    const toDriver = h.emails.filter((m) => m.to === 'femi.driver@example.com');
    expect(toRider).toHaveLength(1);
    expect(toDriver).toHaveLength(1);
    expect(toDriver[0]).toMatchObject({ role: 'driver', subject: 'Welcome to 9jaRide Pro' });
    expect(toRider[0]).toMatchObject({ role: 'rider', subject: 'Welcome to 9jaRide', name: 'ada' });
    expect(h.texts.some((t) => t.phone === driver.p)).toBe(true); // and the driver's text at sign-up is unchanged

    // signing in again, asking for another code, and registering again with the same ticket send nothing more
    const before = h.emails.length;
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: rider.p }).expect(200);
    await h.http().post('/auth/otp/verify').send({ phone: rider.p, code: h.sent.filter((s) => s.phone === rider.p).at(-1)!.code }).expect(200);
    await h.http().post('/auth/register').send({ registrationTicket: rider.ticket, role: 'rider', fullName: 'ada obi', email: 'ada.rider@example.com' }).expect(200);
    expect(h.emails).toHaveLength(before);
    expect(h.emails.some((m) => /d{6}/.test(m.message))).toBe(false); // no sign-in code is ever in a welcome email
  });
});
