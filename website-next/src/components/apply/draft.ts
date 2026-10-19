"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { identifierAvailable } from "@/lib/driverApi";

interface Upload { id: string; name: string }

/** Everything typed so far. Kept in this browser tab (never on our servers) so a refresh does not lose it. Files are not kept, only the id of what was uploaded. */
export interface Draft {
  arrangement: string;
  dob: string; address: string; nin: string; lassdri: string; email: string;
  kinName: string; kinPhone: string; kinRelationship: string; kinAddress: string;
  category: string; plate: string; make: string; colour: string; ownerName: string; ownerPhone: string; share: string; owed: string;
  licenceNumber: string; licenceExpiry: string; insuranceNumber: string; insuranceExpiry: string;
  /** The address the server confirmed with a code. The email counts as verified only while it is exactly this. */
  emailVerified: string;
  /** The terms the driver ticked "I accept" for (see agreementRules.ts). Empty until they tick; cleared the moment a figure changes. */
  agreedSig: string;
  uploads: Record<string, Upload>;
}

export const EMPTY_DRAFT: Draft = {
  arrangement: "", dob: "", address: "", nin: "", lassdri: "", email: "",
  kinName: "", kinPhone: "", kinRelationship: "", kinAddress: "",
  category: "regular", plate: "", make: "", colour: "", ownerName: "", ownerPhone: "", share: "20", owed: "",
  licenceNumber: "", licenceExpiry: "", insuranceNumber: "", insuranceExpiry: "",
  emailVerified: "", agreedSig: "",
  uploads: {},
};

/** National identity numbers. They are saved on our server with the rest of the draft, but never in this browser's storage. */
export const KEPT_OFF_DEVICE: (keyof Draft)[] = ["nin", "lassdri"];

/** Rebuilds a draft from anything read back (the browser's copy or the server's): known fields only, strings only, so damaged or foreign data cannot get in. */
export function fromStored(raw: unknown): Draft {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Draft = { ...EMPTY_DRAFT, uploads: {} };
  for (const key of Object.keys(EMPTY_DRAFT) as (keyof Draft)[]) {
    if (key === "uploads") continue;
    const v = src[key];
    if (typeof v === "string") (out as unknown as Record<string, string>)[key] = v;
  }
  const up = src.uploads;
  if (up && typeof up === "object" && !Array.isArray(up)) {
    for (const [kind, u] of Object.entries(up as Record<string, unknown>)) {
      const f = u as { id?: unknown; name?: unknown } | null;
      if (f && typeof f.id === "string" && typeof f.name === "string") out.uploads[kind] = { id: f.id, name: f.name };
    }
  }
  return out;
}

/** What may be written to this browser: the draft without the identity numbers. */
export function forDevice(d: Draft): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...d };
  for (const k of KEPT_OFF_DEVICE) delete copy[k];
  return copy;
}

/** Tab-scoped copies from before drafts moved to the device and server. Removed on sight: they held the identity numbers in plain text. */
export function clearLegacyDraft() { try { sessionStorage.removeItem("9jaride.apply.draft"); } catch { /* nothing to clear */ } }

/** Lets the form know when a number was reported as already registered, so Continue can wait until it is changed. */
export const TakenContext = createContext<(field: string, taken: boolean) => void>(() => undefined);

export type Availability = "idle" | "checking" | "ok" | "taken";

/**
 * Asks the server, after the person stops typing, whether a NIN, LASDRI or licence number is already registered to another driver.
 * "ok" once it is known to be free, "taken" if not. A failed check says nothing ("idle"): the server checks again on submit.
 */
export function useAvailability(kind: "nin" | "lassdri" | "drivers_licence", value: string, worthChecking: boolean): Availability {
  const key = `${kind}:${value}`;
  // the last answer, and which value it was for: an answer for an older value is ignored, so nothing needs cancelling
  const [answer, setAnswer] = useState<{ key: string; free: boolean | null } | null>(null);
  const report = useContext(TakenContext);

  useEffect(() => {
    if (!worthChecking) return;
    const timer = setTimeout(async () => {
      try { setAnswer({ key, free: await identifierAvailable(kind, value) }); } catch { setAnswer({ key, free: null }); }
    }, 500);
    return () => clearTimeout(timer);
  }, [key, kind, value, worthChecking]);

  const state: Availability = !worthChecking ? "idle" : answer?.key !== key ? "checking" : answer.free === null ? "idle" : answer.free ? "ok" : "taken";
  useEffect(() => { report(kind, state === "taken"); return () => report(kind, false); }, [kind, state, report]);
  return state;
}
