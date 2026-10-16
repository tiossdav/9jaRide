import { cleanPlate, dailyKobo, dailyOk, deadlineOk, owedOk, plateOk, shareOk } from "@/lib/applyRules";
import type { Draft } from "./draft";
import type { Problems } from "./validate";

/**
 * The vehicle agreement a driver accepts while applying. It is collected and recorded here, never assumed: the box is only ever ticked by the driver, and the tick
 * belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
 * (The server checks all of this again and keeps the exact terms, the wording and the time.)
 */
export type AgreementKind = "none" | "fully_paid" | "payment_plan" | "business";

export const agreementKind = (arrangement: string): AgreementKind =>
  arrangement === "own" ? "fully_paid" : arrangement === "own_payment_plan" ? "payment_plan" : arrangement === "business_vehicle" ? "business" : "none";

export const FULLY_PAID_STATEMENT = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply.";
export const BUSINESS_CONSEQUENCE = "You are responsible for paying the agreed amount every day by the agreed deadline. If you fail to meet the agreed payment obligation, the business may collect the vehicle, in line with your agreement with the business and the law. 9jaRide does not collect vehicles: this is an agreement between you and the business.";

/** The terms on the screen, as one string. The tick is valid only while this is unchanged. */
export function agreementSig(d: Draft): string {
  switch (agreementKind(d.arrangement)) {
    case "fully_paid": return "own";
    case "payment_plan": return `plan|${d.owed.trim()}|${d.share.trim()}`;
    case "business": return JSON.stringify(["biz", d.bizName.trim(), cleanPlate(d.bizPlate), d.bizModel.trim(), d.bizDaily.trim(), d.bizDeadline, d.bizOther.trim(), d.revApplies, d.revPercent.trim(), d.revTerms.trim()]);
    default: return "";
  }
}

export const isAccepted = (d: Draft) => agreementKind(d.arrangement) !== "none" && d.agreedSig !== "" && d.agreedSig === agreementSig(d);

export function agreementProblems(d: Draft): Problems {
  const p: Problems = {};
  const kind = agreementKind(d.arrangement);
  if (kind === "business") {
    if (d.bizName.trim().length < 2) p.bizName = "Enter the name of the business or fleet owner.";
    if (d.bizPlate.trim() && !plateOk(d.bizPlate)) p.bizPlate = "The plate number must look like ABC-123XY.";
    if (!dailyOk(d.bizDaily)) p.bizDaily = "Enter the amount the business expects you to pay each day.";
    if (!deadlineOk(d.bizDeadline)) p.bizDeadline = "Choose the time each day by which the payment is due.";
    if (d.revApplies === "") p.revApplies = "Say whether the business takes a separate revenue share.";
    if (d.revApplies === "yes") {
      const n = Number(d.revPercent);
      if (d.revPercent.trim() !== "" && !(Number.isFinite(n) && n > 0 && n <= 90)) p.revPercent = "The revenue share must be between 0.01% and 90%.";
      if (d.revPercent.trim() === "" && d.revTerms.trim().length < 5) p.revTerms = "Say what the business revenue share is: a percentage, or its terms.";
    }
  }
  if (kind === "payment_plan" && (!owedOk(d.owed) || !shareOk(d.share))) p.agreed = "Enter what you still owe and the share of your earnings above first.";
  if (kind !== "none" && !Object.keys(p).length && !isAccepted(d)) p.agreed = kind === "fully_paid" ? "Confirm that your car is fully paid for." : "Read the terms and tick the box to accept them.";
  return p;
}

/** What the server takes as the agreement. Nothing is sent unless the driver ticked for the terms as they stand. */
export function agreementPayload(d: Draft) {
  const kind = agreementKind(d.arrangement);
  if (kind === "none" || !isAccepted(d)) return undefined;
  if (kind === "fully_paid") return { accepted: true, fullyPaid: true };
  if (kind === "payment_plan") return { accepted: true };
  return {
    accepted: true,
    business: {
      name: d.bizName.trim(), ...(d.bizPlate.trim() ? { plate: cleanPlate(d.bizPlate) } : {}), ...(d.bizModel.trim() ? { model: d.bizModel.trim() } : {}),
      dailyAmountKobo: dailyKobo(d.bizDaily), deadline: d.bizDeadline, ...(d.bizOther.trim() ? { otherObligations: d.bizOther.trim() } : {}),
      revenueShare: d.revApplies === "yes"
        ? { applies: true, ...(d.revPercent.trim() ? { percent: Number(d.revPercent) } : {}), ...(d.revTerms.trim() ? { terms: d.revTerms.trim() } : {}) }
        : { applies: false },
    },
  };
}

export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
