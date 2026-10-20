import { EXPIRY_YEARS, addYears, dayOf, isIsoDay, lagosToday, youngestBirthDay } from './dates';

describe('lagosToday: the day as Nigerians count it, whatever the server\'s own clock says', () => {
  it('is one hour ahead of UTC (no daylight saving)', () => {
    expect(lagosToday(new Date('2026-10-20T22:59:59Z'))).toBe('2026-10-20');
    expect(lagosToday(new Date('2026-10-20T23:00:00Z'))).toBe('2026-10-21'); // midnight in Lagos
    expect(lagosToday(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(lagosToday(new Date('2026-06-30T12:00:00Z'))).toBe('2026-06-30');
  });
});

describe('isIsoDay', () => {
  it('accepts a real calendar day written exactly YYYY-MM-DD', () => {
    expect(isIsoDay('2028-02-29')).toBe(true);
    expect(isIsoDay('1900-01-01')).toBe(true);
  });
  it('refuses a day that does not exist and anything else', () => {
    expect(isIsoDay('2027-02-29')).toBe(false);
    expect(isIsoDay('2027-13-01')).toBe(false);
    expect(isIsoDay('2027-2-3')).toBe(false);
    expect(isIsoDay('27-02-03')).toBe(false);
    expect(isIsoDay('2027-02-03T00:00:00Z')).toBe(false);
    expect(isIsoDay(20270203)).toBe(false);
    expect(isIsoDay(null)).toBe(false);
  });
});

describe('dayOf', () => {
  it('takes the day from a date or a date-time, and from nothing else', () => {
    expect(dayOf('2027-03-01')).toBe('2027-03-01');
    expect(dayOf('2027-03-01T00:00:00.000Z')).toBe('2027-03-01');
    expect(dayOf('2027-03-01 garbage')).toBeNull();
    expect(dayOf('2027-02-30')).toBeNull();
    expect(dayOf('')).toBeNull();
    expect(dayOf(undefined)).toBeNull();
  });
});

describe('addYears', () => {
  it('keeps the calendar day', () => {
    expect(addYears('2026-10-21', 10)).toBe('2036-10-21');
    expect(addYears('2026-10-21', -18)).toBe('2008-10-21');
  });
  it('turns 29 February into 28 February in a year without one, and keeps it in a leap year', () => {
    expect(addYears('2028-02-29', -18)).toBe('2010-02-28');
    expect(addYears('2028-02-29', 4)).toBe('2032-02-29');
    expect(addYears('2028-02-29', 1)).toBe('2029-02-28');
  });
});

describe('the limits the rest of the system shares', () => {
  it('names how far ahead an expiry date can believably be', () => {
    expect(EXPIRY_YEARS).toMatchObject({ drivers_licence: 10, insurance: 3 });
  });
  it('a driver must be 18 on the day, by the calendar', () => {
    expect(youngestBirthDay('2026-10-21')).toBe('2008-10-21');
    expect('2008-10-21' <= youngestBirthDay('2026-10-21')).toBe(true); // 18 today
    expect('2008-10-22' <= youngestBirthDay('2026-10-21')).toBe(false); // 18 tomorrow
  });
});
