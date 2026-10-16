"use client";

import { useId, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { Availability } from "./draft";

/** The look of the driver form: small, calm, dark green like the rest of the site. */
const inputBase =
  // 16px on phones: iPhone Safari zooms the whole page in when a field with smaller text is focused, and leaves it zoomed and distorted.
  // From the small-tablet width up the original 14px look is kept.
  "h-11 min-w-0 flex-1 rounded-[10px] border bg-deep px-3.5 text-[16px] text-[#eaf5ee] sm:text-[14px] outline-none transition-[border-color,box-shadow] placeholder:text-quiet focus-visible:outline-none focus:ring-[3px]";
/** Idle, hover and focus show clearly; a field with a problem stays red while it has focus; a checked-and-free number stays green. */
const inputState = {
  idle: "border-line hover:border-[#2a4a37] focus:border-neon focus:ring-neon/20",
  bad: "border-[#ff6b6b] focus:border-[#ff6b6b] focus:ring-[#ff6b6b]/20",
  ok: "border-[#2f7a45] focus:border-neon focus:ring-neon/20",
} as const;

export function Card({ children }: { children: ReactNode }) {
  return <section className="flex flex-col gap-[18px] rounded-2xl border border-line bg-panel p-6 sm:p-7">{children}</section>;
}

export function CardHead({ step, total, title, intro }: { step?: number; total?: number; title: string; intro?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {step ? <span className="text-[11px] font-semibold tracking-[0.12em] text-quiet">STEP {step} OF {total}</span> : null}
      <h2 className="display text-[26px] leading-[1.15]">{title}</h2>
      {intro ? <p className="text-[14px] leading-[1.55] text-muted">{intro}</p> : null}
    </div>
  );
}

/** A message under a field. */
export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <span className="text-[12px] text-[#ff8a8a]" role="alert">{children}</span> : null;
}

/** What `Field` shows for the live check of a number against the other drivers. */
export const availabilityStatus = (a: Availability): "ok" | "checking" | null => (a === "ok" || a === "checking" ? a : null);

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
  status?: "checking" | "ok" | null;
  okText?: string;
  prefix?: ReactNode;
  optional?: boolean;
  name?: string;
  min?: string;
  max?: string;
}

/** A date box opens its calendar when any part of it is pressed, not only the small icon. */
const openCalendar = (e: MouseEvent<HTMLInputElement>) => { try { e.currentTarget.showPicker?.(); } catch { /* the browser refused: the icon still works */ } };

const CalendarIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
);

export function Field({ label, value, onChange, placeholder, type = "text", inputMode, autoComplete, maxLength, hint, error, status, okText, prefix, optional, name, min, max }: FieldProps) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const isDate = type === "date";
  /** The calendar icon: opens the date picker, or at least focuses the box where the browser has no picker to open. */
  const openFromIcon = () => { const el = box.current; if (!el) return; try { el.showPicker?.(); } catch { /* refused */ } el.focus(); };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[12.5px] font-semibold text-muted">
        {label}{optional ? <span className="ml-1 font-medium text-quiet">(optional)</span> : null}
      </label>
      <div className="flex gap-2">
        {prefix}
        <div className="relative flex min-w-0 flex-1">
          <input
            ref={box} id={id} name={name} type={type} min={min} max={max} inputMode={inputMode} autoComplete={autoComplete} maxLength={maxLength}
            value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onClick={isDate ? openCalendar : undefined}
            aria-invalid={error ? true : undefined} aria-describedby={`${id}-n`}
            className={`${inputBase} ${isDate ? "w-full pr-11 [color-scheme:dark] [&::-webkit-calendar-picker-indicator]:hidden" : ""} ${error ? inputState.bad : status === "ok" ? inputState.ok : inputState.idle}`}
          />
          {isDate ? (
            <button type="button" onClick={openFromIcon} aria-label={`Open the calendar for ${typeof label === "string" ? label : "this date"}`}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-[10px] text-neon-soft hover:text-neon focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-neon/30">
              <CalendarIcon />
            </button>
          ) : null}
        </div>
      </div>
      <div id={`${id}-n`} className="min-h-[1px] text-[12px] leading-[1.45]">
        {error ? <ErrorText>{error}</ErrorText>
          : status === "checking" ? <span className="text-quiet">Checking...</span>
          : status === "ok" ? <span className="text-neon-soft">{okText ?? "Available."}</span>
          : hint ? <span className="text-quiet">{hint}</span> : null}
      </div>
    </div>
  );
}

/** One button look for the whole form: the big ones under a step, the small ones inside a card. */
export function buttonClass(kind: "primary" | "ghost" = "primary", size: "normal" | "small" = "normal") {
  const shape = size === "small" ? "h-10 px-5 text-[13.5px]" : "h-11 px-6 text-[14.5px]";
  const look = kind === "primary" ? "bg-neon text-[#021006] hover:brightness-110" : "border border-[#2a4a37] text-[#eaf5ee] hover:border-neon";
  return `inline-flex items-center justify-center rounded-full font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${shape} ${look}`;
}

export function Btn({ children, onClick, kind = "primary", disabled, type = "button", full }: { children: ReactNode; onClick?: () => void; kind?: "primary" | "ghost"; disabled?: boolean; type?: "button" | "submit"; full?: boolean }) {
  return <button type={type} onClick={onClick} disabled={disabled} className={`${buttonClass(kind)} ${full ? "w-full" : ""}`}>{children}</button>;
}

export function Buttons({ children }: { children: ReactNode }) {
  return <div className="flex items-center justify-between gap-3 pt-1">{children}</div>;
}

export function Notice({ children, tone = "bad" }: { children: ReactNode; tone?: "bad" | "info" | "warn" }) {
  const look = tone === "bad" ? "border-[#7a2f2f] bg-[#2a1313] text-[#ffb0b0]" : tone === "warn" ? "border-[#6b5420] bg-[#241d0b] text-[#f2c14e]" : "border-line bg-deep text-muted";
  return <div role={tone === "bad" ? "alert" : "status"} className={`rounded-[10px] border px-3.5 py-2.5 text-[13px] leading-[1.5] ${look}`}>{children}</div>;
}

export function Pills<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { code: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-2.5">
      {options.map((o) => (
        <button key={o.code} type="button" aria-pressed={value === o.code} onClick={() => onChange(o.code)}
          className={`h-10 flex-1 rounded-full border text-[14px] transition ${value === o.code ? "border-2 border-neon bg-[#0d2b1c] font-bold text-[#eaf5ee]" : "border-line bg-deep font-semibold text-muted hover:border-[#2a4a37]"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ChoiceCard({ title, text, selected, onSelect }: { title: string; text: string; selected: boolean; onSelect: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onSelect}
      className={`flex items-start gap-3.5 rounded-[14px] p-4 text-left transition ${selected ? "border-2 border-neon bg-[#0d2b1c]" : "border border-line bg-deep hover:border-[#2a4a37]"}`}>
      <span className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 ${selected ? "border-neon" : "border-[#3a5644]"}`}>
        {selected ? <span className="h-2 w-2 rounded-full bg-neon" /> : null}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] font-bold">{title}</span>
        <span className="whitespace-pre-line text-[13px] leading-[1.5] text-muted">{text}</span>
      </span>
    </button>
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
      {note ? <div className="text-[13px] leading-[1.5] text-muted">{note}</div> : null}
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
