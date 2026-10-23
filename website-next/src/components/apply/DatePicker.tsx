"use client";

import * as React from "react";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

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
  className?: string;
  label: string;
}

/**
 * The shadcn/ui Date Picker (https://ui.shadcn.com/docs/components/date-picker): a button that opens a calendar in a popover. The form keeps its plain
 * YYYY-MM-DD text; min and max close the days outside them, and the month and year dropdowns make a birth year or a far expiry a few taps away.
 */
export function DatePicker({ id, name, value, onChange, min, max, placeholder, disabled, invalid, describedBy, className, label }: Props) {
  const [open, setOpen] = React.useState(false);
  const date = parseIso(value);
  const lo = parseIso(min);
  const hi = parseIso(max);
  const now = new Date();
  const start = lo ?? new Date(now.getFullYear() - 100, 0, 1);
  const end = hi ?? new Date(now.getFullYear() + 20, 11, 31);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={disabled}
            data-empty={!date}
            data-invalid={invalid ? "" : undefined}
            aria-describedby={describedBy}
            aria-label={`${label}: ${date ? format(date, "PPP") : "not chosen"}`}
            className={cn("w-full justify-start text-left font-normal data-[empty=true]:text-muted-foreground", className)}
          />
        }
      >
        <CalendarIcon />
        {date ? format(date, "PPP") : <span>{placeholder ?? "Pick a date"}</span>}
      </PopoverTrigger>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          captionLayout="dropdown"
          selected={date}
          onSelect={(d) => { if (d) { onChange(toIso(d)); setOpen(false); } }}
          defaultMonth={date ?? (hi && hi < now ? hi : lo && lo > now ? lo : now)}
          startMonth={start}
          endMonth={end}
          disabled={[...(lo ? [{ before: lo }] : []), ...(hi ? [{ after: hi }] : [])]}
        />
      </PopoverContent>
    </Popover>
  );
}
