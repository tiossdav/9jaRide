import { randomUUID } from 'crypto';
import { bootApp, uniquePng } from './testing/harness.testing';

// What the server does with a file sent to it: it looks at the bytes, not the name; it keeps one copy of the same bytes per person; and it
// protects the staff who open pictures and the database that keeps them.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

const pdf = () => Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);

suite('uploads', () => {
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());
  afterEach(() => { delete process.env.UPLOAD_MAX_FILES; });

  const send = (token: string, bytes: Buffer, name = 'file.bin') => h.http().post('/files').set(h.auth(token)).attach('file', bytes, name);
  const count = async (ownerId: string) => (await h.pool.query(`SELECT count(*)::int AS n FROM uploaded_files WHERE owner_id = $1`, [ownerId])).rows[0].n as number;

  describe('the same file sent twice', () => {
    it('is kept once and gives back the same id, whatever it is called (a double tap, a retry after a lost answer)', async () => {
      const d = await h.login('driver');
      const picture = uniquePng();
      const a = await send(d.token, picture, 'first.png').expect(201);
      const b = await send(d.token, picture, 'a different name.png').expect(201);
      expect(b.body.id).toBe(a.body.id);
      expect(b.body).toMatchObject({ mimeType: 'image/png' });
      expect(await count(d.id)).toBe(1);
    });

    it('is one file even when the copies arrive at the same moment', async () => {
      const d = await h.login('driver');
      const picture = uniquePng();
      const answers = await Promise.all([1, 2, 3, 4].map(() => send(d.token, picture, 'p.png')));
      for (const r of answers) expect(r.status).toBe(201);
      expect(new Set(answers.map((r) => r.body.id)).size).toBe(1);
      expect(await count(d.id)).toBe(1);
    });

    it('stays each person\'s own: the same bytes from another person are a file of theirs, which the first person cannot read', async () => {
      const a = await h.login('driver');
      const b = await h.login('driver');
      const picture = uniquePng();
      const mine = (await send(a.token, picture).expect(201)).body.id;
      const theirs = (await send(b.token, picture).expect(201)).body.id;
      expect(theirs).not.toBe(mine);
      await h.http().get(`/files/${mine}`).set(h.auth(b.token)).expect(403);
      await h.http().get(`/files/${theirs}`).set(h.auth(a.token)).expect(403);
    });

    it('a different picture is a different file', async () => {
      const d = await h.login('driver');
      const a = (await send(d.token, uniquePng()).expect(201)).body.id;
      const b = (await send(d.token, uniquePng()).expect(201)).body.id;
      expect(a).not.toBe(b);
      expect(await count(d.id)).toBe(2);
    });
  });

  describe('what a file is', () => {
    it('takes a photo and a PDF, and says what each is from its bytes', async () => {
      const d = await h.login('driver');
      expect((await send(d.token, uniquePng(), 'whatever.txt').expect(201)).body.mimeType).toBe('image/png'); // the name means nothing
      expect((await send(d.token, pdf(), 'policy.jpg').expect(201)).body.mimeType).toBe('application/pdf');
    });

    it('refuses text, a program renamed .jpg, and an empty file', async () => {
      const d = await h.login('driver');
      const refused = await send(d.token, Buffer.from('MZ\x90\x00 this is a program, not a picture'), 'me.jpg').expect(400);
      expect(refused.body.message).toMatch(/photo.*PDF/i);
      await send(d.token, Buffer.from('hello'), 'note.png').expect(400);
      await h.http().post('/files').set(h.auth(d.token)).expect(400);
    });

    it('refuses a picture too damaged to read its size', async () => {
      const d = await h.login('driver');
      const r = await send(d.token, uniquePng().subarray(0, 20), 'cut.png').expect(400);
      expect(r.body).toMatchObject({ code: 'picture_unreadable' });
    });

    it('refuses a picture that claims an enormous size: a few bytes that would fill the memory of whoever opens it', async () => {
      const d = await h.login('driver');
      const bomb = await send(d.token, uniquePng(60_000, 60_000), 'bomb.png').expect(400);
      expect(bomb.body).toMatchObject({ code: 'picture_too_large' });
      await send(d.token, uniquePng(12_000, 12_000), 'big.png').expect(400); // 144 megapixels
      await send(d.token, uniquePng(4_000, 3_000), 'photo.png').expect(201); // an ordinary photo
      expect(await count(d.id)).toBe(1); // nothing was kept for the refused ones
    });
  });

  describe('size and allowance', () => {
    it('says plainly that a file is over 8 MB', async () => {
      const d = await h.login('driver');
      const tooBig = Buffer.concat([uniquePng(), Buffer.alloc(9 * 1024 * 1024)]);
      const r = await send(d.token, tooBig, 'huge.png').expect(413);
      expect(r.body).toMatchObject({ code: 'file_too_large', message: 'that file is too big (8 MB at most)' });
      expect(await count(d.id)).toBe(0);
    });

    it('stops a person who has used their whole allowance, but not a repeat of a file they already sent', async () => {
      process.env.UPLOAD_MAX_FILES = '3';
      const d = await h.login('driver');
      const kept = uniquePng();
      await send(d.token, kept).expect(201);
      await send(d.token, uniquePng()).expect(201);
      await send(d.token, uniquePng()).expect(201);
      const over = await send(d.token, uniquePng()).expect(429);
      expect(over.body).toMatchObject({ code: 'upload_limit' });
      await send(d.token, kept).expect(201); // it is the file they already have
      expect(await count(d.id)).toBe(3);
      // someone else is not affected
      const other = await h.login('driver');
      await send(other.token, uniquePng()).expect(201);
    });
  });
});
