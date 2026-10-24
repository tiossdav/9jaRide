import { bootApp, uniquePlate } from '../testing/harness.testing';
import { MessagesService } from './messages.service';

// Real Postgres; texts and emails are captured by stand-ins in the test harness, never sent.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;
const phone = () => `+23480${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

suite('reminders to drivers who have not sent their application', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ otpMode: 'live' }); }, 60_000);
  afterAll(async () => { await setDays(true, [1, 3, 7]); await h.close(); });
  // The test database keeps every driver earlier runs signed up. A run handles the 200 longest-waiting, so move those out of the window first.
  const clearBacklog = () => h.pool.query(`UPDATE users SET created_at = now() - interval '90 days' WHERE role = 'driver' AND created_at > now() - interval '60 days' AND NOT EXISTS (SELECT 1 FROM driver_applications a WHERE a.driver_id = users.id)`);
  beforeEach(async () => { await clearBacklog(); await setDays(true, [1, 3, 7]); h.texts.length = 0; h.emails.length = 0; Object.assign(h.channels, { sms: true, email: true, failSms: false, failEmail: false }); });

  const setDays = async (enabled: boolean, afterDays: number[]) => {
    const admin = await h.staff('admin');
    await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled, afterDays }).expect(200);
  };

  async function signUp(role: 'rider' | 'driver', fullName: string, email?: string) {
    const p = phone();
    await h.http().post('/auth/otp/request').set('X-Forwarded-For', h.freshIp()).send({ phone: p }).expect(200);
    const code = h.sent.filter((s) => s.phone === p).at(-1)!.code;
    const ticket = (await h.http().post('/auth/otp/verify').send({ phone: p, code }).expect(422)).body.registrationTicket as string;
    const res = await h.http().post('/auth/register').send({ registrationTicket: ticket, role, fullName, ...(email ? { email } : {}) }).expect(200);
    return { p, token: res.body.accessToken as string };
  }
  const age = (p: string, hours: number) => h.pool.query(`UPDATE users SET created_at = now() - make_interval(hours => $2) WHERE phone = $1`, [p, hours]);
  const run = () => h.app.get(MessagesService).remindIncomplete();
  const mine = (p: string) => h.texts.filter((t) => t.phone === p);

  it('waits a day, then reminds by text, email and Inbox; again at three days and at a week; then stops', async () => {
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

    await age(d.p, 73); await run();
    await age(d.p, 169); await run();
    expect(mine(d.p)).toHaveLength(3);
    await run();
    expect(mine(d.p)).toHaveLength(3); // three and no more
    const inbox = (await h.http().get('/me/messages').set(h.auth(d.token)).expect(200)).body.items as { kind: string }[];
    expect(inbox.filter((m) => m.kind === 'reminder')).toHaveLength(3);
  });

  it('never reminds a rider, a suspended driver, someone who sent an application, or an old abandoned sign-up', async () => {
    const rider = await signUp('rider', 'Rita Eze'); await age(rider.p, 30);
    const sent = await signUp('driver', 'Segun Bello'); await age(sent.p, 30);
    const body = { vehicle: { category: 'comfort', make: 'Toyota', colour: 'Black', plate: uniquePlate() }, agreement: h.agreement('own'), personal: h.personal(), documents: await h.ownerDocs(sent.token) };
    await h.http().post('/driver/application').set(h.auth(sent.token)).send(body).expect(200);
    const off = await signUp('driver', 'Tunde Ade'); await age(off.p, 30);
    await h.pool.query(`UPDATE users SET status = 'suspended' WHERE phone = $1`, [off.p]);
    const old = await signUp('driver', 'Uche Obi'); await age(old.p, 24 * 30);
    h.texts.length = 0;
    await run();
    for (const who of [rider, sent, off, old]) expect(mine(who.p)).toHaveLength(0);
  });

  it('staff choose the days: only an admin can, bad choices are refused, and the chosen days are the ones used', async () => {
    const admin = await h.staff('admin');
    const support = await h.staff('support');
    await h.http().get('/admin/reminders').set(h.auth(support.token)).expect(403);
    await h.http().put('/admin/reminders').set(h.auth(support.token)).send({ enabled: true, afterDays: [1] }).expect(403);
    for (const bad of [[], [0], [61], [3, 3], [5, 2], [1, 2, 3, 4], [1.5], ['2']]) {
      await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled: true, afterDays: bad }).expect(400);
    }
    await h.http().put('/admin/reminders').set(h.auth(admin.token)).send({ enabled: 'yes', afterDays: [1] }).expect(400);
    expect((await h.http().get('/admin/reminders').set(h.auth(admin.token)).expect(200)).body).toEqual({ enabled: true, afterDays: [1, 3, 7] });

    await setDays(true, [2, 5]);
    expect((await h.http().get('/admin/reminders').set(h.auth(admin.token)).expect(200)).body).toEqual({ enabled: true, afterDays: [2, 5] });
    const d = await signUp('driver', 'Wale Ola');
    h.texts.length = 0;
    await age(d.p, 30); await run();
    expect(mine(d.p)).toHaveLength(0); // a day and a bit: the first one is due on day 2
    await age(d.p, 50); await run();
    expect(mine(d.p)).toHaveLength(1);
    await age(d.p, 130); await run();
    expect(mine(d.p)).toHaveLength(2);
    await age(d.p, 24 * 20); await run();
    expect(mine(d.p)).toHaveLength(2); // two were chosen: no third, and past the last day plus a week nothing more

    await setDays(false, [2, 5]);
    const e = await signUp('driver', 'Yemi Ola'); await age(e.p, 60);
    h.texts.length = 0; await run();
    expect(mine(e.p)).toHaveLength(0); // switched off
  });
});
