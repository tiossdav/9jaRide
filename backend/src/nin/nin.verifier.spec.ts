import { NotConnectedNinVerifier, StubNinVerifier, ninVerifierFromEnv } from './nin.verifier';

describe('which NIN check a service uses', () => {
  it('on a live service with no provider connected, checks nothing and says so: every NIN stays pending for staff to confirm by hand', async () => {
    const v = ninVerifierFromEnv({ NODE_ENV: 'production' } as NodeJS.ProcessEnv);
    expect(v).toBeInstanceOf(NotConnectedNinVerifier);
    expect(v.name).toBe('not-connected');
    expect(await v.verify({ nin: '12345678901', fullName: 'Ada Obi' })).toEqual({ status: 'pending', reason: expect.stringMatching(/further verification/i) });
  });

  it('on a developer machine and in the tests, the stand-in that passes any 11 digits', () => {
    expect(ninVerifierFromEnv({} as NodeJS.ProcessEnv)).toBeInstanceOf(StubNinVerifier);
    expect(ninVerifierFromEnv({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)).toBeInstanceOf(StubNinVerifier);
  });

  it('the stand-in can be asked for by name, also on a live-style test copy such as staging', () => {
    expect(ninVerifierFromEnv({ NODE_ENV: 'production', NIN_PROVIDER: 'stub' } as NodeJS.ProcessEnv)).toBeInstanceOf(StubNinVerifier);
    expect(ninVerifierFromEnv({ NODE_ENV: 'production', NIN_PROVIDER: ' STUB ' } as NodeJS.ProcessEnv)).toBeInstanceOf(StubNinVerifier);
  });

  it('refuses to start with the name of a provider that is not built', () => {
    expect(() => ninVerifierFromEnv({ NODE_ENV: 'production', NIN_PROVIDER: 'prembly' } as NodeJS.ProcessEnv)).toThrow(/not available/);
  });

  it('the stand-in keeps its test numbers: ending 999 fails, ending 000 is pending the first time and passes the next', async () => {
    const stub = new StubNinVerifier();
    expect((await stub.verify({ nin: '12345678999' })).status).toBe('failed');
    expect((await stub.verify({ nin: '12345678000' })).status).toBe('pending');
    expect((await stub.verify({ nin: '12345678000' })).status).toBe('verified');
    expect((await stub.verify({ nin: '12345678912' })).status).toBe('verified');
    expect((await stub.verify({ nin: '123' })).status).toBe('failed');
  });
});
