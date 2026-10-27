import { bootApp, uniquePlate } from '../testing/harness.testing';
import { MessagesService } from './messages.service';

// Real Postgres; texts and emails are captured by stand-ins in the test harness, never sent.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const phone = () => `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const LONG_AGO = '2000-01-01T00:00:00.000Z';

suite('reminders to drivers who have not sent their application', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { process.env.REMINDER_MAX_AGE_DAYS = '60'; h = await bootApp({ otpMode: 'live' }); }, 60_000);
  afterAll(async () => { delete process.env.REMINDER_MAX_AGE_DAYS; await setDays(true, [1, 3, 7]); await setGoLive(LONG_AGO); await h.close(); });
  // The test database keeps every driver earlier runs signed up. A run handles the 200 longest-waiting, so move those past the age limit set above first.
  const clearBacklog = () => h.pool.query(`UPDATE users SET created_at = now() - interval '90 days' WHERE role = 'driver' AND created_at > now() - interval '60 days' AND NOT EXISTS (SELECT 1 FROM driver_applications a WHERE a.driver_id = users.id)`);
  beforeEach(async () => {
    process.env.REMINDER_MAX_AGE_DAYS = '60';
    await clearBacklog(); await setDays(true, [1, 3, 7]); await setGoLive(LONG_AGO);
    h.texts.length = 0; h.emails.length = 0; Object.assign(h.channels, { sms: true, email: true, failSms: false, failEmail: false });
  });

  const setDays = async (enabled: boolean, afterDays: number[]) => {
    const admin = await h.staff('admin');
    await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled, afterDays }).expect(200);
  };
  /** When the schedule began; long ago, so a driver's own sign-up date is what counts, unless a test says otherwise. */
  const setGoLive = (iso: string | null) => h.pool.query(
    iso ? `UPDATE app_config SET value = jsonb_set(value, '{goLiveAt}', to_jsonb($1::text), true) WHERE key = 'driver_reminders'` : `UPDATE app_config SET value = value - 'goLiveAt' WHERE key = 'driver_reminders' AND $1::text IS NULL`, [iso]);

  async function signUp(role: 'rider' | 'driver', fullName: string, email?: string) {
    const p = phone();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: p }).expect(200);
    const code = h.sent.filter((s) => s.phone === p).at(-1)!.code;
    const ticket = (await h.http().post('/auth/otp/verify').send({ phone: p, code }).expect(422)).body.registrationTicket as string;
    const res = await h.http().post('/auth/register').send({ registrationTicket: ticket, role, fullName, ...(email ? { email } : {}) }).expect(200);
    return { p, token: res.body.accessToken as string };
  }
  const age = (p: string, hours: number) => h.pool.query(`UPDATE users SET created_at = now() - make_interval(hours => $2) WHERE phone = $1`, [p, hours]);
  /** A reminder is never made within 20 hours of the one before; the tests move the clock instead of waiting. */
  const spaceOut = (p: string) => h.pool.query(`UPDATE user_messages SET created_at = created_at - interval '3 days' WHERE kind = 'reminder' AND user_id = (SELECT id FROM users WHERE phone = $1)`, [p]);
  const run = () => h.app.get(MessagesService).remindIncomplete();
  const mine = (p: string) => h.texts.filter((t) => t.phone === p);

  it('waits a day, then reminds by text, email and Inbox; again at three days and at a week; then every week until eight weeks; then stops', async () => {
    const mail = `sade${Date.now()}@example.com`; // unique, since earlier runs leave drivers behind in a shared test database
    const d = await signUp('driver', 'Sade Ola', mail);
    h.texts.length = 0; h.emails.length = 0; // the sign-up welcome
    await run();
    expect(mine(d.p)).toHaveLength(0); // too soon

    await age(d.p, 25);
    await run();
    expect(mine(d.p)).toHaveLength(1);
    expect(mine(d.p)[0].text).toContain('Sade');
    expect(h.emails.filter((e) => e.to === mail)).toHaveLength(1);
    await run();
    expect(mine(d.p)).toHaveLength(1); // a repeated run sends nothing twice

    await spaceOut(d.p); await age(d.p, 73); await run();
    await spaceOut(d.p); await age(d.p, 169); await run();
    expect(mine(d.p)).toHaveLength(3);
    // each of the first three has its own wording: friendly after a day, encouraging after three, firmer after a week
    const first = h.emails.filter((e) => e.to === mail);
    expect(first).toHaveLength(3);
    expect(first[0].message).toContain('this is a gentle reminder');
    expect(first[1].message).toContain('It has been a few days');
    expect(first[2].message).toContain('It has been a week');

    // then one a week, by email and Inbox only (the driver has an address), on days 14, 21, 28, 35, 42, 49 and 56
    for (const day of [14, 21, 28, 35, 42, 49, 56]) {
      await spaceOut(d.p); await age(d.p, 24 * day + 1); await run();
    }
    const all = h.emails.filter((e) => e.to === mail);
    expect(all).toHaveLength(10);
    expect(all[3].message).toContain('We are checking in on you');
    expect(all[9].message).toBe(all[3].message); // the weekly wording repeats
    expect(mine(d.p)).toHaveLength(3); // no more texts after the first three
    await spaceOut(d.p); await age(d.p, 24 * 59); await run(); // eight weeks are over: nothing more, however long they wait
    expect(h.emails.filter((e) => e.to === mail)).toHaveLength(10);
    const inbox = (await h.http().get('/me/messages').set(h.auth(d.token)).expect(200)).body.items as { kind: string }[];
    expect(inbox.filter((m) => m.kind === 'reminder')).toHaveLength(10);
  });

  it('sends a weekly reminder by text to a driver who has no email address, so nobody is skipped', async () => {
    const d = await signUp('driver', 'Bayo Ade'); // no address
    await age(d.p, 24 * 15); // due: day 1, 3, 7 and 14 have passed
    h.texts.length = 0; h.emails.length = 0;
    for (let i = 0; i < 4; i++) { await run(); await spaceOut(d.p); }
    expect(mine(d.p)).toHaveLength(4); // three by text as usual, and the weekly one by text since there is no address
    expect(h.emails).toHaveLength(0);
  });

  it('never sends more than one in a day, even when several are due, so a job that was off does not pile them on', async () => {
    const d = await signUp('driver', 'Kemi Eze'); await age(d.p, 24 * 20);
    h.texts.length = 0;
    await run(); await run(); await run();
    expect(mine(d.p)).toHaveLength(1);
    await spaceOut(d.p); await run();
    expect(mine(d.p)).toHaveLength(2);
  });

  it('starts everyone\'s clock when the schedule began: those who signed up before it are reminded a day after, not all at once', async () => {
    const d = await signUp('driver', 'Femi Ola'); await age(d.p, 24 * 40);
    await setGoLive(new Date().toISOString());
    h.texts.length = 0;
    await run();
    expect(mine(d.p)).toHaveLength(0); // signed up long ago, but the clock only just started
    await setGoLive(new Date(Date.now() - 25 * 3600_000).toISOString());
    await run();
    expect(mine(d.p)).toHaveLength(1);
    await setGoLive(null);
    await run();
    expect((await h.http().get('/admin/reminders').set(h.auth((await h.staff('admin')).token)).expect(200)).body.goLiveAt).toEqual(expect.any(String)); // the first run set it
  });

  it('includes sign-ups of any age unless a limit is set', async () => {
    const d = await signUp('driver', 'Ola Bode'); await age(d.p, 24 * 400); // older than everything else in the database, so it comes first
    delete process.env.REMINDER_MAX_AGE_DAYS;
    h.texts.length = 0;
    await run();
    expect(mine(d.p)).toHaveLength(1);
    process.env.REMINDER_MAX_AGE_DAYS = '60';
    const e = await signUp('driver', 'Tayo Bode'); await age(e.p, 24 * 400);
    h.texts.length = 0; await run();
    expect(mine(e.p)).toHaveLength(0); // with a limit of 60 days, a 400-day-old sign-up is left out
  });

  it('never reminds a rider, a suspended driver, someone who sent an application, or (with the age limit) a very old abandoned sign-up', async () => {
    const rider = await signUp('rider', 'Rita Eze'); await age(rider.p, 30);
    const sent = await signUp('driver', 'Segun Bello'); await age(sent.p, 30);
    const body = { vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(sent.token) };
    await h.http().post('/driver/application').set(h.auth(sent.token)).send(body).expect(200);
    const off = await signUp('driver', 'Tunde Ade'); await age(off.p, 30);
    await h.pool.query(`UPDATE users SET status = 'suspended' WHERE phone = $1`, [off.p]);
    const old = await signUp('driver', 'Uche Obi'); await age(old.p, 24 * 90);
    h.texts.length = 0;
    await run();
    for (const who of [rider, sent, off, old]) expect(mine(who.p)).toHaveLength(0);
  });

  it('staff choose the days: only an admin can, bad choices are refused, and the chosen days, then the weekly ones, are the ones used', async () => {
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    await h.http().get('/admin/reminders').set(h.auth(support.token)).expect(403);
    await h.http().put('/admin/reminders').set(h.auth(support.token)).send({ enabled: true, afterDays: [1] }).expect(403);
    for (const bad of [[], [0], [61], [3, 3], [5, 2], [1, 2, 3, 4], [1.5], ['2']]) {
      await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled: true, afterDays: bad }).expect(400);
    }
    await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled: 'yes', afterDays: [1] }).expect(400);
    expect((await h.http().get('/admin/reminders').set(h.auth(admin.token)).expect(200)).body).toMatchObject({ enabled: true, afterDays: [1, 3, 7] });

    await setDays(true, [2, 5]);
    expect((await h.http().get('/admin/reminders').set(h.auth(admin.token)).expect(200)).body).toMatchObject({ enabled: true, afterDays: [2, 5], goLiveAt: LONG_AGO }); // saving keeps the start
    const d = await signUp('driver', 'Wale Ola');
    h.texts.length = 0;
    await age(d.p, 30); await run();
    expect(mine(d.p)).toHaveLength(0); // a day and a bit: the first one is due on day 2
    await spaceOut(d.p); await age(d.p, 50); await run();
    expect(mine(d.p)).toHaveLength(1);
    await spaceOut(d.p); await age(d.p, 130); await run();
    expect(mine(d.p)).toHaveLength(2);
    await spaceOut(d.p); await age(d.p, 24 * 13); await run();
    expect(mine(d.p)).toHaveLength(3); // after the two chosen days, the weekly ones: the first on day 12 (a week after day 5)

    await setDays(false, [2, 5]);
    const e = await signUp('driver', 'Yemi Ola'); await age(e.p, 60);
    h.texts.length = 0; await run();
    expect(mine(e.p)).toHaveLength(0); // switched off
  });

  it('shows the admin who is waiting and when reminders go out, and sends any one of the four to the admin\'s own address to look at', async () => {
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    const d = await signUp('driver', 'Preview Pat', `pat${Date.now()}@example.com`);
    await h.http().get('/admin/reminders/preview').set(h.auth(support.token)).expect(403);
    const p = (await h.http().get('/admin/reminders/preview').set(h.auth(admin.token)).expect(200)).body;
    expect(p.days).toEqual([1, 3, 7, 14, 21, 28, 35, 42, 49, 56]);
    expect(p.stopAfterDays).toBe(56);
    expect(p.eligible).toBeGreaterThanOrEqual(1);
    expect(p.withEmail + p.withoutEmail).toBe(p.eligible);
    expect(d.p).toBeTruthy();

    h.emails.length = 0;
    await h.http().post('/admin/reminders/test').set(h.auth(support.token)).send({ stage: 1 }).expect(403);
    const sent = (await h.http().post('/admin/reminders/test').set(h.auth(admin.token)).send({ stage: 4 }).expect(200)).body;
    expect(sent).toMatchObject({ sentTo: admin.email, stage: 4 });
    expect(h.emails).toHaveLength(1);
    expect(h.emails[0]).toMatchObject({ to: admin.email, role: 'driver' });
    expect(h.emails[0].message).toContain('We are checking in on you');
    await h.http().post('/admin/reminders/test').set(h.auth(admin.token)).send({ stage: 9 }).expect(200); // out of range: the first one
    expect(h.emails[1].message).toContain('this is a gentle reminder');
    Object.assign(h.channels, { email: false });
    await h.http().post('/admin/reminders/test').set(h.auth(admin.token)).send({ stage: 1 }).expect(400); // mail not set up: said plainly
  });
});
