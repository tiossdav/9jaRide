import { describe, expect, it } from 'vitest';
import { describeAction } from './activityLabels';

describe('describeAction', () => {
  it('names the actions seen in the log in words', () => {
    expect(describeAction('POST', '/auth/staff/login')).toBe('Signed in');
    expect(describeAction('POST', '/admin/team/:id/role')).toBe("Changed a team member's role");
    expect(describeAction('POST', '/admin/team/3f2b8c1e-1111-4222-8333-444455556666/active')).toBe('Switched a team member on or off');
    expect(describeAction('PATCH', '/admin/asset-types/:code')).toBe('Changed a ride category');
    expect(describeAction('GET', '/admin/console/live-trips')).toBe('Looked at live trip locations');
    expect(describeAction('POST', '/auth/staff/forgot-password')).toBe('Asked for a password reset link');
  });
  it('never shows the method or the route for an unnamed route', () => {
    const t = describeAction('POST', '/admin/some-new-thing/:id/do-it');
    expect(t).toBe('Made a change: some new thing do it');
    expect(t).not.toMatch(/\/|POST/);
  });
});
