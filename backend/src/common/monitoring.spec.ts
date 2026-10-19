import type * as Sentry from '@sentry/node';
import { initMonitoring, reportError, scrubEvent, scrubText } from './monitoring';

describe('error alerts (Sentry)', () => {
  it('stays off, and harmless, without a key', () => {
    expect(initMonitoring({})).toBe(false);
    expect(initMonitoring({ SENTRY_DSN: '   ' })).toBe(false);
    expect(() => reportError(new Error('x'), 'GET /x')).not.toThrow();
  });

  it('takes phone numbers and emails out of text', () => {
    expect(scrubText('no account for +2348031234567 or 08031234567 or ada@example.com')).toBe('no account for [phone] or [phone] or [email]');
    expect(scrubText('nothing personal here, trip 12')).toBe('nothing personal here, trip 12');
  });

  it('removes bodies, cookies, headers, the query string, the caller and breadcrumb data before anything is sent', () => {
    const event = {
      message: 'failed for ada@example.com',
      user: { ip_address: '1.2.3.4', id: 'u1' },
      request: { url: 'https://api.9jaridepro.com/auth/otp/verify?code=123456', data: { phone: '0803', code: '123456' }, cookies: { a: 'b' }, headers: { authorization: 'Bearer secret' }, query_string: 'code=123456' },
      exception: { values: [{ type: 'Error', value: 'bad number 08031234567' }] },
      breadcrumbs: [{ message: 'sent to ada@example.com', data: { token: 'secret' } }],
    } as unknown as Sentry.ErrorEvent;
    const out = scrubEvent(event);
    expect(out.request).toEqual({ url: 'https://api.9jaridepro.com/auth/otp/verify' });
    expect(out.user).toBeUndefined();
    expect(out.message).toBe('failed for [email]');
    expect(out.exception?.values?.[0].value).toBe('bad number [phone]');
    expect(out.breadcrumbs?.[0]).toEqual({ message: 'sent to [email]' });
    expect(JSON.stringify(out)).not.toMatch(/secret|123456|1\.2\.3\.4|ada@example/);
  });
});
