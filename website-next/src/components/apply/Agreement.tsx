"use client";

import type { ReactNode } from "react";
import { cleanPlate, dailyKobo, owedKobo, owedOk, shareOk, showPlate } from "@/lib/applyRules";
import { agreementKind, agreementSig, BUSINESS_CONSEQUENCE, FULLY_PAID_STATEMENT, isAccepted, naira } from "./agreementRules";
import type { Draft } from "./draft";
import { ErrorText, Field } from "./ui";
import type { Problems } from "./validate";

/** The tick box. Only the driver ever ticks it; it is kept with the exact terms on the screen, so changing a figure afterwards clears it. */
function Accept({ d, set, label, error }: { d: Draft; set: (p: Partial<Draft>) => void; label: ReactNode; error?: string }) {
  const on = isAccepted(d);
  return (
    <div className="flex flex-col gap-1.5">
      <label className={`flex cursor-pointer items-start gap-3 rounded-[12px] border bg-deep p-3.5 ${error ? "border-[#ff6b6b]" : on ? "border-[#2f7a45]" : "border-line"}`}>
        <input type="checkbox" checked={on} onChange={(e) => set({ agreedSig: e.target.checked ? agreementSig(d) : "" })} className="mt-0.5 h-5 w-5 shrink-0 accent-[#7cff80]" />
        <span className="text-[13.5px] leading-[1.5] text-[#eaf5ee]">{label}</span>
      </label>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

const Box = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-3 rounded-[14px] border border-line p-4">
    <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">{title}</span>
    {children}
  </div>
);

/** What the driver must read and accept about the vehicle, for the arrangement they chose. Nothing here is pre-ticked. */
export function AgreementBlock({ d, set, problems }: { d: Draft; set: (p: Partial<Draft>) => void; problems: Problems }) {
  const kind = agreementKind(d.arrangement);
  if (kind === "none") return null;

  if (kind === "fully_paid") {
    return (
      <Box title="CONFIRM YOUR CAR">
        <p className="text-[13px] leading-[1.55] text-muted">{FULLY_PAID_STATEMENT}</p>
        <Accept d={d} set={set} error={problems.agreed} label="I confirm that my car is fully paid for." />
      </Box>
    );
  }

  if (kind === "payment_plan") {
    const ready = owedOk(d.owed) && shareOk(d.share);
    return (
      <Box title="YOUR REPAYMENT AGREEMENT">
        <p className="text-[13px] leading-[1.55] text-muted">
          An agreed percentage of your daily earnings is set aside toward the balance you owe on your car. It is worked out on what you earn <strong className="text-[#eaf5ee]">after</strong> the
          9jaRide service charge and tax, is kept in its own balance apart from your spendable wallet, and stops when the balance is paid. Our team confirms the final share
          before anything starts, and you accept it again in the driver app.
        </p>
        {ready ? (
          <div className="rounded-[10px] bg-panel px-3.5 py-3 text-[14px] leading-[1.55]">
            <strong>{d.share}%</strong> of your daily earnings toward the <strong>{naira(owedKobo(d.owed))}</strong> you still owe.
          </div>
        ) : null}
        <Accept d={d} set={set} error={problems.agreed}
          label={ready ? <>I understand and accept that <strong>{d.share}%</strong> of my daily earnings, after the service charge and tax, will be set aside toward the {naira(owedKobo(d.owed))} I still owe.</> : "I understand and accept the repayment terms above."} />
      </Box>
    );
  }

  return (
    <>
      <Box title="THE BUSINESS AND THE VEHICLE">
        <Field label="Business or fleet owner name" value={d.bizName} onChange={(v) => set({ bizName: v })} placeholder="Name of the business" error={problems.bizName} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vehicle plate number" optional value={showPlate(d.bizPlate)} onChange={(v) => set({ bizPlate: cleanPlate(v) })} placeholder="ABC-123XY" autoComplete="off" error={problems.bizPlate} hint="If you already know it." />
          <Field label="Vehicle model" optional value={d.bizModel} onChange={(v) => set({ bizModel: v })} placeholder="Toyota Sienna" />
        </div>
      </Box>
      <Box title="THE DAILY PAYMENT">
        <p className="text-[13px] leading-[1.55] text-muted">The business sets what you must pay for the vehicle each day. Currency: Nigerian naira (₦). Frequency: every day.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount to pay each day (₦)" inputMode="decimal" value={d.bizDaily} onChange={(v) => set({ bizDaily: v.replace(/[^\d.,]/g, "").slice(0, 12) })} placeholder="e.g. 15,000" error={problems.bizDaily} />
          <Field label="Pay by (time each day)" type="time" value={d.bizDeadline} onChange={(v) => set({ bizDeadline: v })} error={problems.bizDeadline} />
        </div>
        {dailyKobo(d.bizDaily) >= 100 ? (
          <div className="rounded-[10px] bg-panel px-3.5 py-3 text-[15px] font-bold leading-[1.4]">
            You pay {naira(dailyKobo(d.bizDaily))} every day{d.bizDeadline ? ` by ${d.bizDeadline}` : ""}.
          </div>
        ) : null}
        <Field label="Any other payment obligation" optional value={d.bizOther} onChange={(v) => set({ bizOther: v.slice(0, 500) })} placeholder="Anything else the business expects, written down" />
      </Box>
      <Box title="BUSINESS REVENUE SHARE (SEPARATE FROM THE DAILY PAYMENT)">
        <p className="text-[13px] leading-[1.55] text-muted">Some businesses also take a share of what you earn. That is a separate arrangement from the daily vehicle payment above.</p>
        <div role="radiogroup" aria-label="Does the business take a separate revenue share?" className="flex gap-2">
          {([["no", "No separate share"], ["yes", "Yes, a separate share"]] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={d.revApplies === v} onClick={() => set({ revApplies: v })}
              className={`h-10 flex-1 rounded-full border px-3 text-[13.5px] font-semibold ${d.revApplies === v ? "border-neon bg-neon text-[#021006]" : "border-line text-[#eaf5ee]"}`}>{label}</button>
          ))}
        </div>
        <ErrorText>{problems.revApplies}</ErrorText>
        {d.revApplies === "yes" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Share of your earnings (%)" optional inputMode="decimal" value={d.revPercent} onChange={(v) => set({ revPercent: v.replace(/[^\d.]/g, "").slice(0, 5) })} placeholder="e.g. 10" error={problems.revPercent} />
            <Field label="Its terms" optional value={d.revTerms} onChange={(v) => set({ revTerms: v.slice(0, 500) })} placeholder="How and when it is taken" error={problems.revTerms} />
          </div>
        ) : null}
      </Box>
      <Box title="WHAT HAPPENS IF YOU DO NOT PAY">
        <p className="text-[13.5px] leading-[1.55]">{BUSINESS_CONSEQUENCE}</p>
        <Accept d={d} set={set} error={problems.agreed} label="I have read the terms above, and I understand and accept them." />
      </Box>
    </>
  );
}
