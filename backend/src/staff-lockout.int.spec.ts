import { bootApp } from './testing/harness.testing';

// A staff account is locked for 15 minutes after 5 wrong passwords. When the lock runs out they start again from zero: one typo must not lock them again.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('staff sign-in lock', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());
  const login = (email: string, password: string) => h.http().post('/auth/staff/login').send({ email, password });

  it('locks after five wrong passwords, and a single typo after the lock runs out does not lock again', async () => {
    const s = await h.staff('support');
    for (let i = 0; i < 5; i++) await login(s.email, 'wrong-password-1').expect(401);
    await login(s.email, s.password).expect(429); // locked, even with the right password
    await h.pool.query(`UPDATE staff_users SET locked_until = now() - interval '1 minute' WHERE id = $1`, [s.id]); // the 15 minutes pass
    await login(s.email, 'wrong-password-1').expect(401); // one typo: refused, not locked
    await login(s.email, s.password).expect(200); // and the right password works at once
    expect((await h.pool.query(`SELECT failed_logins FROM staff_users WHERE id = $1`, [s.id])).rows[0].failed_logins).toBe(0);
  });

  it('after the lock runs out it takes five more wrong passwords to lock again', async () => {
    const s = await h.staff('support');
    for (let i = 0; i < 5; i++) await login(s.email, 'wrong-password-1').expect(401);
    await h.pool.query(`UPDATE staff_users SET locked_until = now() - interval '1 minute' WHERE id = $1`, [s.id]);
    for (let i = 0; i < 4; i++) await login(s.email, 'wrong-password-1').expect(401);
    await login(s.email, 'wrong-password-1').expect(401); // the fifth since the lock ended: this one locks
    await login(s.email, s.password).expect(429);
  });
});
