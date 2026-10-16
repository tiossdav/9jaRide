import { BadRequestException } from '@nestjs/common';

/**
 * The vehicle agreement a driver accepts while applying. It is COLLECTED and RECORDED here, not enforced: nothing is taken from anyone
 * because of what is stored on an application. Money only moves under the vehicle payment plan an administrator approves (category B,
 * which the driver then accepts again in the app) or the assignment an administrator makes (category C).
 *
 *   A  My Car — Fully Paid            the driver confirms the car is paid for; no vehicle deduction applies.
 *   B  My Car — Payment in Progress   the driver accepts the share of earnings proposed (the application's own share and balance).
 *   C  Business Vehicle               nothing: the driver enters no terms. An administrator assigns the vehicle, and the business's default plan applies.
 *   (the 9jaRide plan has no vehicle agreement.)
 *
 * What is stored is the exact terms (and the wording the driver was shown), so a later change to the wording or the settings never rewrites
 * what an earlier driver agreed to.
 * Refunds and reversals of a repayment are not handled by this record (see docs/VEHICLE_PAYMENT_PLANS.md).
 */
export const AGREEMENT_VERSION = 1;

export interface AgreementInput {
  /** The driver explicitly ticked "I understand and accept". Never assumed. */
  accepted?: boolean;
  /** Category A: the driver confirms the car is fully paid for. */
  fullyPaid?: boolean;
}

export const FULLY_PAID_TEXT = 'My car is fully paid for. No vehicle repayment deduction applies to me. The 9jaRide service charge and my other earnings deductions still apply.';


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
  // A business vehicle has NO agreement at onboarding: the driver enters nothing. An administrator assigns the vehicle, and the business's default
  // repayment plan is shown to the driver after that, to be accepted as it is (fleet.service acceptAgreement).
  const needsAgreement = arrangement === 'own' || arrangement === 'own_payment_plan';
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
  return null;
}
