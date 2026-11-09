"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, registerDriver, requestCode, sessionStore, verifyCode } from "@/lib/driverApi";
import type { CodeChannel, CodeSent } from "@/lib/driverApi";
import { nationalPhone, onlyDigits, phoneOk, spacedPhone } from "@/lib/applyRules";
import { AutofillForm, Btn, Buttons, Card, CardHead, Field, Notice, Pills } from "./ui";

const METHODS = [{ code: "sms", label: "Text message" }, { code: "email", label: "Email" }] as const;

const maskedPhone = (d: string) => `${d.slice(0, 3)} *** ${d.slice(-4)}`;

/** Step 1: make an account (or sign in to carry on), then confirm the phone number with a code. Calls onSignedIn once a DRIVER is signed in. */
export function AccountFlow({ initialMode, onSignedIn, onWrongKind, onModeChange }: { initialMode: "create" | "signin"; onSignedIn: (name: string) => void; onWrongKind: () => void; onModeChange?: (mode: "create" | "signin") => void }) {
  const [mode, setMode] = useState<"create" | "signin">(initialMode);
  // the page around this form shows a progress bar only while the person is creating an account, so it needs to know which one this is
  useEffect(() => { onModeChange?.(mode); }, [mode, onModeChange]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [method, setMethod] = useState<CodeChannel>("sms");
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offerSignIn, setOfferSignIn] = useState(false);
  const [wait, setWait] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  // Proof that the code was accepted, kept while creating the account fails for a reason that passes (a bad connection): trying again then uses it,
  // instead of the used-up code, so the person does not need (and we do not pay for) another text message.
  const ticket = useRef<string | null>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  useEffect(() => { if (sent) codeInput.current?.focus(); }, [sent]);

  const creating = mode === "create";

  async function ask(channel: CodeChannel) {
    if (inFlight.current) return; // a second tap while a code is on its way must not send a second one
    setError(null); setOfferSignIn(false);
    if (creating && name.trim().length < 2) return setError("Enter your full name.");
    if (!phoneOk(phone)) return setError("Enter your 11-digit mobile number.");
    inFlight.current = true; setBusy(true);
    try {
      const s = await requestCode(phone, channel, creating ? "signup" : "signin");
      ticket.current = null;
      setSent(s); setCode(""); setWait(s.resendAfterSeconds); setMethod(channel);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "phone_registered") setOfferSignIn(true);
      if (err.code === "email_code_unavailable") setMethod("sms");
      if (err.code === "otp_cooldown" && typeof err.body?.retryAfterSeconds === "number") setWait(err.body.retryAfterSeconds as number);
      setError(err.message || "Could not send the code. Please try again.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function verify(value: string) {
    if (inFlight.current || !sent || value.length !== sent.codeLength) return;
    inFlight.current = true; setBusy(true); setError(null);
    try {
      // the code was already accepted and only creating the account failed: finish that with the same proof
      if (ticket.current && creating) { await registerDriver(ticket.current, name.trim()); ticket.current = null; onSignedIn(name.trim()); return; }
      const v = await verifyCode(phone, value);
      if (v.kind === "register") {
        if (!creating) { setSent(null); setCode(""); setMode("create"); setError("There is no driver account for this number yet. Add your name below to create one."); return; }
        ticket.current = v.ticket;
        await registerDriver(v.ticket, name.trim());
        ticket.current = null;
        onSignedIn(name.trim());
      } else if (v.role !== "driver") {
        sessionStore.clear(); setSent(null); setCode("");
        onWrongKind();
      } else onSignedIn(name.trim());
    } catch (e) {
      const err = e as ApiError;
      if (ticket.current && (err.isNetwork || err.status >= 500)) {
        // the account was not created, but the code is still good: keep it on screen so "Verify and continue" can try again
        setError(err.message || "We could not create your account. Please try again.");
        return;
      }
      const expired = !!ticket.current && err.status === 401;
      ticket.current = null;
      setCode("");
      setError(expired ? "That code has expired. Ask for a new one." : err.message || "That code did not work. Please try again.");
    } finally { inFlight.current = false; setBusy(false); }
  }

  if (sent) {
    const n = sent.codeLength;
    return (
      <Card>
        <CardHead step={creating ? 1 : undefined} total={6} title={creating ? "Confirm your number" : "Enter your code"}
          intro={<>Enter the {n}-digit code we {sent.sentTo === "email" ? "emailed to" : "texted to"} <strong className="text-[#eaf5ee]">{sent.sentTo === "email" && sent.maskedEmail ? sent.maskedEmail : maskedPhone(phone)}</strong>.{" "}
            <button type="button" className="font-bold text-neon-soft hover:text-neon" onClick={() => { ticket.current = null; setSent(null); setCode(""); setError(null); }}>Change number</button></>} />
        <div className="relative" onClick={() => codeInput.current?.focus()}>
          <div className="flex gap-2.5" aria-hidden="true">
            {Array.from({ length: n }, (_, i) => (
              <span key={i} className={`flex h-[54px] w-[46px] items-center justify-center rounded-xl border bg-deep text-[24px] font-bold sm:w-[52px] ${i === Math.min(code.length, n - 1) ? "border-2 border-neon" : "border-line"}`}>{code[i] ?? ""}</span>
            ))}
          </div>
          <input
            ref={codeInput} value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={n} aria-label={`${n}-digit code`}
            onChange={(e) => { const v = onlyDigits(e.target.value, n); setCode(v); setError(null); if (v.length === n) void verify(v); }}
            className="absolute inset-0 h-full w-full cursor-text text-[16px] opacity-0"
          />
        </div>
        {sent.testMode ? <Notice tone="info">Testing mode: enter 0000.</Notice> : null}
        {error ? <Notice>{error}</Notice> : null}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
          {wait > 0 ? <span>Resend code in {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, "0")}</span>
            : <span className="flex gap-4">
                <button type="button" disabled={busy} className="font-bold text-neon-soft hover:text-neon" onClick={() => void ask(method)}>Resend code</button>
                {!creating ? <button type="button" disabled={busy} className="font-bold text-neon-soft hover:text-neon" onClick={() => void ask(method === "sms" ? "email" : "sms")}>{method === "sms" ? "Email me the code" : "Text me the code"}</button> : null}
              </span>}
          <span className="text-quiet">Codes work for {Math.max(1, Math.round(sent.expiresInSeconds / 60))} minutes</span>
        </div>
        <Btn onClick={() => void verify(code)} disabled={busy || code.length !== n} full>{busy ? "Checking..." : creating ? "Verify and continue" : "Verify and sign in"}</Btn>
        <p className="text-[12px] leading-[1.5] text-quiet">Never share this code with anyone, including our staff.</p>
      </Card>
    );
  }

  return (
    <Card>
      <AutofillForm onSubmit={() => void ask(creating ? "sms" : method)} label={creating ? "Create your account" : "Sign in"}>
      <CardHead step={creating ? 1 : undefined} total={6} title={creating ? "Create your account" : "Sign in to continue"}
        intro={creating ? "We'll send a one-time code to confirm it's you." : "Use the number you applied with. We'll send you a one-time code."} />
      {creating ? <Field capitalise label="Full name" value={name} onChange={setName} placeholder="As on your driver's licence" autoComplete="name" name="name" /> : null}
      <Field
        label="Mobile number" value={spacedPhone(phone)} onChange={(v) => setPhone(nationalPhone(v))} placeholder="0803 000 0010" name="tel-national" type="tel" inputMode="tel" autoComplete="tel-national"
        prefix={<span className="flex h-11 items-center rounded-[10px] border border-line bg-deep px-3 text-[13.5px] font-semibold text-muted">NG +234</span>}
      />
      {!creating ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12.5px] font-semibold text-muted">Send my code by</span>
          <Pills value={method} options={METHODS} onChange={setMethod} label="Send my code by" />
          {method === "email" ? <span className="text-[12px] text-quiet">The code goes to the email address saved on your account.</span> : null}
        </div>
      ) : null}
      {error ? <Notice>{error}</Notice> : null}
      {offerSignIn ? <Btn kind="ghost" onClick={() => { setMode("signin"); setError(null); setOfferSignIn(false); }}>Sign in instead</Btn> : null}
      <Buttons>
        <button type="button" className="text-[13px] font-semibold text-neon-soft hover:text-neon" onClick={() => { setMode(creating ? "signin" : "create"); setError(null); setOfferSignIn(false); }}>
          {creating ? "Already applied? Sign in" : "New here? Create an account"}
        </button>
        <Btn type="submit" disabled={busy}>{busy ? "Sending..." : "Send code"}</Btn>
      </Buttons>
      {creating ? <p className="text-[12px] leading-[1.5] text-quiet">If this number already has an account, we&rsquo;ll tell you to sign in instead. By continuing you agree to the <a className="text-neon-soft underline" href="/terms/">Terms</a> and <a className="text-neon-soft underline" href="/privacy/">Privacy Policy</a>.</p> : null}
      </AutofillForm>
    </Card>
  );
}
