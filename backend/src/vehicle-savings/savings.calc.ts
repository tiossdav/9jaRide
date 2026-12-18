/**
 * The arithmetic of "My Car — Payment in Progress", kept apart from the database so it can be tested on its own. All amounts are whole
 * kobo, all shares are basis points (2000 = 20%).
 *
 * The ORDER in which a trip's money is divided (the same order the ledger posts it, see postings.ts and settlement.service.ts):
 *   1. the fare, less the flat tax line, is what commission is worked out on;
 *   2. the platform keeps its commission;
 *   3. what is left is the driver's share of the trip ("the backend's authoritative earnings figure");
 *   4. the vehicle-payment share is a percentage of THAT driver share, never of the fare, never of the commission;
 *   5. the driver's wallet receives the driver share less the vehicle-payment share.
 * A driver is never asked for a share of money they did not earn, and the platform's commission is never reduced by it.
 */

/** The driver chooses the share: from 0% to 50% of their net earnings. An approved setting can only narrow the top (see settings.types). */
export const MIN_SAVINGS_BPS = 0;
export const MAX_SAVINGS_BPS = 5000;

/**
 * What one trip contributes: the agreed share of the driver's earnings, rounded down to a whole kobo, but never more than what is
 * still owed, and never negative. When nothing is owed any more the answer is 0, which is how a finished plan stops taking money.
 */
export function contributionKobo(driverShareKobo: number, bps: number, remainingKobo: number): number {
  for (const [name, v] of [['driver share', driverShareKobo], ['remaining', remainingKobo]] as const) {
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`${name} must be a whole number of kobo, got ${v}`);
  }
  if (!Number.isInteger(bps) || bps < MIN_SAVINGS_BPS || bps > MAX_SAVINGS_BPS || (bps > 0 && bps < 100)) throw new RangeError(`the share must be 0% or from 1% to ${MAX_SAVINGS_BPS / 100}%, got ${bps / 100}%`);
  const share = Math.floor((driverShareKobo * bps) / 10_000);
  return Math.max(0, Math.min(share, remainingKobo));
}

export interface PlanFigures { outstandingKobo: number; savedKobo: number; remainingKobo: number; percentPaid: number }

/** Where a plan stands, worked out from what was owed and what was set aside, so the figures can never drift from the record. */
export function planFigures(outstandingKobo: number, savedKobo: number): PlanFigures {
  const remainingKobo = Math.max(0, outstandingKobo - savedKobo);
  return { outstandingKobo, savedKobo, remainingKobo, percentPaid: outstandingKobo > 0 ? Math.min(100, Math.floor((savedKobo * 100) / outstandingKobo)) : 0 };
}
