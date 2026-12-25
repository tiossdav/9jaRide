/**
 * What a driver can actually be paid out, worked out from the wallet ledger.
 *
 * The wallet holds two kinds of money. EARNINGS come from trips paid through the app (and bonuses, refunds, reversed payouts). A TOP-UP is
 * money the driver put in to cover the fees of cash trips; it is never paid back out. Cash trips add nothing: the driver already holds that
 * cash, and only the fees (service fee, tax, booking fee, vehicle share) come out of the wallet.
 *
 * Replayed in order, so it can never drift from the balance (earnings + top-up money = balance):
 *   - a top-up first clears any debt, and the rest is kept as top-up money;
 *   - any other credit is earnings;
 *   - a payout request comes out of earnings only;
 *   - any other debit (the fees of a cash trip) uses top-up money first, then earnings, which may go below zero (debt).
 */
export interface WalletMovement { kind: string; amountKobo: number }

export interface PayoutBalance {
  /** The most the driver can ask to be paid out now. */
  payableKobo: number;
  /** Top-up money kept in the wallet to cover the fees of cash trips. */
  keptForFeesKobo: number;
  /** What the driver owes (fees of cash trips that earnings and top-ups have not covered yet). */
  owedKobo: number;
  /** The wallet balance, for reference: payable + kept - owed. */
  walletKobo: number;
}

const TOP_UP_KINDS = new Set(['topup', 'topup_correction']);

export function payoutBalance(movements: WalletMovement[]): PayoutBalance {
  let earnings = 0;
  let topup = 0;
  for (const m of movements) {
    const amt = m.amountKobo;
    if (amt >= 0) {
      if (TOP_UP_KINDS.has(m.kind)) {
        const clears = Math.min(amt, Math.max(0, -earnings));
        earnings += clears;
        topup += amt - clears;
      } else {
        earnings += amt;
      }
    } else {
      const due = -amt;
      if (m.kind === 'payout_request') { earnings -= due; continue; }
      const fromTopup = Math.min(topup, due);
      topup -= fromTopup;
      earnings -= due - fromTopup;
    }
  }
  return { payableKobo: Math.max(0, earnings), keptForFeesKobo: topup, owedKobo: Math.max(0, -earnings), walletKobo: earnings + topup };
}
