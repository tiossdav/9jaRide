import { Kobo, percentOf, roundToStep } from '../common/money';

export interface Rates {
  baseKobo: Kobo;
  perKmKobo: Kobo;
  perMinuteKobo: Kobo;
  waitingPerMinuteKobo: Kobo;
  freeWaitingSeconds: number;
  /** Price per minute of waiting at a stopover (the rider stops along the trip). Absent or 0: nothing is charged for it. */
  stopoverPerMinuteKobo?: Kobo;
  taxKobo: Kobo;
  roundingStepKobo: Kobo;
  estimateLowBps: number;
  estimateHighBps: number;
  /** What a surge area multiplies the fare by, in basis points (13000 = 1.3 times). Absent or 10000: none. */
  surgeBps?: number;
}

/** Measured trip facts. Metres and seconds as integers: a float distance is a bug, not an input. */
export interface Measured {
  distanceM: number;
  durationS: number;
  waitingS: number;
  /** Seconds of stopover waiting to charge (after the first 90 seconds of each stop). The trip's time already leaves the stops out. */
  stopoverS?: number;
}

export type LineKind = 'service' | 'distance' | 'time' | 'waiting' | 'stopover' | 'toll' | 'parking' | 'tax' | 'rounding';
export interface FareLine {
  kind: LineKind;
  label: string;
  amountKobo: Kobo;
}

export interface Fare {
  lines: FareLine[];
  subtotalKobo: Kobo; // sum of the lines before rounding
  roundingKobo: Kobo; // always 0 on new fares: the rounding is folded into the distance or time fee (old receipts may still carry a line)
  taxKobo: Kobo;
  /** Tolls and car-park fees on the trip. The driver paid them, so they pass to the driver in full and are not commissionable. */
  tollKobo: Kobo;
  /** The booking fee. It is the platform's own: taken off before the service charge and the driver's share are worked out. */
  bookingKobo: Kobo;
  totalKobo: Kobo; // always equals the sum of `lines`
}

function assertNonNegativeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer, got ${value}`);
  }
}

/**
 * Price a trip. Pure and deterministic: the same rates and measurements always give the same lines,
 * so a fare can be recomputed and audited later.
 *
 * Receipt shape: booking fee, distance fee, time fee, waiting fee, toll and car-park fees when they apply, LSG tax. The total is rounded to
 * the configured step by folding the difference into the distance or time fee (whichever is larger), so there is no separate rounding line
 * and the breakdown still adds up to the total charged.
 */
export function computeFare(rates: Rates, measured: Measured, charges: { toll?: Kobo; parking?: Kobo } = {}): Fare {
  assertNonNegativeInt(measured.distanceM, 'distanceM');
  assertNonNegativeInt(measured.durationS, 'durationS');
  assertNonNegativeInt(measured.waitingS, 'waitingS');
  assertNonNegativeInt(measured.stopoverS ?? 0, 'stopoverS');

  // A surge area raises the booking, distance and time fees themselves: the rider sees an ordinary receipt. Waiting and tax are never raised.
  const surged = (kobo: number) => Math.round((kobo * (rates.surgeBps ?? 10_000)) / 10_000);
  const bookingFee = surged(rates.baseKobo);
  const distanceFee = surged(Math.round((rates.perKmKobo * measured.distanceM) / 1000));
  const timeFee = surged(Math.round((rates.perMinuteKobo * measured.durationS) / 60));
  const chargeableWaitS = Math.max(0, measured.waitingS - rates.freeWaitingSeconds);
  const waitingFee = Math.round((rates.waitingPerMinuteKobo * chargeableWaitS) / 60);
  const stopoverFee = Math.round(((rates.stopoverPerMinuteKobo ?? 0) * (measured.stopoverS ?? 0)) / 60);

  const tollKobo = charges.toll ?? 0;
  const parkingKobo = charges.parking ?? 0;
  assertNonNegativeInt(tollKobo, 'toll');
  assertNonNegativeInt(parkingKobo, 'parking');

  const lines: FareLine[] = [
    { kind: 'service', label: 'Booking Fee', amountKobo: bookingFee },
    { kind: 'distance', label: 'Distance fee', amountKobo: distanceFee },
    { kind: 'time', label: 'Time fee', amountKobo: timeFee },
    { kind: 'waiting', label: 'Waiting fee', amountKobo: waitingFee },
    ...(stopoverFee > 0 ? [{ kind: 'stopover' as const, label: 'Stopover waiting', amountKobo: stopoverFee }] : []),
    ...(tollKobo > 0 ? [{ kind: 'toll' as const, label: 'Toll fee', amountKobo: tollKobo }] : []),
    ...(parkingKobo > 0 ? [{ kind: 'parking' as const, label: 'Car park fee', amountKobo: parkingKobo }] : []),
    { kind: 'tax', label: 'LSG Tax', amountKobo: rates.taxKobo },
  ];

  const subtotalKobo = lines.reduce((sum, l) => sum + l.amountKobo, 0);
  const totalKobo = roundToStep(subtotalKobo, rates.roundingStepKobo);
  const diff = totalKobo - subtotalKobo;
  if (diff !== 0) {
    const [distLine, timeLine] = [lines[1], lines[2]];
    const carrier = [distLine.amountKobo >= timeLine.amountKobo ? distLine : timeLine, distLine, timeLine, lines[0]].find((l) => l.amountKobo + diff >= 0)!;
    carrier.amountKobo += diff;
  }

  return { lines, subtotalKobo: totalKobo, roundingKobo: 0, taxKobo: rates.taxKobo, tollKobo: tollKobo + parkingKobo, bookingKobo: lines[0].amountKobo, totalKobo };
}

export interface Estimate {
  expectedKobo: Kobo;
  lowKobo: Kobo;
  highKobo: Kobo;
}

/** Fare range shown before the ride. No waiting is assumed; the band covers traffic and route drift. */
export function estimateFare(rates: Rates, trip: { distanceM: number; durationS: number }): Estimate {
  const expectedKobo = computeFare(rates, { ...trip, waitingS: 0 }).totalKobo;
  const step = rates.roundingStepKobo;
  return {
    expectedKobo,
    lowKobo: Math.min(expectedKobo, roundToStep(percentOf(expectedKobo, rates.estimateLowBps), step)),
    highKobo: Math.max(expectedKobo, roundToStep(percentOf(expectedKobo, rates.estimateHighBps), step)),
  };
}
