import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { download } from '../api';
import { useAction, useCanExport } from '../bits';
import { DateFilter, FilterMenu, FilterSelect, NumberedPager } from '../filters';
import { Bars, Donut, Loading, Pill, Stat, dateTime, initials, naira, paymentChip, statusChip, title, useLoad } from '../ui';

interface Overview {
  total: number; completed: number; cancelled: number; inProgress: number; scheduledAhead: number;
  regularVsScheduled: { regular: number; scheduled: number };
  revenueLast7Days: { day: string; kobo: number }[];
}
interface List {
  total: number; page: number; pageSize: number;
  items: { id: string; code: string; status: string; paymentStatus: string; method: string; category: string; at: string; scheduled: boolean; rider: string; riderPhone: string | null; driver: string | null; driverPhone: string | null; totalKobo: number | null }[];
}

const STATUSES = [['', 'All statuses'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['active', 'In progress'], ['scheduled', 'Scheduled']] as const;
const CHARGES = [['', 'All payments'], ['paid', 'Payment collected'], ['failed', 'Payment not collected']] as const;

function OverviewTab() {
  const { data: d, error, reload } = useLoad<Overview>('/admin/console/trips/overview', 30_000);
  if (!d) return <Loading error={error} retry={reload} />;
  const total7 = d.revenueLast7Days.reduce((s, r) => s + r.kobo, 0);
  return (
    <>
      <div className="stats">
        <Stat icon="pin" label="Total trips" value={d.total} />
        <Stat icon="check" label="Completed" value={d.completed} />
        <Stat icon="x" label="Cancelled" value={d.cancelled} tone="red" />
        <Stat icon="clock" label="In progress" value={d.inProgress} tone="blue" />
      </div>
      <div className="grid g21" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="cardhead"><div><h3>Revenue by day</h3><div className="total gold" style={{ fontSize: 14, margin: '2px 0 0' }}>{naira(total7)} total</div></div><Pill>Last 7 days</Pill></div>
          <Bars items={d.revenueLast7Days.map((r) => ({ label: new Date(r.day + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), value: r.kobo }))} format={(n) => naira(n)} />
        </div>
        <div className="card"><h3>Trip type breakdown</h3><div className="hint">Regular vs scheduled</div>
          <div className="donut">
            <Donut parts={[{ label: 'Regular', value: d.regularVsScheduled.regular, color: 'var(--accent)' }, { label: 'Scheduled', value: d.regularVsScheduled.scheduled, color: 'var(--gold)' }]} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}><Pill tone="green">Regular {d.regularVsScheduled.regular}</Pill><Pill tone="amber">Scheduled {d.regularVsScheduled.scheduled}</Pill></div>
          </div>
          <div className="note" style={{ marginTop: 10 }}>{d.scheduledAhead} scheduled ride{d.scheduledAhead === 1 ? '' : 's'} still to come.</div></div>
      </div>
    </>
  );
}

/** The trip list. Its filters live in the address (?from=&to=&status=&charge=&search=), so a link from Revenue or Reconciliation opens it already filtered. */
function LogsTab() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  const from = get('from'), to = get('to'), status = get('status'), charge = get('charge'), search = get('search');
  const page = Math.max(1, Number(get('page')) || 1);
  const set = (next: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
    if (!('page' in next)) p.delete('page');
    setParams(p, { replace: true });
  };
  const [typed, setTyped] = useState(search);
  const [draft, setDraft] = useState({ status, charge });
  const exp = useAction();
  const canExport = useCanExport();
  useEffect(() => { const t = setTimeout(() => { if (typed !== search) set({ search: typed }); }, 350); return () => clearTimeout(t); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setDraft({ status, charge }), [status, charge]);
  const qs = new URLSearchParams({ page: String(page), pageSize: '10', ...(search ? { search } : {}), ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(charge ? { charge } : {}) });
  const { data: d, error, reload } = useLoad<List>(`/admin/console/trips?${qs}`);
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="toolrow" style={{ padding: 16, justifyContent: 'flex-start' }}>
        <input className="input" style={{ maxWidth: 320 }} placeholder="Search trips…" aria-label="Search trips" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <div className="grow" />
        {canExport && (<button className="btn ghost" disabled={exp.busy} onClick={() => exp.run(() => download(`/admin/console/trips.csv${status ? `?status=${status}` : ''}`, 'trips.csv'))}>{exp.busy ? 'Preparing…' : 'Export CSV'}</button>)}
        {exp.error && <span className="error">{exp.error}</span>}
        <FilterMenu label="Filters" icon="filter" active={!!(status || charge)} onApply={() => set({ status: draft.status, charge: draft.charge })} onReset={() => { setDraft({ status: '', charge: '' }); set({ status: '', charge: '' }); }}>
          <FilterSelect id="tf-status" label="Status" value={draft.status} onChange={(v) => setDraft({ ...draft, status: v })} options={STATUSES} />
          <FilterSelect id="tf-charge" label="Payment" value={draft.charge} onChange={(v) => setDraft({ ...draft, charge: v })} options={CHARGES} />
        </FilterMenu>
        <DateFilter value={{ from, to }} onChange={(r) => set({ from: r.from, to: r.to })} />
      </div>
      {!d ? <Loading error={error} retry={reload} /> : (
        <>
          {d.items.length === 0 ? <div className="empty">No trips match.</div> : (
            <table><thead><tr><th>Date</th><th>Trip ref</th><th>Rider</th><th>Driver</th><th>Type</th><th>Payment</th><th>Method</th><th>Status</th><th className="num">Amount</th></tr></thead><tbody>
              {d.items.map((t) => (
                <tr key={t.id} className="link" onClick={() => nav(`/trips/${t.id}`)}>
                  <td>{dateTime(t.at)}</td><td style={{ color: 'var(--accent)' }}>{t.code}</td>
                  <td><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><div className="avatar">{initials(t.rider)}</div><div><div style={{ fontWeight: 600 }}>{t.rider}</div><div className="note">{t.riderPhone ?? ''}</div></div></div></td>
                  <td>{t.driver ? <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><div className="avatar">{initials(t.driver)}</div><div><div style={{ fontWeight: 600 }}>{t.driver}</div><div className="note">{t.driverPhone ?? ''}</div></div></div> : '-'}</td>
                  <td><Pill>{t.scheduled ? 'Scheduled' : title(t.category)}</Pill></td><td>{paymentChip(t.paymentStatus)}</td><td>{title(t.method)}</td><td>{statusChip(t.status)}</td>
                  <td className="num">{naira(t.totalKobo ?? 0)}</td>
                </tr>
              ))}
            </tbody></table>
          )}
          <NumberedPager page={page} pageSize={d.pageSize} total={d.total} onPage={(p) => set({ page: String(p) })} />
        </>
      )}
    </div>
  );
}

/** `tab` comes from the address: /trips is the Overview and /trips/logs the list, so the list can be linked to with its filters. */
export default function Trips({ tab }: { tab: 'overview' | 'logs' }) {
  const nav = useNavigate();
  return (
    <>
      <div className="head"><div><h1>All Trips</h1><div className="sub">Complete trip records on the platform</div></div></div>
      <div className="pilltabs" role="tablist"><button role="tab" aria-selected={tab === 'overview'} className={'pilltab' + (tab === 'overview' ? ' on' : '')} onClick={() => nav('/trips')}>Overview</button><button role="tab" aria-selected={tab === 'logs'} className={'pilltab' + (tab === 'logs' ? ' on' : '')} onClick={() => nav('/trips/logs')}>Logs</button></div>
      {tab === 'overview' ? <OverviewTab /> : <LogsTab />}
    </>
  );
}
