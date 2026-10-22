import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { DayPicker } from 'react-day-picker';
import 'react-day-picker/style.css';

/** "2026-10-22" to that calendar day in the browser's own time zone (never through UTC, which can slip a day). */
export function parseIso(iso: string | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : undefined;
}

/** A date to "2026-10-22" using the calendar day it shows. */
export function toIso(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const shown = new Intl.DateTimeFormat('en-NG', { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * The shadcn/ui date picker (a button that opens a calendar in a popover) in the portal's own styles. The value stays the text a native box gave:
 * "YYYY-MM-DD", or with `withTime` "YYYY-MM-DDTHH:mm" (the calendar picks the day, a time box beside it picks the time).
 */
export function DatePicker({ id, value, onChange, withTime, min, max }: { id?: string; value: string; onChange: (v: string) => void; withTime?: boolean; min?: string; max?: string }) {
  const [open, setOpen] = useState(false);
  const selected = parseIso(value);
  const time = withTime ? (/T(\d{2}:\d{2})/.exec(value)?.[1] ?? '00:00') : '';
  const join = (day: string, t: string) => (withTime ? `${day}T${t}` : day);
  const lo = parseIso(min);
  const hi = parseIso(max);
  const now = new Date();
  return (
    <div className="datepick">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button type="button" id={id} className="input datepick-btn" aria-haspopup="dialog">
            <span style={selected ? undefined : { color: 'var(--muted)' }}>{selected ? shown.format(selected) : 'Choose a date'}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="datepick-pop" align="start" sideOffset={6} collisionPadding={12}>
            <DayPicker mode="single" captionLayout="dropdown" startMonth={lo ?? new Date(now.getFullYear() - 5, 0, 1)} endMonth={hi ?? new Date(now.getFullYear() + 10, 11, 31)}
              defaultMonth={selected ?? now} selected={selected} disabled={[...(lo ? [{ before: lo }] : []), ...(hi ? [{ after: hi }] : [])]}
              onSelect={(d) => { if (d) { onChange(join(toIso(d), time || '00:00')); if (!withTime) setOpen(false); } }} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {withTime ? <input className="input datepick-time" type="time" aria-label="Time" value={time} disabled={!selected} onChange={(e) => selected && onChange(join(toIso(selected), e.target.value || '00:00'))} /> : null}
    </div>
  );
}
