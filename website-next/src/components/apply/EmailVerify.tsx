"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, emailStatus, sendEmailCode, verifyEmailCode } from "@/lib/driverApi";
import { emailOk } from "@/lib/applyRules";
import { buttonClass, ErrorText, Field } from "./ui";

/**
 * Proves the driver owns the email address, with a code sent to it, before they go on. The address counts as verified only for the exact address
 * the server confirmed: change a letter and it must be verified again. The server enforces this when the application is sent; this is the way there.
 */
export function EmailVerify({ email, verified, onVerified }: { email: string; verified: string; onVerified: (email: string) => void }) {
  const address = email.trim().toLowerCase();
  const isVerified = !!verified && verified.toLowerCase() === address;
  const [codeLength, setCodeLength] = useState(6);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [said, setMessage] = useState<{ tone: "bad" | "ok"; text: string; for: string } | null>(null);
  // a different address means a different code, and what was said about the old one no longer applies
  const message = said && said.for === address ? said : null;
  const [wait, setWait] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sending = useRef(false);

  // the server may already know an address is verified (a driver who comes back): asked when this appears, unless the form already shows it as verified.
  // The step can appear many times as the person goes back and forth; the answer is kept for a minute (lib/driverApi.ts), so that is not many requests.
  const report = useRef(onVerified);
  useEffect(() => { report.current = onVerified; });
  const shownVerified = useRef(isVerified);
  useEffect(() => {
    if (shownVerified.current) return;
    let live = true;
    void emailStatus().then((s) => { if (live && s.verifiedEmail) report.current(s.verifiedEmail); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const countdown = useCallback((seconds: number) => {
    if (timer.current) clearInterval(timer.current);
    setWait(seconds);
    if (seconds <= 0) return;
    timer.current = setInterval(() => setWait((w) => { if (w <= 1) { if (timer.current) clearInterval(timer.current); return 0; } return w - 1; }), 1000);
  }, []);

  async function send() {
    if (sending.current) return; // a second tap while a code is on its way must not send a second one
    sending.current = true;
    setBusy("send"); setMessage(null);
    try {
      const r = await sendEmailCode(address);
      if (r.alreadyVerified) { onVerified(address); return; }
      setSentTo(address); setCode(""); setCodeLength(r.codeLength);
      setMessage({ for: address, tone: "ok", text: `We sent a code to ${address}. It works for ${Math.max(1, Math.round(r.expiresInSeconds / 60))} minutes.` });
      countdown(r.resendAfterSeconds);
    } catch (e) {
      if (e instanceof ApiError && e.code === "email_code_cooldown" && typeof e.body?.retryAfterSeconds === "number") countdown(e.body.retryAfterSeconds);
      setMessage({ for: address, tone: "bad", text: (e as Error).message || "We could not send the code. Please try again." });
    } finally { sending.current = false; setBusy(null); }
  }

  async function verify() {
    if (sending.current) return; // one request at a time, whichever button or key started it
    sending.current = true;
    setBusy("verify"); setMessage(null);
    try {
      const r = await verifyEmailCode(address, code.trim());
      onVerified(r.email);
    } catch (e) { setMessage({ for: address, tone: "bad", text: (e as Error).message || "That code did not work. Please try again." }); } finally { sending.current = false; setBusy(null); }
  }

  if (!emailOk(address)) return null;
  if (isVerified) {
    return (
      <div role="status" className="flex items-center gap-2 rounded-[10px] border border-[#2f7a45] bg-deep px-3.5 py-2.5 text-[13px] text-neon-soft">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        Email verified. You can continue.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line bg-deep p-3.5">
      <p className="text-[13px] leading-[1.5] text-muted">Verify this email address to continue. We send a code to it; typing the address is not enough.</p>
      {sentTo === address ? (
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Verification code" inputMode="numeric" autoComplete="one-time-code" name="email_code" onEnter={() => { if (busy === null && code.length >= codeLength) void verify(); }} value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} placeholder={"0".repeat(codeLength)} maxLength={6} />
          <button type="button" onClick={() => void verify()} disabled={busy !== null || code.length < codeLength} className={`${buttonClass("primary")} mb-[22px]`}>{busy === "verify" ? "Checking..." : "Verify"}</button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void send()} disabled={busy !== null || wait > 0} className={buttonClass(sentTo === address ? "ghost" : "primary", "small")}>
          {busy === "send" ? "Sending..." : wait > 0 ? `Send again in ${wait}s` : sentTo === address ? "Send a new code" : "Send verification code"}
        </button>
        {message?.tone === "ok" ? <span className="text-[12.5px] text-neon-soft" role="status">{message.text}</span> : null}
      </div>
      {message?.tone === "bad" ? <ErrorText>{message.text}</ErrorText> : null}
    </div>
  );
}
