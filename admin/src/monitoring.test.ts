import { describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/browser';
import { initMonitoring, scrubEvent, scrubText } from './monitoring';

describe('error alerts in the admin portal', () => {
  it('stay off without a key', () => { expect(initMonitoring({})).toBe(false); expect(initMonitoring({ VITE_SENTRY_DSN: '  ' })).toBe(false); });
  it('take phone numbers and emails out of text', () => { expect(scrubText('call 08031234567 or ada@example.com')).toBe('call [phone] or [email]'); });
  it('remove what was typed, cookies, headers, the query string and the person before sending', () => {
    const out = scrubEvent({
      user: { ip_address: '1.2.3.4' }, message: 'ada@example.com',
      request: { url: 'https://admin.9jaridepro.com/people/1?search=0803#x', data: { a: 1 }, cookies: { a: 'b' }, headers: { authorization: 'x' }, query_string: 'search=0803' },
      breadcrumbs: [{ message: 'typed 08031234567', data: { url: '/x?token=1' } }],
    } as unknown as ErrorEvent);
    expect(out.request).toEqual({ url: 'https://admin.9jaridepro.com/people/1' });
    expect(out.user).toBeUndefined();
    expect(out.message).toBe('[email]');
    expect(out.breadcrumbs?.[0]).toEqual({ message: 'typed [phone]' });
  });
});
