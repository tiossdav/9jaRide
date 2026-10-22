"use client";

import * as Popover from "@radix-ui/react-popover";
import { useState } from "react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";

/** "2026-10-22" to a date on that calendar day in the phone's own time zone (never through UTC, which can slip a day). */
export function parseIso(iso: string | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : undefined;
}

/** A date to "2026-10-22" using the calendar day it shows, not the UTC one. */
export function toIso(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const shown = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "long", year: "numeric" });

interface Props {
  id: string;
  name?: string;
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className: string;
  label: string;
}

/**
 * The shadcn/ui date picker: a button that opens a calendar in a popover. The value stays the plain ISO text (YYYY-MM-DD) the form already uses,
 * and min and max close the days outside them. Month and year drop-downs make a birth year or a far expiry a few taps away.
 */
export function DatePicker({ id, name, value, onChange, min, max, placeholder, disabled, invalid, describedBy, className, label }: Props) {
  const [open, setOpen] = useState(false);
  const selected = parseIso(value);
  const lo = parseIso(min);
  const hi = parseIso(max);
  const now = new Date();
  const start = lo ?? new Date(now.getFullYear() - 100, 0, 1);
  const end = hi ?? new Date(now.getFullYear() + 20, 11, 31);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" id={id} disabled={disabled} data-invalid={invalid ? "" : undefined} aria-describedby={describedBy} aria-haspopup="dialog" aria-label={`${label}: ${selected ? shown.format(selected) : "not chosen"}`}
          className={`${className} flex items-center text-left`}>
          <span className={selected ? "" : "text-quiet"}>{selected ? shown.format(selected) : placeholder ?? "Choose a date"}</span>
        </button>
      </Popover.Trigger>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={12}
          className="z-50 rounded-[14px] border border-line bg-deep p-3 text-white shadow-2xl [--rdp-accent-color:var(--color-neon,#2eea8b)] [--rdp-accent-background-color:rgba(46,234,139,0.16)] [color-scheme:dark]">
          <DayPicker mode="single" captionLayout="dropdown" startMonth={start} endMonth={end} defaultMonth={selected ?? (hi && hi < now ? hi : lo && lo > now ? lo : now)}
            selected={selected} disabled={[...(lo ? [{ before: lo }] : []), ...(hi ? [{ after: hi }] : [])]}
            onSelect={(d) => { if (d) { onChange(toIso(d)); setOpen(false); } }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
