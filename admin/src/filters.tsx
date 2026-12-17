import { ReactNode, useEffect, useRef, useState } from 'react';
import { Icon } from './ui';

/** A button that opens a small box under it (the design's "Filters" and "Filter by Date"). Apply reports the choice and closes the box; Reset clears it. */
export function FilterMenu({ label, icon, active, children, onApply, onReset }: {
  label: string; icon: 'filter' | 'calendar'; active?: boolean; children: ReactNode; onApply: () => void; onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="filtermenu" ref={box}>
      <button type="button" className={'btn ghost' + (active ? ' on' : '')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={icon} size={15} /> {label}{active ? ' •' : ''}
      </button>
      {open && (
        <div className="filterbox" role="dialog" aria-label={label}>
          {children}
          <div className="filteractions">
            <button type="button" className="btn ghost" onClick={() => { onReset(); setOpen(false); }}>Reset</button>
            <button type="button" className="btn" onClick={() => { onApply(); setOpen(false); }}>Apply</button>
          </div>
        </div>
      )}
    </div>
  );
}

export interface Range { from: string; to: string }
export const NO_RANGE: Range = { from: '', to: '' };

/** Start date and end date (the browser's own date boxes, so the format follows the person's computer). */
export function DateFilter({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value.from, value.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const bad = draft.from && draft.to && draft.from > draft.to;
  return (
    <FilterMenu label="Filter by Date" icon="calendar" active={!!(value.from || value.to)} onApply={() => { if (!bad) onChange(draft); }} onReset={() => { setDraft(NO_RANGE); onChange(NO_RANGE); }}>
      <label className="filterlabel" htmlFor="df-from">Start date</label>
      <input id="df-from" className="input" type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
      <label className="filterlabel" htmlFor="df-to">End date</label>
      <input id="df-to" className="input" type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
      {bad && <div className="error" role="alert">The end date is before the start date.</div>}
    </FilterMenu>
  );
}

/** A labelled drop-down inside a Filters box. */
export function FilterSelect({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <>
      <label className="filterlabel" htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([k, text]) => <option key={k} value={k}>{text}</option>)}</select>
    </>
  );
}

/** "Showing 1 to 5 of 5 results" with numbered pages, as in the design. */
export function NumberedPager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const near = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return (
    <div className="numpager">
      <span className="note grow">Showing {total === 0 ? 0 : (page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} results</span>
      <button type="button" className="pg" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
      {near.map((n, i) => (
        <span key={n}>{i > 0 && n - near[i - 1] > 1 && <span className="note">…</span>}
          <button type="button" className={'pg' + (n === page ? ' on' : '')} aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>{n}</button></span>
      ))}
      <button type="button" className="pg" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>›</button>
    </div>
  );
}

/** The Lagos calendar day (YYYY-MM-DD) of a moment, to compare with a date box. */
export const lagosDay = (iso: string): string => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
export const inRange = (iso: string, r: Range): boolean => { const d = lagosDay(iso); return (!r.from || d >= r.from) && (!r.to || d <= r.to); };

export const APPROVAL_OPTIONS = [['', 'All Approvals'], ['waiting', 'Waiting for approval'], ['approved', 'Approved'], ['rejected', 'Rejected']] as const;
export const PAYMENT_OPTIONS = [['', 'All Payments'], ['unpaid', 'Not paid yet'], ['paid', 'Paid'], ['failed', 'Failed']] as const;

/** Whether a payout in this state belongs under the chosen approval and payment filters (drivers have more states than stakeholders). */
export function payoutMatches(status: string, approval: string, payment: string): boolean {
  const approved = !['PENDING_APPROVAL', 'REJECTED'].includes(status);
  const okApproval = !approval || (approval === 'waiting' && status === 'PENDING_APPROVAL') || (approval === 'approved' && approved) || (approval === 'rejected' && status === 'REJECTED');
  const okPayment = !payment || (payment === 'paid' && status === 'PAID') || (payment === 'failed' && status === 'FAILED') || (payment === 'unpaid' && ['PENDING_APPROVAL', 'APPROVED', 'PROCESSING'].includes(status));
  return okApproval && okPayment;
}

/** What the Payout screen passes down to the driver and stakeholder lists. */
export interface PayoutView { approval: string; payment: string; range: Range }
