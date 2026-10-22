import { randomUUID } from 'crypto';
import { addYears, lagosToday, youngestBirthDay } from './common/dates';
import { NinService } from './nin/nin.service';
import { bootApp, uniqueLasdri, uniqueLicence, uniqueNin, uniquePlate } from './testing/harness.testing';

// What the SERVER checks when a driver sends the application. The website and the apps make the same checks beside the fields, but the server never
// takes their word for it: nothing here depends on the sender being one of our apps.
const suite = process.env.INTEGRATION && process.env.DATABASE_URL ? describe : describe.skip;

const pdf = () => Buffer.from(`%PDF-1.4\n% ${randomUUID()}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
const day = (offsetDays: number) => { const t = new Date(`${lagosToday()}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + offsetDays); return t.toISOString().slice(0, 10); };

suite('what the server checks when the application is sent', () => {
  jest.setTimeout(180_000);
  let h: Awaited<ReturnType<typeof bootApp>>;
  beforeAll(async () => { h = await bootApp(); }, 60_000);
  afterAll(() => h.close());

  type Doc = { kind: string; fileId: string; number?: string; expiresOn?: string };
  async function body(token: string, over: { documents?: Doc[]; personal?: object; edit?: (docs: Doc[]) => Doc[] } = {}) {
    const docs = (await h.ownerDocs(token)) as Doc[];
    return {
      vehicle: { category: 'regular', make: 'Toyota', colour: 'Blue', plate: uniquePlate() }, agreement: h.agreement('own'),
      personal: { ...h.personal(), ...over.personal }, documents: over.documents ?? (over.edit ? over.edit(docs) : docs),
    };
  }
  const send = (token: string, b: object) => h.http().post('/driver/application').set(h.auth(token)).send(b);
  const withDoc = (docs: Doc[], kind: string, change: Partial<Doc>) => docs.map((d) => (d.kind === kind ? { ...d, ...change } : d));

  describe('documents', () => {
    it('wants every document the arrangement needs, and names the ones that are missing', async () => {
      const d = await h.login('driver');
      const r = await send(d.token, await body(d.token, { edit: (docs) => docs.filter((x) => !['insurance', 'vehicle_photo'].includes(x.kind)) })).expect(400);
      expect(r.body).toMatchObject({ code: 'documents_missing', field: 'documents' });
      expect([...r.body.items].sort()).toEqual(['insurance', 'vehicle_photo']);
      expect(r.body.message).toContain('Insurance policy');
      expect(r.body.message).toContain('Vehicle photo');
      expect((await h.pool.query(`SELECT 1 FROM driver_applications WHERE driver_id = $1`, [d.id])).rowCount).toBe(0); // nothing half saved
    });

    it('a driver given a vehicle needs fewer documents than one who brings a car', async () => {
      const d = await h.login('driver');
      const docs = (await h.ownerDocs(d.token) as Doc[]).filter((x) => ['selfie', 'drivers_licence', 'lassdri'].includes(x.kind));
      await send(d.token, { arrangement: 'business_vehicle', vehicle: { category: 'regular' }, personal: h.personal(), documents: docs }).expect(200);
    });

    it('refuses one picture used for two documents', async () => {
      const d = await h.login('driver');
      const r = await send(d.token, await body(d.token, { edit: (docs) => { const licence = docs.find((x) => x.kind === 'drivers_licence')!; return withDoc(docs, 'lassdri', { fileId: licence.fileId }); } })).expect(400);
      expect(r.body.code).toBe('same_file_twice');
      expect(r.body.message).toMatch(/same picture/);
    });

    it('takes a PDF for the insurance policy only: every other document is a photo', async () => {
      const d = await h.login('driver');
      const policy = (await h.http().post('/files').set(h.auth(d.token)).attach('file', pdf(), 'policy.pdf').expect(201)).body.id as string;
      const bad = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'drivers_licence', { fileId: policy }) })).expect(400);
      expect(bad.body.code).toBe('wrong_file_type');
      expect(bad.body.message).toContain("Driver's licence");
      const selfiePdf = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'selfie', { fileId: policy }) })).expect(400);
      expect(selfiePdf.body.code).toBe('wrong_file_type');
      await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'insurance', { fileId: policy }) })).expect(200);
    });

    it('refuses a file that is not the driver\'s own or does not exist', async () => {
      const d = await h.login('driver');
      const other = await h.login('driver');
      const theirs = await h.upload(other.token);
      const r = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'lassdri', { fileId: theirs }) })).expect(400);
      expect(r.body.code).toBe('file_not_yours');
      await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'lassdri', { fileId: randomUUID() }) })).expect(400);
    });
  });

  describe('expiry dates (by the calendar in Lagos)', () => {
    it('refuses a licence or a policy that has expired or expires today, and names the field', async () => {
      const d = await h.login('driver');
      for (const offset of [-400, -1, 0]) {
        const licence = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'drivers_licence', { expiresOn: day(offset) }) })).expect(400);
        expect(licence.body).toMatchObject({ code: 'expired_document', field: 'licenceExpiry' });
        const policy = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'insurance', { expiresOn: day(offset) }) })).expect(400);
        expect(policy.body).toMatchObject({ code: 'expired_document', field: 'insuranceExpiry' });
      }
    });

    it('takes tomorrow, and refuses a date further ahead than a licence (10 years) or a policy (3 years) can run', async () => {
      const d = await h.login('driver');
      const farLicence = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'drivers_licence', { expiresOn: day(365 * 10 + 5) }) })).expect(400);
      expect(farLicence.body).toMatchObject({ code: 'expiry_too_far', field: 'licenceExpiry' });
      const farPolicy = await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'insurance', { expiresOn: day(365 * 3 + 5) }) })).expect(400);
      expect(farPolicy.body).toMatchObject({ code: 'expiry_too_far', field: 'insuranceExpiry' });
      // the edge itself: exactly 10 years / 3 years ahead is still believable (another driver, as the first one's application is now waiting)
      const edge = await h.login('driver');
      await send(edge.token, await body(edge.token, { edit: (docs) => withDoc(withDoc(docs, 'drivers_licence', { expiresOn: addYears(lagosToday(), 10) }), 'insurance', { expiresOn: addYears(lagosToday(), 3) }) })).expect(200);
      await send(d.token, await body(d.token, { edit: (docs) => withDoc(withDoc(docs, 'drivers_licence', { expiresOn: day(1) }), 'insurance', { expiresOn: day(1) }) })).expect(200);
    });

    it('wants an expiry date for a licence and a policy, and a real one', async () => {
      const d = await h.login('driver');
      const noDate = await send(d.token, await body(d.token, { edit: (docs) => docs.map((x) => (x.kind === 'drivers_licence' ? { kind: x.kind, fileId: x.fileId, number: x.number } : x)) })).expect(400);
      expect(noDate.body).toMatchObject({ code: 'expiry_missing', field: 'licenceExpiry' });
      await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'insurance', { expiresOn: '2031-02-30' }) })).expect(400); // not a day that exists
      await send(d.token, await body(d.token, { edit: (docs) => withDoc(docs, 'insurance', { expiresOn: 'next year' }) })).expect(400);
    });
  });

  describe('date of birth', () => {
    it('is needed, and has to be a real day', async () => {
      const d = await h.login('driver');
      const none = await send(d.token, await body(d.token, { personal: { dateOfBirth: undefined } })).expect(400);
      expect(none.body).toMatchObject({ code: 'invalid_dob', field: 'dob' });
      await send(d.token, await body(d.token, { personal: { dateOfBirth: '1990-02-30' } })).expect(400);
      await send(d.token, await body(d.token, { personal: { dateOfBirth: '1850-01-01' } })).expect(400); // nobody that old
    });

    it('must make the driver 18 today, counted by the calendar in Lagos', async () => {
      const d = await h.login('driver');
      const eighteenToday = youngestBirthDay();
      const nextDay = new Date(`${eighteenToday}T12:00:00Z`); nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const young = await send(d.token, await body(d.token, { personal: { dateOfBirth: nextDay.toISOString().slice(0, 10) } })).expect(400);
      expect(young.body).toMatchObject({ code: 'too_young', field: 'dob', message: 'drivers must be at least 18' });
      await send(d.token, await body(d.token, { personal: { dateOfBirth: eighteenToday } })).expect(200);
    });

    it('keeps the day exactly as sent, also when it comes as a full date-time', async () => {
      const d = await h.login('driver');
      const r = await send(d.token, await body(d.token, { personal: { dateOfBirth: '1988-07-09T00:00:00.000Z' } })).expect(200);
      const stored = await h.pool.query(`SELECT date_of_birth FROM driver_applications WHERE id = $1`, [r.body.id]);
      expect(stored.rows[0].date_of_birth).toBe('1988-07-09');
    });
  });

  describe('sending twice', () => {
    it('a second send while the first waits for review says so (and the apps treat that as "it got through")', async () => {
      const d = await h.login('driver');
      await send(d.token, await body(d.token)).expect(200);
      const again = await send(d.token, await body(d.token)).expect(409);
      expect(again.body).toMatchObject({ code: 'application_pending', message: 'your application is already being reviewed' });
    });

    // Skipped (21 Oct 2026): the NIN look-up at submit is switched off, so there is no provider call to count. Restore with the look-up.
    it.skip('does not ask the NIN provider (which may charge) for a send it is about to refuse as already pending', async () => {
      const nin = h.app.get(NinService);
      const asked = jest.spyOn(nin, 'check');
      try {
        const d = await h.login('driver');
        await send(d.token, await body(d.token)).expect(200);
        const afterFirst = asked.mock.calls.length;
        expect(afterFirst).toBe(1);
        await send(d.token, await body(d.token)).expect(409);
        await send(d.token, await body(d.token)).expect(409);
        expect(asked.mock.calls.length).toBe(afterFirst);
      } finally { asked.mockRestore(); }
    });

    // Skipped (21 Oct 2026): the NIN look-up at submit is switched off, so there is no provider call to count. Restore with the look-up.
    it.skip('does not ask again for the same details when a send is refused for another reason and sent again', async () => {
      const nin = h.app.get(NinService);
      const asked = jest.spyOn(nin, 'check');
      try {
        const holder = await h.login('driver');
        const taken = uniqueNin();
        await send(holder.token, await body(holder.token, { personal: { nin: taken } })).expect(200);
        const driver = await h.login('driver');
        const before = asked.mock.calls.length;
        const mine = await body(driver.token, { personal: { nin: taken } });
        await send(driver.token, mine).expect(409); // the NIN belongs to the other driver
        await send(driver.token, mine).expect(409);
        expect(asked.mock.calls.length - before).toBe(1);
      } finally { asked.mockRestore(); }
    });
  });

  describe('numbers claimed by an application', () => {
    it('are free again for whoever they really belong to once the application is rejected', async () => {
      const nin = uniqueNin(); const lassdri = uniqueLasdri(); const licence = uniqueLicence();
      const claimer = await h.login('driver');
      const mine = (t: string) => body(t, { personal: { nin, lassdri }, edit: (docs) => withDoc(docs, 'drivers_licence', { number: licence }) });
      const sub = await send(claimer.token, await mine(claimer.token)).expect(200);

      const owner = await h.login('driver');
      const blocked = await send(owner.token, await mine(owner.token)).expect(409);
      expect(blocked.body.code).toBe('duplicate_identifier');

      const staff = await h.staff('support');
      await h.http().post(`/admin/driver-applications/${sub.body.id}/reject`).set(h.auth(staff.token)).send({ reason: 'The photos are not of the licence holder' }).expect(204);
      expect((await h.pool.query(`SELECT 1 FROM driver_identifiers WHERE driver_id = $1`, [claimer.id])).rowCount).toBe(0);
      await send(owner.token, await mine(owner.token)).expect(200);
    });

    it('stay claimed while staff only ask for changes', async () => {
      const nin = uniqueNin();
      const d = await h.login('driver');
      const sub = await send(d.token, await body(d.token, { personal: { nin } })).expect(200);
      const staff = await h.staff('support');
      await h.http().post(`/admin/driver-applications/${sub.body.id}/request-changes`).set(h.auth(staff.token)).send({ note: 'One photo is blurry', items: ['selfie'] }).expect(204);
      const other = await h.login('driver');
      await send(other.token, await body(other.token, { personal: { nin } })).expect(409);
    });
  });
});
