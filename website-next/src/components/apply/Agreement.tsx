"use client";

import type { ReactNode } from "react";
import { owedKobo, owedOk, payShareOk } from "@/lib/applyRules";
import { agreementKind, agreementSig, FULLY_PAID_STATEMENT, isAccepted, naira } from "./agreementRules";
import type { Draft } from "./draft";
import { ErrorText } from "./ui";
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
        <p className="text-[13px] leading-[1.55] text-soft">{FULLY_PAID_STATEMENT}</p>
        <Accept d={d} set={set} error={problems.agreed} label="I confirm that my car is fully paid for." />
      </Box>
    );
  }

  if (kind === "payment_plan") {
    const ready = owedOk(d.owed) && payShareOk(d.share);
    return (
      <Box title="YOUR REPAYMENT AGREEMENT">
        <p className="text-[13px] leading-[1.55] text-soft">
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

  return null;
}
