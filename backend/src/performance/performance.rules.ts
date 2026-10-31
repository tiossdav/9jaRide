/**
 * How each measure of a driver's performance is judged. Pure, so every threshold can be tested. A measure with too little behind it is "unknown", never "poor":
 * three trips say nothing about a driver. Safety is judged apart: a critical safety issue (an SOS or a safety report from a rider on this driver's trips) is never averaged
 * into anything; it is shown on its own so a person looks at it.
 */
export type Status = 'good' | 'watch' | 'poor' | 'unknown';

export const MIN_TRIPS_FOR_RATES = 5;
export const MIN_RATINGS = 10;
export const MIN_PEERS = 3;

export const completionStatus = (completed: number, accepted: number): Status =>
  accepted < MIN_TRIPS_FOR_RATES ? 'unknown' : completed / accepted >= 0.9 ? 'good' : completed / accepted >= 0.75 ? 'watch' : 'poor';

/** Cancelled by the driver after accepting, out of everything they accepted that ended. */
export const cancellationStatus = (cancelled: number, accepted: number): Status =>
  accepted < MIN_TRIPS_FOR_RATES ? 'unknown' : cancelled / accepted <= 0.05 ? 'good' : cancelled / accepted <= 0.12 ? 'watch' : 'poor';

export const ratingStatus = (average: number | null, count: number): Status =>
  average == null || count < MIN_RATINGS ? 'unknown' : average >= 4.6 ? 'good' : average >= 4.2 ? 'watch' : 'poor';

/** Revenue per hour on trips against the median of drivers in the same area with similar hours on trips. */
export const revenueStatus = (ratio: number | null): Status => (ratio == null ? 'unknown' : ratio >= 0.8 ? 'good' : ratio >= 0.5 ? 'watch' : 'poor');

export interface Compliance { sos: number; safetyReports: number; distanceFlags: number; earliestExpiry: string | null }
export interface ComplianceResult { status: Status; critical: boolean; reasons: string[] }

/** `today` is a date (yyyy-mm-dd). Expired papers are poor, papers about to expire and unreviewed distance flags are watch, and any critical safety issue is poor and critical. */
export function complianceStatus(c: Compliance, today: string): ComplianceResult {
  const reasons: string[] = [];
  let status: Status = 'good';
  const critical = c.sos > 0 || c.safetyReports > 0;
  if (c.sos > 0) reasons.push(`${c.sos} SOS alert${c.sos === 1 ? '' : 's'} on their trips`);
  if (c.safetyReports > 0) reasons.push(`${c.safetyReports} safety report${c.safetyReports === 1 ? '' : 's'} from riders`);
  if (critical) status = 'poor';
  if (c.earliestExpiry) {
    const days = Math.floor((Date.parse(c.earliestExpiry) - Date.parse(today)) / 86_400_000);
    if (days < 0) { reasons.push(`a document expired on ${c.earliestExpiry}`); status = 'poor'; }
    else if (days <= 30) { reasons.push(`a document expires on ${c.earliestExpiry}`); if (status === 'good') status = 'watch'; }
  }
  if (c.distanceFlags > 0) { reasons.push(`${c.distanceFlags} trip distance${c.distanceFlags === 1 ? '' : 's'} waiting for review`); if (status === 'good') status = 'watch'; }
  return { status, critical, reasons };
}

/** One word for the whole driver: the worst of what is known. Unknown measures do not count either way. */
export function overallStatus(parts: Status[]): Exclude<Status, 'unknown'> | 'unknown' {
  const known = parts.filter((p) => p !== 'unknown');
  return known.length === 0 ? 'unknown' : known.includes('poor') ? 'poor' : known.includes('watch') ? 'watch' : 'good';
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * The drivers to compare one driver with: the same area, and between half and one and a half times their hours on trips. Returns the median revenue per hour of those peers
 * (null when there are too few to say anything) and how many there were.
 */
export function peerMedian(me: { id: string; area: string; hours: number }, all: { id: string; area: string; hours: number; revenuePerHour: number }[]): { median: number | null; peers: number } {
  const peers = all.filter((d) => d.id !== me.id && d.area === me.area && d.hours >= me.hours * 0.5 && d.hours <= me.hours * 1.5);
  return { median: peers.length >= MIN_PEERS ? median(peers.map((p) => p.revenuePerHour)) : null, peers: peers.length };
}
