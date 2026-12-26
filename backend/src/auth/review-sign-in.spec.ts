import { reviewSignIn } from './review-sign-in';

describe('app store reviewer sign-in settings', () => {
  const read = (value?: string) => reviewSignIn(6, value === undefined ? {} : { REVIEW_SIGN_IN: value });

  it('is off when nothing is set', () => {
    expect(read().codes.size).toBe(0);
    expect(read('').codes.size).toBe(0);
  });

  it('reads each number with its code, in any of the usual number formats', () => {
    const r = read(' 08000000101:482913 , +2348000000102:715264 ');
    expect([...r.codes]).toEqual([['+2348000000101', '482913'], ['+2348000000102', '715264']]);
    expect(r.rejected).toEqual([]);
  });

  it('ignores, and reports, entries that are not a number with a full-length code that is hard to guess', () => {
    const r = read('08000000101:123456,08000000102:000000,08000000103:654321,08000000104:4829,08000000105:48291a,12345:482913,08000000106,08000000107:482913:1');
    expect(r.codes.size).toBe(0);
    expect(r.rejected).toHaveLength(8);
    expect(r.rejected.join(' ')).not.toContain('8000000101'); // the log never prints a whole number
  });
});
