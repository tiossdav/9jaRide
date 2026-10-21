import { otpCodeLength, otpTestMode } from './auth.types';

// The fixed sign-in code 0000 lets anyone in as anyone. It must never be what you get by forgetting a setting on a live service.
describe('which sign-in mode applies when OTP_MODE is not set', () => {
  const saved = { mode: process.env.OTP_MODE, node: process.env.NODE_ENV };
  afterEach(() => {
    if (saved.mode === undefined) delete process.env.OTP_MODE; else process.env.OTP_MODE = saved.mode;
    (process.env as Record<string, string | undefined>).NODE_ENV = saved.node;
  });
  const env = (mode: string | undefined, node: string) => {
    if (mode === undefined) delete process.env.OTP_MODE; else process.env.OTP_MODE = mode;
    (process.env as Record<string, string | undefined>).NODE_ENV = node;
  };

  it('is live on a live service: forgetting the setting gives real random codes, not 0000', () => {
    env(undefined, 'production');
    expect(otpTestMode()).toBe(false);
    expect(otpCodeLength()).toBe(6);
  });

  it('is the fixed test code on a developer machine and in the tests, where nothing is sent', () => {
    env(undefined, 'development');
    expect(otpTestMode()).toBe(true);
    env(undefined, 'test');
    expect(otpTestMode()).toBe(true);
    expect(otpCodeLength()).toBe(4);
  });

  it('an explicit setting always wins', () => {
    env('live', 'development');
    expect(otpTestMode()).toBe(false);
    env('test', 'production'); // asking for it in words (the service then also demands OTP_ALLOW_TEST_IN_PRODUCTION)
    expect(otpTestMode()).toBe(true);
  });
});
