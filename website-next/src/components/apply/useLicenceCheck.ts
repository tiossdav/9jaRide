"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, checkLicence } from "@/lib/driverApi";

export type LicenceState = "off" | "idle" | "checking" | "verified" | "not_found" | "pending" | "invalid" | "limit" | "unavailable";

/** The same tidy-up the server does: capitals, and spaces, dashes, dots and slashes removed. */
export const tidyLicence = (v: string) => v.toUpperCase().replace(/[\s\-/.]/g, "");
/** Shaped like a licence number (6 to 20 letters and digits). Only such a number is ever sent for checking; anything else would cost a lookup for nothing. */
export const licenceShapeOk = (n: string) => /^[A-Z0-9]{6,20}$/.test(n);

const fromServer = (s: string): LicenceState =>
  s === "verified" ? "verified" : s === "not_found" ? "not_found" : s === "pending" ? "pending" : s === "invalid_format" ? "invalid" : s === "off" ? "off" : "unavailable";

/**
 * Checks the driver's licence number against the official record as soon as they leave the box (and once when a saved form comes back with one in it).
 * The server remembers every answer, so asking again about the same number, after a reload, in another browser or after the browser was closed, costs
 * nothing and answers at once. A check that is slow or cannot finish never blocks the driver: it says so and the form carries on.
 */
export function useLicenceCheck(number: string, active: boolean) {
  const tidy = tidyLicence(number);
  const [answers, setAnswers] = useState<Record<string, { state: LicenceState; message?: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const asked = useRef(new Set<string>());

  const check = useCallback(async () => {
    if (!active || !licenceShapeOk(tidy) || asked.current.has(tidy)) return;
    asked.current.add(tidy);
    setBusy(tidy);
    try {
      const r = await checkLicence(tidy);
      setAnswers((a) => ({ ...a, [tidy]: { state: fromServer(r.status) } }));
      // a pending answer is asked about again a little later, so the tick appears without the driver doing anything
      if (r.status === "pending") setTimeout(() => asked.current.delete(tidy), 20_000);
    } catch (e) {
      asked.current.delete(tidy);
      const err = e as ApiError;
      if (err.code === "licence_check_limit") setAnswers((a) => ({ ...a, [tidy]: { state: "limit", message: err.message } }));
      else if (err.code === "session_ended") setAnswers((a) => ({ ...a, [tidy]: { state: "unavailable" } }));
      else setAnswers((a) => ({ ...a, [tidy]: { state: "unavailable" } }));
    } finally { setBusy((b) => (b === tidy ? null : b)); }
  }, [active, tidy]);

  // a saved form comes back with its licence number: read what is already known (the server does not look it up again)
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; void check(); } }, [check]);

  // a pending answer is looked at again by the next blur or by the timer above
  useEffect(() => {
    if (answers[tidy]?.state !== "pending") return;
    const t = setTimeout(() => void check(), 20_500);
    return () => clearTimeout(t);
  }, [answers, tidy, check]);

  const state: LicenceState = !active ? "off" : !licenceShapeOk(tidy) ? "idle" : busy === tidy ? "checking" : answers[tidy]?.state ?? "idle";
  return { state, message: answers[tidy]?.message, check };
}
