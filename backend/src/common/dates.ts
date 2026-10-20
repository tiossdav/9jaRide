/**
 * Calendar days as the people who use 9jaRide count them: Nigerian time (Africa/Lagos, UTC+1, no daylight saving). A server may be set to any
 * time zone, so nothing here uses the machine's own; a licence that expires "today" expires today in Lagos, whatever the server's clock says.
 * Days are written YYYY-MM-DD, which also sorts and compares correctly as plain text.
 */
const LAGOS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's date in Lagos. */
export function lagosToday(now: Date = new Date()): string {
  return LAGOS_DAY.format(now);
}

/** A real calendar day written exactly YYYY-MM-DD (29 February only in a leap year). */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** The day part of a date or date-time written the ISO way ("2027-03-01" or "2027-03-01T00:00:00Z"), or null if it is neither. */
export function dayOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const day = value.slice(0, 10);
  return isIsoDay(day) && (value.length === 10 || value[10] === 'T') ? day : null;
}

/** The same calendar day `years` years away; 29 February becomes 28 February in a year that has none. */
export function addYears(day: string, years: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const ty = y + years;
  const last = new Date(Date.UTC(ty, m, 0)).getUTCDate(); // days in that month of that year
  return `${String(ty).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** How far ahead an expiry date can believably be. The website and both apps use the same limits. */
export const EXPIRY_YEARS: Record<string, number> = { drivers_licence: 10, insurance: 3, road_worthiness: 3 };

/** The earliest birthday that is too young, and the earliest believable birth year: a driver must be at least 18. */
export const OLDEST_BIRTH_DAY = '1900-01-01';
export const youngestBirthDay = (today: string = lagosToday()) => addYears(today, -18);
