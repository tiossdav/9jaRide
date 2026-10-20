import { randomUUID } from 'crypto';
import { ApplicationDraftsService } from './application-drafts/application-drafts.service';
import { bootApp } from './testing/harness.testing';

// The saved-progress copy of the driver application form: owner-only, versioned so an older save cannot overwrite a newer one, safe to retry.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

suite('application drafts', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp({ otpMode: 'test' }); }, 60_000);
  afterAll(() => h.close());

  const save = (token: string, body: object) => h.http().put('/driver/application/draft').set(h.auth(token)).send(body);
  const read = (token: string) => h.http().get('/driver/application/draft').set(h.auth(token));
  const first = (extra: object = {}) => ({ data: { address: '1 Marina', kinName: 'Ada' }, step: 1, baseVersion: 0, saveId: randomUUID(), ...extra });

  it('needs a driver sign-in: nobody else, and nobody signed out', async () => {
    await h.http().get('/driver/application/draft').expect(401);
    const rider = await h.login('rider');
    await read(rider.token).expect(403);
    await save(rider.token, first()).expect(403);
  });

  it('saves, reads back, and counts versions', async () => {
    const d = await h.login('driver');
    expect((await read(d.token).expect(200)).body.draft).toBeNull();
    const one = await save(d.token, first()).expect(200);
    expect(one.body.draft).toMatchObject({ version: 1, step: 1, data: { address: '1 Marina', kinName: 'Ada' } });
    const two = await save(d.token, { data: { address: '2 Marina' }, step: 2, baseVersion: 1, saveId: randomUUID() }).expect(200);
    expect(two.body.draft).toMatchObject({ version: 2, step: 2, data: { address: '2 Marina' } });
    expect((await read(d.token)).body.draft).toMatchObject({ version: 2, data: { address: '2 Marina' } });
  });

  it('keeps one driver\'s draft away from another', async () => {
    const a = await h.login('driver');
    const b = await h.login('driver');
    await save(a.token, first({ data: { address: 'secret street' } })).expect(200);
    expect((await read(b.token)).body.draft).toBeNull();
  });

  it('refuses a save based on an old version and hands back the newer one, writing nothing', async () => {
    const d = await h.login('driver');
    await save(d.token, first()).expect(200);
    await save(d.token, { data: { address: 'from tab A' }, step: 1, baseVersion: 1, saveId: randomUUID() }).expect(200);
    const stale = await save(d.token, { data: { address: 'from tab B' }, step: 1, baseVersion: 1, saveId: randomUUID() }).expect(409);
    expect(stale.body).toMatchObject({ code: 'draft_conflict', current: { version: 2, data: { address: 'from tab A' } } });
    expect((await read(d.token)).body.draft.data.address).toBe('from tab A');
  });

  it('answers a repeated save with the first result instead of saving twice', async () => {
    const d = await h.login('driver');
    const body = first();
    const a = await save(d.token, body).expect(200);
    const b = await save(d.token, body).expect(200); // the answer was lost, so the app sends the same save again
    expect(b.body.draft.version).toBe(a.body.draft.version);
  });

  it('lets only one of two simultaneous saves win', async () => {
    const d = await h.login('driver');
    await save(d.token, first()).expect(200);
    const results = await Promise.all([1, 2, 3].map((n) => save(d.token, { data: { address: `try ${n}` }, step: 1, baseVersion: 1, saveId: randomUUID() })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('drops fields the form does not have and refuses wrong types', async () => {
    const d = await h.login('driver');
    const r = await save(d.token, first({ data: { address: 'x', role: 'admin', isAdmin: true, status: 'approved' } })).expect(200);
    expect(Object.keys(r.body.draft.data)).toEqual(['address']);
    await save(d.token, first({ baseVersion: 1, data: { address: 12 } })).expect(422);
    await save(d.token, first({ baseVersion: 1, data: { address: 'x'.repeat(301) } })).expect(422);
    await save(d.token, first({ baseVersion: 1, step: 'two' })).expect(422);
    await save(d.token, first({ baseVersion: 1, saveId: 'not-a-uuid' })).expect(422);
    await save(d.token, first({ baseVersion: 1, data: { address: 'y'.repeat(30_000) } })).expect(413);
  });

  it('accepts only files this driver uploaded', async () => {
    const mine = await h.login('driver');
    const other = await h.login('driver');
    const fileId = await h.upload(mine.token);
    const theirs = await h.upload(other.token);
    await save(mine.token, first({ data: { uploads: { selfie: { id: fileId, name: 'me.png' } } } })).expect(200);
    await save(mine.token, first({ baseVersion: 1, data: { uploads: { selfie: { id: theirs, name: 'x.png' } } } })).expect(422);
    await save(mine.token, first({ baseVersion: 1, data: { uploads: { passport: { id: fileId, name: 'x.png' } } } })).expect(422);
  });

  it('deletes on request, and a save based on a deleted draft is a conflict, not a silent restart', async () => {
    const d = await h.login('driver');
    await save(d.token, first()).expect(200);
    await h.http().delete('/driver/application/draft').set(h.auth(d.token)).expect(204);
    expect((await read(d.token)).body.draft).toBeNull();
    await save(d.token, first({ baseVersion: 1 })).expect(409);
    await save(d.token, first({ baseVersion: 0 })).expect(200);
  });

  it('is removed when the application is submitted, and not when a submission is refused', async () => {
    const d = await h.login('driver');
    await save(d.token, first()).expect(200);
    const selfie = { kind: 'selfie', fileId: await h.upload(d.token) };
    const body = { arrangement: 'business_vehicle', vehicle: { category: 'regular' }, agreement: h.agreement('business_vehicle'), personal: h.personal() };
    await h.verifyEmail(d.token);
    await h.http().post('/driver/application').set(h.auth(d.token)).send({ ...body, documents: [selfie], personal: { ...h.personal(), nin: '123' } }).expect(400);
    expect((await read(d.token)).body.draft).not.toBeNull(); // a refused submission keeps the draft so nothing typed is lost
    const docs = (await h.ownerDocs(d.token)).filter((x) => ['selfie', 'drivers_licence', 'nin', 'lassdri'].includes(x.kind));
    await h.http().post('/driver/application').set(h.auth(d.token)).send({ ...body, documents: docs }).expect(200);
    expect((await read(d.token)).body.draft).toBeNull();
  });

  it('does not return an expired draft', async () => {
    const d = await h.login('driver');
    await save(d.token, first()).expect(200);
    await h.pool.query(`UPDATE application_drafts SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [d.id]);
    expect((await read(d.token)).body.draft).toBeNull();
  });

  it('treats an expired draft as gone when saving too: a new save starts afresh instead of meeting a ghost', async () => {
    const d = await h.login('driver');
    await save(d.token, first({ data: { address: 'the old address', nin: '12345678901' } })).expect(200);
    await h.pool.query(`UPDATE application_drafts SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [d.id]);
    // the form read "nothing saved" (above), so it saves from version 0; it must not be told about a conflict with the expired copy, nor be handed its contents
    const fresh = await save(d.token, first({ baseVersion: 0, data: { address: 'the new address' } })).expect(200);
    expect(fresh.body.draft).toMatchObject({ version: 1, data: { address: 'the new address' } });
    expect(JSON.stringify(fresh.body)).not.toContain('12345678901');
  });

  it('names the pictures it does not know, so the form can take exactly those off and carry on', async () => {
    const d = await h.login('driver');
    const mine = await h.upload(d.token);
    const refused = await save(d.token, first({ data: { uploads: { selfie: { id: mine, name: 'me.png' }, drivers_licence: { id: randomUUID(), name: 'licence.png' }, insurance: { id: randomUUID(), name: 'policy.pdf' } } } })).expect(422);
    expect(refused.body).toMatchObject({ code: 'draft_files_missing' });
    expect([...refused.body.kinds].sort()).toEqual(['drivers_licence', 'insurance']);
    await save(d.token, first({ data: { uploads: { selfie: { id: mine, name: 'me.png' } } } })).expect(200); // the corrected list goes through
  });

  it('leaves a picture off what it reads back when the server no longer has it', async () => {
    const d = await h.login('driver');
    const mine = await h.upload(d.token);
    await save(d.token, first({ data: { uploads: { selfie: { id: mine, name: 'me.png' } } } })).expect(200);
    // as after a clean-up: the stored copy still names a picture that is not there
    await h.pool.query(
      `UPDATE application_drafts SET data = jsonb_set(data, '{uploads,drivers_licence}', jsonb_build_object('id', $2::text, 'name', 'licence.png')) WHERE user_id = $1`,
      [d.id, randomUUID()],
    );
    const seen = (await read(d.token).expect(200)).body.draft;
    expect(Object.keys(seen.data.uploads)).toEqual(['selfie']);
  });

  it('removes copies long past their end by itself, and keeps the rest', async () => {
    const service = h.app.get(ApplicationDraftsService);
    const old = await h.login('driver');
    const justEnded = await h.login('driver');
    const live = await h.login('driver');
    for (const u of [old, justEnded, live]) await save(u.token, first()).expect(200);
    await h.pool.query(`UPDATE application_drafts SET expires_at = now() - interval '3 days' WHERE user_id = $1`, [old.id]);
    await h.pool.query(`UPDATE application_drafts SET expires_at = now() - interval '1 hour' WHERE user_id = $1`, [justEnded.id]);
    expect(await service.purgeExpired()).toBeGreaterThanOrEqual(1);
    const left = await h.pool.query(`SELECT user_id FROM application_drafts WHERE user_id = ANY($1::uuid[])`, [[old.id, justEnded.id, live.id]]);
    expect(left.rows.map((r) => r.user_id as string).sort()).toEqual([justEnded.id, live.id].sort());
  });
});
