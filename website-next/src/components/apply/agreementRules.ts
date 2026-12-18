import { owedOk, payShareOk } from "@/lib/applyRules";
import type { Draft } from "./draft";
import type { Problems } from "./validate";

/**
 * The vehicle agreement a driver accepts while applying. It is collected and recorded, never assumed: the box is only ever ticked by the driver, and the tick
 * belongs to the exact terms on the screen. Change a figure after ticking and the tick is gone, so nobody accepts terms they did not see.
 * (The server checks all of this again and keeps the exact terms, the wording and the time.)
 * A business vehicle has no agreement here: the driver enters nothing, an administrator assigns the vehicle and the business's default plan applies.
 */
export type AgreementKind = "none" | "fully_paid" | "payment_plan";

export const agreementKind = (arrangement: string): AgreementKind =>
  arrangement === "own" ? "fully_paid" : arrangement === "own_payment_plan" ? "payment_plan" : "none";

export const FULLY_PAID_STATEMENT = "No vehicle repayment deduction applies to you. The 9jaRide service charge and your other earnings deductions still apply.";

/** The terms on the screen, as one string. The tick is valid only while this is unchanged. */
export function agreementSig(d: Draft): string {
  switch (agreementKind(d.arrangement)) {
    case "fully_paid": return "own";
    case "payment_plan": return `plan|${d.owed.trim()}|${d.share.trim()}`;
    default: return "";
  }
}

export const isAccepted = (d: Draft) => agreementKind(d.arrangement) !== "none" && d.agreedSig !== "" && d.agreedSig === agreementSig(d);

export function agreementProblems(d: Draft): Problems {
  const p: Problems = {};
  const kind = agreementKind(d.arrangement);
  if (kind === "payment_plan" && (!owedOk(d.owed) || !payShareOk(d.share))) p.agreed = "Enter what you still owe and the share of your earnings above first.";
  if (kind !== "none" && !Object.keys(p).length && !isAccepted(d)) p.agreed = kind === "fully_paid" ? "Confirm that your car is fully paid for." : "Read the terms and tick the box to accept them.";
  return p;
}

/** What the server takes as the agreement. Nothing is sent unless the driver ticked for the terms as they stand. */
export function agreementPayload(d: Draft) {
  const kind = agreementKind(d.arrangement);
  if (kind === "none" || !isAccepted(d)) return undefined;
  return kind === "fully_paid" ? { accepted: true, fullyPaid: true } : { accepted: true };
}

export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
