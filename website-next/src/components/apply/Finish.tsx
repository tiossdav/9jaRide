"use client";

import Image from "next/image";
import Link from "next/link";
import type { ExistingApplication } from "@/lib/driverApi";
import { SITE, STORES } from "@/lib/site";
import { Btn, Card, Check } from "./ui";

function AppButton() {
  return STORES.driverAndroid.live
    ? <a href={STORES.driverAndroid.href} className="inline-flex h-11 items-center justify-center rounded-full bg-neon px-6 text-[14.5px] font-bold text-[#021006]">Get the driver app</a>
    : <span className="inline-flex h-11 items-center justify-center rounded-full border border-[#2a4a37] px-6 text-[14px] font-semibold text-muted">Driver app: coming soon</span>;
}

/** Shown right after the application is sent. */
export function Done({ email, updated }: { email: string; updated?: boolean }) {
  return (
    <Card>
      <div className="flex flex-col items-center gap-4 text-center">
        <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} className="h-9 w-auto" />
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-neon"><Check size={26} /></span>
        <div className="flex flex-col gap-2">
          <h2 className="display text-[28px] leading-[1.15]">{updated ? "Your changes are with us" : "Thank you for signing up"}</h2>
          <p className="text-[16px] font-semibold">{updated ? "Our agents will look at what you updated." : "Our agents will review your application."}</p>
          <p className="text-[14px] leading-[1.6] text-muted">We will email you as soon as there is a decision. You can close this page and come back later by signing in; we will keep your place.</p>
        </div>
        <ol className="flex w-full flex-col gap-3 rounded-[14px] border border-line bg-deep p-4 text-left">
          {[
            ["We check your documents.", "Your NIN, licence and vehicle are reviewed by our team."],
            ["We tell you the decision.", "If something needs changing, we say exactly what."],
            ["You start driving.", "Download the 9jaRide Pro driver app and sign in with the same number."],
          ].map(([b, t], i) => (
            <li key={b} className="flex items-start gap-3">
              <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-neon text-[12px] font-bold text-[#021006]">{i + 1}</span>
              <span className="text-[13.5px] leading-[1.5] text-muted"><strong className="text-[#eaf5ee]">{b}</strong> {t}</span>
            </li>
          ))}
        </ol>
        <p className="text-[12.5px] text-quiet">We have also sent a welcome message to your phone and a confirmation email to {email}.</p>
        <div className="flex flex-wrap justify-center gap-2.5"><AppButton /><Link href="/" className="inline-flex h-11 items-center justify-center rounded-full border border-[#2a4a37] px-6 text-[14.5px] font-semibold hover:border-neon">Back to home</Link></div>
      </div>
    </Card>
  );
}

const WORDS: Record<string, { title: string; text: string }> = {
  SUBMITTED: { title: "Your application is under review", text: "Our agents are checking it. We will email you as soon as there is a decision. There is nothing more you need to do." },
  CHANGES_REQUESTED: { title: "We need a few changes", text: "Update only what we asked for below. Everything else stays as you sent it." },
  APPROVED: { title: "You are approved", text: "Congratulations! Download the 9jaRide Pro driver app and sign in with this number to get started." },
  REJECTED: { title: "We could not approve your application", text: "" },
};

/** A driver who comes back after applying sees where it stands. */
export function Status({ app, onSignOut, onUpdate }: { app: ExistingApplication; onSignOut: () => void; onUpdate?: () => void }) {
  const w = WORDS[app.status] ?? { title: "Your application is with us", text: "We will be in touch by email." };
  return (
    <Card>
      <div className="flex flex-col gap-3.5">
        <Image src="/images/logo.png" alt="9jaRide Pro" width={800} height={321} className="h-8 w-auto self-start" />
        <h2 className="display text-[26px] leading-[1.15]">{w.title}</h2>
        {w.text ? <p className="text-[14px] leading-[1.6] text-muted">{w.text}</p> : null}
        {app.reviewNote && (app.status === "CHANGES_REQUESTED" || app.status === "REJECTED") ? (
          <div className="rounded-[12px] border border-line bg-deep p-3.5"><div className="text-[12px] font-semibold text-quiet">{app.status === "REJECTED" ? "Reason" : "What we need"}</div><p className="mt-1 text-[14px] leading-[1.55]">{app.reviewNote}</p></div>
        ) : null}
        <div className="flex flex-wrap gap-2.5 pt-1">{app.status === "CHANGES_REQUESTED" && onUpdate ? <Btn onClick={onUpdate}>Update my application</Btn> : <AppButton />}<Btn kind="ghost" onClick={onSignOut}>Sign out</Btn></div>
        <p className="text-[12.5px] text-quiet">Questions? Write to <a className="text-neon-soft underline" href={`mailto:${SITE.email}`}>{SITE.email}</a>.</p>
      </div>
    </Card>
  );
}

export function WrongKind({ onBack }: { onBack: () => void }) {
  return (
    <Card>
      <h2 className="display text-[24px] leading-[1.15]">This number is a rider account</h2>
      <p className="text-[14px] leading-[1.6] text-muted">It is already registered to ride with 9jaRide, and one number cannot be both. Use a different number to drive with us.</p>
      <div><Btn onClick={onBack}>Use another number</Btn></div>
    </Card>
  );
}
