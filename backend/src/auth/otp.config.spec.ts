import { otpSettings } from './otp.config';

describe('otpSettings', () => {
  it('starts with the agreed defaults', () => {
    expect(otpSettings({})).toEqual({ ttlSeconds: 300, maxAttempts: 5, cooldownSeconds: 60, per15Min: 3, perHour: 5, perDay: 10, ipPerHour: 20 });
  });

  it('takes whole numbers from the environment, and ignores nonsense', () => {
    expect(otpSettings({ OTP_COOLDOWN_SECONDS: '30', OTP_LIMIT_15MIN: '2', OTP_LIMIT_HOUR: '4', OTP_MAX_ATTEMPTS: '3', OTP_TTL_SECONDS: '120' }))
      .toMatchObject({ cooldownSeconds: 30, per15Min: 2, perHour: 4, maxAttempts: 3, ttlSeconds: 120 });
    expect(otpSettings({ OTP_COOLDOWN_SECONDS: 'abc', OTP_LIMIT_15MIN: '0', OTP_MAX_ATTEMPTS: '-1', OTP_TTL_SECONDS: '' })).toMatchObject({ cooldownSeconds: 60, per15Min: 3, maxAttempts: 5, ttlSeconds: 300 });
    expect(otpSettings({ OTP_COOLDOWN_SECONDS: '0' }).cooldownSeconds).toBe(0); // 0 switches the gap off
  });
});
