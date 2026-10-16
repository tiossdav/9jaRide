import { BadRequestException } from '@nestjs/common';
import { parsePlate } from '../common/plate';

/**
 * The vehicle agreement a driver accepts while applying. It is COLLECTED and RECORDED here, not enforced: nothing is taken from anyone
 * because of what is stored on an application. Money only moves under the vehicle payment plan an administrator approves (category B,
 * which the driver then accepts again in the app) or the assignment a business makes (category C).
 *
 *   A  My Car — Fully Paid            the driver confirms the car is paid for; no vehicle deduction applies.
 *   B  My Car — Payment in Progress   the driver accepts the share of earnings proposed (the application's own share and balance).
 *   C  Business Vehicle               the driver acknowledges the business's terms: who, the daily amount, the deadline, any separate revenue
 *                                      share, and what failing to pay can lead to.
 *   (the 9jaRide plan has no vehicle agreement.)
 *
 * What is stored is the exact terms (and the wording the driver was shown), so a later change to the wording or the settings never rewrites
 * what an earlier driver agreed to. The business revenue share is kept apart from the daily payment on purpose: they are not the same thing.
 * Refunds and reversals of a repayment are not handled by this record (see docs/VEHICLE_PAYMENT_PLANS.md).
 */
export const AGREEMENT_VERSION = 1;

export interface AgreementInput {
  /** The driver explicitly ticked "I understand and accept". Never assumed. */
  accepted?: boolean;
  /** Category A: the driver confirms the car is fully paid for. */
  fullyPaid?: boolean;
  /** Category C. */
  business?: {
    name?: string;
    plate?: string;
    model?: string;
    dailyAmountKobo?: number;
    deadline?: string;
    otherObligations?: string;
    revenueShare?: { applies?: boolean; percent?: number; terms?: string };
  };
}

export const FULLY_PAID_TEXT = 'My car is fully paid for. No vehicle repayment deduction applies to me. The 9jaRide service charge and my other earnings deductions still apply.';

export const BUSINESS_CONSEQUENCE_TEXT = 'I must pay the agreed amount every day by the agreed deadline. If I fail to meet the agreed payment obligation, the business may collect the vehicle, in line with my agreement with the business and the law. 9jaRide does not collect vehicles: this is between me and the business.';

export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export function paymentInProgressText(bps: number, owedKobo: number): string {
  return `I agree that ${bps / 100}% of my daily earnings, worked out after the 9jaRide service charge and tax, will be set aside every day toward the ${naira(owedKobo)} I still owe on my vehicle, until it is paid. The share is recorded for me alone and can be changed only by agreement; nothing is taken until I accept the terms an administrator approves.`;
}

export interface AgreementSnapshot {
  version: number;
  arrangement: string;
  accepted: true;
  /** The terms, as data. */
  terms: Record<string, unknown>;
  /** The wording the driver was shown, as it applied to them. */
  text: string;
}

const bad = (message: string) => new BadRequestException({ code: 'agreement_invalid', message });

/** Checks what the driver sent for the arrangement they chose and returns what to keep, or null when the arrangement has no agreement. */
export function buildAgreement(arrangement: string, input: AgreementInput | undefined, ctx: { deductionBps?: number | null; outstandingKobo?: number | null }): AgreementSnapshot | null {
  const needsAgreement = arrangement === 'own' || arrangement === 'own_payment_plan' || arrangement === 'business_vehicle';
  if (!needsAgreement) return null;
  if (input?.accepted !== true) throw bad('read the terms and tick the box to accept them before you continue');

  if (arrangement === 'own') {
    if (input.fullyPaid !== true) throw bad('confirm that your car is fully paid for');
    return { version: AGREEMENT_VERSION, arrangement, accepted: true, terms: { fullyPaid: true, vehicleRepayment: 'none' }, text: FULLY_PAID_TEXT };
  }

  if (arrangement === 'own_payment_plan') {
    const bps = ctx.deductionBps, owed = ctx.outstandingKobo;
    if (!bps || !owed) throw bad('say what you still owe and the share of earnings you agree to');
    return {
      version: AGREEMENT_VERSION, arrangement, accepted: true,
      terms: { outstandingKobo: owed, shareBps: bps, currency: 'NGN', frequency: 'daily', basis: 'daily earnings after the service charge and tax', proposedByDriver: true },
      text: paymentInProgressText(bps, owed),
    };
  }

  // business vehicle
  const b = input.business ?? {};
  const name = (b.name ?? '').trim();
  if (name.length < 2 || name.length > 120) throw bad('enter the name of the business or fleet owner');
  const daily = b.dailyAmountKobo;
  if (!Number.isSafeInteger(daily) || (daily as number) < 100 || (daily as number) > 1_000_000_000) throw bad('enter the amount the business expects you to pay each day');
  const deadline = (b.deadline ?? '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline)) throw bad('enter the time each day by which the payment is due, like 18:00');
  let plate: string | null = null;
  if ((b.plate ?? '').trim()) {
    try { plate = parsePlate(b.plate!); } catch { throw bad('the vehicle plate number is not valid'); }
  }
  const model = (b.model ?? '').trim().slice(0, 80) || null;
  const other = (b.otherObligations ?? '').trim().slice(0, 500) || null;
  const rs = b.revenueShare;
  let revenueShare: Record<string, unknown> = { applies: false };
  if (rs?.applies === true) {
    const pct = rs.percent, terms = (rs.terms ?? '').trim().slice(0, 500);
    if (pct !== undefined && (typeof pct !== 'number' || !(pct > 0 && pct <= 90))) throw bad('the revenue share must be between 0.01% and 90%');
    if (pct === undefined && terms.length < 5) throw bad('say what the business revenue share is: a percentage, or its terms');
    revenueShare = { applies: true, ...(pct !== undefined ? { percent: pct } : {}), ...(terms ? { terms } : {}) };
  } else if (rs?.applies === undefined || rs?.applies === null) {
    throw bad('say whether the business takes a separate revenue share');
  }
  const terms = { businessName: name, vehicle: { plate, model }, dailyAmountKobo: daily, currency: 'NGN', frequency: 'daily', deadline, otherObligations: other, revenueShare, confirmedByBusiness: false };
  const share = revenueShare.applies ? ` The business also takes a separate revenue share${revenueShare.percent ? ` of ${revenueShare.percent}%` : ''}${revenueShare.terms ? ` (${revenueShare.terms})` : ''}, which is not part of the daily payment.` : ' No separate revenue share applies.';
  const text = `${name} expects me to pay ${naira(daily as number)} every day by ${deadline}.${share}${other ? ` Other obligations: ${other}.` : ''} ${BUSINESS_CONSEQUENCE_TEXT}`;
  return { version: AGREEMENT_VERSION, arrangement, accepted: true, terms, text };
}
