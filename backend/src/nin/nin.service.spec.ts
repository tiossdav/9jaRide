import { NinService } from './nin.service';
import type { NinResult, NinVerifier } from './nin.verifier';

/** A cache that remembers like the real one (value and key only; the time to live is not needed here). */
class FakeCache {
  store = new Map<string, string>();
  down = false;
  async get(k: string) { if (this.down) throw new Error('down'); return this.store.get(k) ?? null; }
  async set(k: string, v: string) { if (this.down) throw new Error('down'); this.store.set(k, v); return 'OK'; }
}

function make(answers: NinResult[], cache?: FakeCache) {
  let calls = 0;
  const verifier: NinVerifier = { name: 'test', verify: async () => answers[Math.min(calls++, answers.length - 1)] };
  const service = new NinService({} as never, verifier, cache as never);
  return { service, calls: () => calls };
}

const person = { nin: '12345678901', fullName: 'Ada Obi', dateOfBirth: '1990-05-15' };

describe('NinService.checkOnce: a repeated send does not ask (and pay) again', () => {
  it('asks the provider once for the same driver and details, then reuses a settled answer', async () => {
    const { service, calls } = make([{ status: 'verified', reference: 'r1' }], new FakeCache());
    expect(await service.checkOnce('d1', person)).toMatchObject({ status: 'verified', reference: 'r1' });
    expect(await service.checkOnce('d1', person)).toMatchObject({ status: 'verified', reference: 'r1' });
    expect(calls()).toBe(1);
  });

  it('reuses a failed answer too (the driver is told, and sends the same details again)', async () => {
    const { service, calls } = make([{ status: 'failed', reason: 'no match' }], new FakeCache());
    await service.checkOnce('d1', person);
    expect(await service.checkOnce('d1', person)).toMatchObject({ status: 'failed' });
    expect(calls()).toBe(1);
  });

  it('never reuses "pending": that one is meant to be asked again', async () => {
    const { service, calls } = make([{ status: 'pending' }, { status: 'verified' }], new FakeCache());
    expect((await service.checkOnce('d1', person)).status).toBe('pending');
    expect((await service.checkOnce('d1', person)).status).toBe('verified');
    expect(calls()).toBe(2);
  });

  it('asks again when anything about the question changes: the driver, the number, the birth date or the name', async () => {
    const { service, calls } = make([{ status: 'verified' }], new FakeCache());
    await service.checkOnce('d1', person);
    await service.checkOnce('d2', person);
    await service.checkOnce('d1', { ...person, nin: '12345678902' });
    await service.checkOnce('d1', { ...person, dateOfBirth: '1991-01-01' });
    await service.checkOnce('d1', { ...person, fullName: 'Ada Okoro' });
    expect(calls()).toBe(5);
  });

  it('does not mind the name being written in capitals or with spaces around it', async () => {
    const { service, calls } = make([{ status: 'verified' }], new FakeCache());
    await service.checkOnce('d1', person);
    await service.checkOnce('d1', { ...person, fullName: '  ADA OBI ' });
    expect(calls()).toBe(1);
  });

  it('still works when the cache is down or missing: it just asks every time', async () => {
    const cache = new FakeCache();
    cache.down = true;
    const down = make([{ status: 'verified' }], cache);
    expect((await down.service.checkOnce('d1', person)).status).toBe('verified');
    expect((await down.service.checkOnce('d1', person)).status).toBe('verified');
    expect(down.calls()).toBe(2);

    const none = make([{ status: 'verified' }]);
    expect((await none.service.checkOnce('d1', person)).status).toBe('verified');
  });

  it('a provider that is down counts as pending, never as a pass', async () => {
    const verifier: NinVerifier = { name: 'broken', verify: async () => { throw new Error('timeout'); } };
    const service = new NinService({} as never, verifier, new FakeCache() as never);
    expect((await service.checkOnce('d1', person)).status).toBe('pending');
  });
});

describe('NinService.recheckPending', () => {
  it('does nothing while no provider is connected: staff confirm those by hand', async () => {
    const verifier: NinVerifier = { name: 'not-connected', verify: async () => ({ status: 'pending' }) };
    const pool = { connect: () => { throw new Error('should not even look'); } };
    const service = new NinService(pool as never, verifier);
    expect(await service.recheckPending()).toBe(0);
  });
});
