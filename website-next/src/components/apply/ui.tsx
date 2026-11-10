"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { DatePicker } from "./DatePicker";
import { formatMoneyInput } from "@/lib/money";
import { capitaliseWords } from "@/lib/text";
import type { Availability } from "./draft";

/** The look of the driver form: small, calm, dark green like the rest of the site. */
const inputBase =
  // 16px on phones: iPhone Safari zooms the whole page in when a field with smaller text is focused, and leaves it zoomed and distorted.
  // From the small-tablet width up the original 14px look is kept.
  "h-11 min-w-0 flex-1 rounded-[10px] border bg-deep px-3.5 text-[16px] text-[#eaf5ee] sm:text-[14px] outline-none transition-[border-color,box-shadow] motion-reduce:transition-none placeholder:text-quiet focus-visible:outline-none focus:ring-[3px]";
/** Idle, hover and focus show clearly; a field with a problem stays red while it has focus; a checked-and-free number stays green. */
const inputState = {
  idle: "border-line hover:border-[#2a4a37] focus:border-neon focus:ring-neon/20",
  bad: "border-[#ff6b6b] focus:border-[#ff6b6b] focus:ring-[#ff6b6b]/20",
  ok: "border-[#2f7a45] focus:border-neon focus:ring-neon/20",
  // not editable: no hover or focus glow, a flatter look and the "not allowed" cursor, still readable
  disabled: "cursor-not-allowed border-line bg-[#0b140e] text-quiet opacity-70",
  readOnly: "border-dashed border-line bg-[#0b140e] text-[#c9dccf] focus:border-line focus:ring-0",
} as const;

export function Card({ children }: { children: ReactNode }) {
  return <section className="flex flex-col gap-[18px] rounded-2xl border border-line bg-panel p-6 sm:p-7">{children}</section>;
}

export function CardHead({ step, total, title, intro }: { step?: number; total?: number; title: string; intro?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {step ? <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">STEP {step} OF {total}</span> : null}
      <h2 className="display text-[26px] leading-[1.15]">{title}</h2>
      {intro ? <p className="text-[14px] leading-[1.55] text-soft">{intro}</p> : null}
    </div>
  );
}

/** A message under a field. */
export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <span className="text-[12px] text-[#ff8a8a]" role="alert">{children}</span> : null;
}

/** What `Field` shows for the live check of a number against the other drivers. */
export const availabilityStatus = (a: Availability): "ok" | "checking" | "taken" | null => (a === "ok" || a === "checking" || a === "taken" ? a : null);

/** The live check of a number, as a small icon at the end of the box: a spinner while it asks, a green tick when the number is free, a red cross when it is taken. */
function StatusIcon({ status }: { status: "ok" | "checking" | "taken" }) {
  const base = "pointer-events-none absolute right-3.5 top-1/2 flex h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-full";
  if (status === "checking") {
    return (
      <span className={base} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" className="text-quiet motion-safe:animate-spin">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".3" strokeWidth="3" />
          <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </span>
    );
  }
  const ok = status === "ok";
  return (
    <span className={`${base} ${ok ? "bg-[#1f8a3b] text-white" : "bg-[#e24d4d] text-white"}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        {ok ? <path d="M5.5 12.5l4.2 4.2L18.5 7.5" /> : <path d="M7 7l10 10M17 7L7 17" />}
      </svg>
    </span>
  );
}

interface FieldProps {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  inputMode?: "text" | "numeric" | "tel" | "email" | "decimal";
  autoComplete?: string;
  maxLength?: number;
  hint?: ReactNode;
  error?: string | null;
  /** Shown under the field: the live check of a number against the other drivers. */
  status?: "checking" | "ok" | "taken" | null;
  okText?: string;
  prefix?: ReactNode;
  optional?: boolean;
  name?: string;
  min?: string;
  max?: string;
  /** Money: shown with thousands separators as it is typed ("whole" naira, or "decimal" for kobo). The value given to onChange is the formatted text; use amountToKobo to read it. */
  money?: "whole" | "decimal";
  /** A name, address or similar free text: every word gets a capital letter as it is typed. Never for an email, a number, a code or a password. */
  capitalise?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  /** Pressing Enter in this box does this instead of submitting the step (for a box with its own button, like the email code). */
  onEnter?: () => void;
  /** Called when the person leaves the box. */
  onBlur?: () => void;
  /** Why a disabled or read-only box cannot be edited. */
  why?: ReactNode;
}

/**
 * The form around a step. Browsers fill in saved details (and password managers fill in theirs) and do not always tell the page: some set the value
 * without an input event, some do it late, after the page has loaded. React only knows what it was told, so a filled-in box can look empty to the
 * form's state and then fail validation or be sent blank. This puts every box's real value back through React's own change path:
 *   - a moment after the form appears (browsers fill late),
 *   - when the browser reports that it autofilled a box (see "onautofillstart" in globals.css),
 *   - and just before the step is checked or sent.
 * A box whose value React already has is untouched: React only calls onChange when the box differs from what it last saw, so this causes no extra renders.
 * Browser checks are off (noValidate): the page shows its own messages. Pressing Enter does what the main button does.
 */
export function AutofillForm({ onSubmit, children, label }: { onSubmit: () => void; children: ReactNode; label?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const latest = useRef(onSubmit);
  useLayoutEffect(() => { latest.current = onSubmit; });
  const sync = useCallback(() => {
    const f = form.current;
    if (!f) return;
    for (const el of Array.from(f.elements)) {
      const typed = el instanceof HTMLInputElement && !["checkbox", "radio", "file", "button", "submit", "reset", "hidden"].includes(el.type);
      if (typed || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    }
  }, []);
  useEffect(() => {
    const timers = [150, 600, 1500, 3500].map((ms) => setTimeout(sync, ms));
    return () => timers.forEach(clearTimeout);
  }, [sync]);
  // flushSync: the page must hold what the boxes hold before the step is checked, not a render later
  return (
    <form ref={form} noValidate aria-label={label} className="flex flex-col gap-[18px]"
      onAnimationStart={(e) => { if (e.animationName === "onautofillstart") sync(); }}
      onSubmit={(e: FormEvent) => { e.preventDefault(); flushSync(sync); latest.current(); }}>
      {children}
    </form>
  );
}

export function Field({ label, value, onChange, placeholder, type = "text", inputMode, autoComplete, maxLength, hint, error, status, okText, prefix, optional, name, min, max, money, capitalise, disabled, readOnly, onEnter, onBlur, why }: FieldProps) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const isDate = type === "date";
  // A browser can fill this box while the page is still only HTML, before this code runs. React then takes what is in the box as its starting point and
  // never reports it, so the box would show the text while the form's state stays empty. Hand it over once, when the box comes alive and the state is empty.
  useEffect(() => {
    const el = box.current;
    if (el && value === "" && el.value !== "") onChange(el.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arrival only
  }, []);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[12.5px] font-semibold text-soft">
        {label}{optional ? <span className="ml-1 font-medium text-quiet">(optional)</span> : null}
      </label>
      <div className="flex gap-2">
        {prefix}
        <div className="relative flex min-w-0 flex-1">
          {isDate ? (
            <DatePicker id={id} name={name} value={value} onChange={onChange} min={min} max={max} placeholder={placeholder} disabled={disabled || readOnly} invalid={!!error} describedBy={`${id}-n`}
              label={typeof label === "string" ? label : "Date"}
              className={`${inputBase} w-full ${disabled ? inputState.disabled : readOnly ? inputState.readOnly : error ? inputState.bad : status === "ok" ? inputState.ok : inputState.idle}`} />
          ) : <input
            ref={box} id={id} name={name} type={type} min={min} max={max} inputMode={inputMode} autoComplete={autoComplete ?? "off"} maxLength={maxLength} autoCapitalize={capitalise ? "words" : type === "email" ? "none" : undefined}
            onBlur={onBlur}
            onKeyDown={onEnter ? (e: ReactKeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } } : undefined}
            value={value} placeholder={placeholder} disabled={disabled} readOnly={readOnly}
            onChange={(e) => {
              if (capitalise && !money) {
                const el = e.target;
                const typed = el.value;
                const fixed = capitaliseWords(typed);
                onChange(fixed);
                // the box is rewritten when a letter changes case, which moves the cursor to the end: put it back
                if (fixed !== typed) { const at = el.selectionStart ?? fixed.length; requestAnimationFrame(() => { try { box.current?.setSelectionRange(at, at); } catch { /* not supported here */ } }); }
                return;
              }
              if (!money) { onChange(e.target.value); return; }
              // format as it is typed and put the cursor back where it was, so editing in the middle does not jump to the end
              const el = e.target;
              const f = formatMoneyInput(el.value, el.selectionStart ?? el.value.length, money === "decimal");
              onChange(f.text);
              requestAnimationFrame(() => { try { box.current?.setSelectionRange(f.caret, f.caret); } catch { /* not supported here */ } });
            }}
            aria-invalid={error ? true : undefined} aria-describedby={`${id}-n`}
            className={`${inputBase} ${status && !isDate ? "pr-11" : ""} ${isDate ? "w-full pr-11 [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:hidden" : ""} ${disabled ? inputState.disabled : readOnly ? inputState.readOnly : error ? inputState.bad : status === "ok" ? inputState.ok : inputState.idle}`}
          />}
          {status && !isDate ? <StatusIcon status={status} /> : null}
        </div>
      </div>
      <div id={`${id}-n`} className="min-h-[1px] text-[12px] leading-[1.45]">
        {error ? <ErrorText>{error}</ErrorText>
          : status === "ok" && okText ? <span className="text-neon-soft">{okText}</span>
          : (disabled || readOnly) && why ? <span className="text-quiet">{why}</span>
          : hint ? <span className="text-quiet">{hint}</span> : null}
        {/* the icon is for the eyes; this says the same to a screen reader */}
        {status ? <span className="sr-only" role="status">{status === "checking" ? "Checking" : status === "ok" ? (okText ?? "Available") : "Already registered"}</span> : null}
      </div>
    </div>
  );
}

/** One button look for the whole form: the big ones under a step, the small ones inside a card. */
export function buttonClass(kind: "primary" | "ghost" = "primary", size: "normal" | "small" = "normal") {
  // a long label wraps inside the button instead of running out of it; the height grows with it but never drops below a comfortable tap size
  const shape = size === "small" ? "min-h-10 px-5 py-2 text-[13.5px]" : "min-h-11 px-6 py-2.5 text-[14.5px]";
  const look = kind === "primary" ? "bg-neon text-[#021006] hover:brightness-110" : "border border-[#2a4a37] text-[#eaf5ee] hover:border-neon";
  return `inline-flex min-w-0 max-w-full items-center justify-center rounded-full text-center font-bold leading-snug transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-neon/40 disabled:cursor-not-allowed disabled:opacity-45 ${shape} ${look}`;
}

export function Btn({ children, onClick, kind = "primary", disabled, type = "button", full }: { children: ReactNode; onClick?: () => void; kind?: "primary" | "ghost"; disabled?: boolean; type?: "button" | "submit"; full?: boolean }) {
  return <button type={type} onClick={onClick} disabled={disabled} className={`${buttonClass(kind)} ${full ? "w-full" : ""}`}>{children}</button>;
}

export function Buttons({ children }: { children: ReactNode }) {
  // side by side when there is room, one above the other (the main action first) on a narrow phone, so neither label is squeezed
  return <div className="flex flex-col-reverse gap-3 pt-1 min-[430px]:flex-row min-[430px]:items-center min-[430px]:justify-between [&>*]:w-full min-[430px]:[&>*]:w-auto">{children}</div>;
}

export function Notice({ children, tone = "bad" }: { children: ReactNode; tone?: "bad" | "info" | "warn" }) {
  const look = tone === "bad" ? "border-[#7a2f2f] bg-[#2a1313] text-[#ffb0b0]" : tone === "warn" ? "border-[#6b5420] bg-[#241d0b] text-[#f2c14e]" : "border-line bg-deep text-soft";
  return <div role={tone === "bad" ? "alert" : "status"} className={`rounded-[10px] border px-3.5 py-2.5 text-[13px] leading-[1.5] ${look}`}>{children}</div>;
}

export function Pills<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { code: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2.5">
      {options.map((o) => (
        <button key={o.code} type="button" aria-pressed={value === o.code} onClick={() => onChange(o.code)}
          className={`h-10 flex-1 rounded-full border text-[14px] transition ${value === o.code ? "border-2 border-neon bg-[#0d2b1c] font-bold text-[#eaf5ee]" : "border-line bg-deep font-semibold text-soft hover:border-[#2a4a37]"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * One way to drive. Only the title shows; the description sits behind a small information icon that opens on a press or tap (and on hover with a mouse),
 * and closes on a second press, Escape, or a press anywhere else. The icon is a separate button laid over the card, never inside the choice button, so
 * opening an explanation never selects the option, and the panel opens inside the card's width so a small screen never clips it.
 */
export function ChoiceCard({ title, info, selected, onSelect }: { title: string; info: string; selected: boolean; onSelect: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={wrap} className="relative" onMouseLeave={() => setOpen(false)}>
      <button type="button" role="radio" aria-checked={selected} onClick={onSelect} aria-label={title}
        className={`absolute inset-0 z-0 rounded-[14px] transition motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-neon/40 ${selected ? "border-2 border-neon bg-[#0d2b1c]" : "border border-line bg-deep hover:border-[#2a4a37]"}`} />
      <div className="pointer-events-none relative z-10 flex items-center gap-3.5 p-4">
        <span className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-neon" : "border-[#3a5644]"}`}>
          {selected ? <span className="h-2 w-2 rounded-full bg-neon" /> : null}
        </span>
        <span className="min-w-0 flex-1 text-[15px] font-bold leading-snug">{title}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} onMouseEnter={() => setOpen(true)} aria-expanded={open} aria-controls={panelId} aria-label={`About ${title}`}
          className="pointer-events-auto -my-2 -mr-2 ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-soft transition hover:text-neon focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-neon/40 motion-reduce:transition-none">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><path d="M12 11v5.5M12 7.6v.2" /></svg>
        </button>
      </div>
      {open ? (
        <div id={panelId} role="note" className="absolute inset-x-3 top-[calc(100%-6px)] z-30 rounded-[12px] border border-[#2a4a37] bg-[#0b140e] px-3.5 py-3 text-[13px] leading-[1.5] text-[#eaf5ee] shadow-lg">
          {info}
          <button type="button" onClick={() => setOpen(false)} className="mt-2 block text-[12px] font-semibold text-neon-soft underline underline-offset-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-neon/40">Close</button>
        </div>
      ) : null}
    </div>
  );
}

export function Check({ size = 12 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#021006" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
}

export function StepList({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex flex-col gap-3.5" aria-label="Your progress">
      {steps.map((label, i) => {
        const done = i < current, now = i === current;
        return (
          <li key={label} className="flex items-center gap-3" aria-current={now ? "step" : undefined}>
            <span className={`flex h-[26px] w-[26px] items-center justify-center rounded-full text-[12px] font-bold ${done ? "bg-neon" : now ? "border-2 border-neon text-neon" : "border border-line font-semibold text-quiet"}`}>
              {done ? <Check /> : i + 1}
            </span>
            <span className={`text-[14px] ${now ? "font-bold" : done ? "" : "text-quiet"}`}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A document slot: opens the browser's file box. (The camera-only photos use `CameraButton` instead.) */
export function UploadButton({ label, accept, onFile, busy, kind = "ghost" }: { label: string; accept: string; onFile: (f: File) => void; busy?: boolean; kind?: "primary" | "ghost" }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
      <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={buttonClass(kind, "small")}>{busy ? "Uploading..." : label}</button>
    </>
  );
}

export function DocCard({ title, done, note, children }: { title: string; done?: boolean; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3.5 rounded-[14px] border border-line bg-deep p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15.5px] font-bold">{title}</span>
        {done ? <span className="rounded-full border border-neon bg-[#0d2b1c] px-2.5 py-0.5 text-[11.5px] font-bold text-neon">Uploaded</span> : null}
      </div>
      {note ? <div className="text-[13px] leading-[1.5] text-soft">{note}</div> : null}
      {children}
    </div>
  );
}

/** A document that is already uploaded: its name and the control that replaces it. */
export function FileRow({ name, action }: { name: string; action: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-[12px] border-[1.5px] border-neon bg-panel px-3.5 py-2.5">
      <span className="h-8 w-8 shrink-0 rounded-lg bg-line" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{name}</span>
      {action}
    </div>
  );
}
