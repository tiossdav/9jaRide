import { useState } from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Link } from '../links';
import { post } from '../api';
import { Pager, ReasonModal, SearchBox, Segmented, Toast, kv, useAction } from '../bits';
import { dateTime, formatPlate, initials, Loading, Modal, moneyInput, moneyChange, naira, Pill, Stat, toKobo, useLoad } from '../ui';
import { sentence } from '../capitalize';

// "My Car, Payment in Progress": drivers still paying for their own car set aside a share of their earnings. The server works out every figure;
// this page only shows them and lets an admin act, always with a reason that is kept in the plan's history.

interface Row {
  id: string; status: string; driverId: string; driverName: string; phone: string; plate: string; bps: number; percent: number;
  outstandingKobo: number; savedKobo: number; remainingKobo: number; percentPaid: number; createdAt: string; completedAt: string | null;
}
interface List { total: number; page: number; pageSize: number; counts: { active: number; awaiting: number; suspended: number; completed: number; savedKobo: number }; items: Row[] }
interface Detail {
  plan: Row & { agreementAccepted: boolean; needsAgreement: boolean; approvedAt: string; vehicle: { plate: string; make: string; colour: string } | null; applicationId: string | null };
  heldInLedgerKobo: number;
  contributions: { id: number; at: string; tripCode: string; rideId: string; percent: number; driverShareKobo: number; amountKobo: number; savedAfterKobo: number; remainingAfterKobo: number }[];
  events: { id: number; kind: string; by: string; at: string; reason: string | null; detail: { before?: { bps: number; outstandingKobo: number }; after?: { bps: number; outstandingKobo: number }; driverMustAcceptAgain?: boolean } }[];
  bounds: { defaultBps: number; minBps: number; maxBps: number };
}

const STATUS = [['all', 'All'], ['active', 'Saving'], ['awaiting_agreement', 'Awaiting driver'], ['suspended', 'Suspended'], ['completed', 'Paid off'], ['cancelled', 'Cancelled']] as const;
const EVENT: Record<string, string> = { approved: 'Approved', agreement_accepted: 'Driver accepted', terms_changed: 'Terms changed', suspended: 'Suspended', resumed: 'Resumed', completed: 'Completed', cancelled: 'Cancelled' };

export const savingsPill = (s: string) =>
  s === 'completed' ? <Pill tone="green">Paid off</Pill> : s === 'active' ? <Pill tone="blue">Saving</Pill> : s === 'awaiting_agreement' ? <Pill tone="amber">Awaiting driver</Pill>
    : s === 'suspended' ? <Pill tone="red">Suspended</Pill> : <Pill>Cancelled</Pill>;

const pct = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

export function VehicleSavings() {
  const nav = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<(typeof STATUS)[number][0]>('all');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), status, ...(search ? { search } : {}) });
  const { data: d, error, reload } = useLoad<List>(`/admin/console/vehicle-savings?${qs}`);
  return (
    <>
      <div className="head"><div><h1>Vehicle savings</h1><div className="sub">Drivers still paying for their own car, setting aside a share of their earnings toward it</div></div></div>
      {!d ? <Loading error={error} retry={reload} /> : (
        <>
          <div className="stats">
            <Stat icon="car" label="Saving now" value={d.counts.active} />
            <Stat icon="clock" label="Waiting for the driver" value={d.counts.awaiting} tone={d.counts.awaiting ? 'amber' : undefined} />
            <Stat icon="check" label="Paid off" value={d.counts.completed} tone="green" />
            <Stat icon="wallet" label="Set aside in total" value={naira(d.counts.savedKobo)} />
          </div>
          <div style={{ display: 'flex', gap: 12, margin: '14px 0', flexWrap: 'wrap', alignItems: 'center' }}>
            <SearchBox placeholder="Search driver, phone or plate" onSearch={(s) => { setSearch(s); setPage(1); }} />
            <Segmented options={STATUS} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
          </div>
          <div className="card" style={{ padding: 0 }}>
            {d.items.length === 0 ? <div className="empty">No plans yet. A plan is created when an admin approves a driver who chose "My Car — Payment in Progress".</div> : (
              <div className="table-scroll"><table><thead><tr><th>Driver</th><th>Vehicle</th><th className="num">Share</th><th className="num">Still owed</th><th className="num">Set aside</th><th>Status</th></tr></thead><tbody>
                {d.items.map((p) => (
                  <tr key={p.id} className="link" onClick={() => nav(`/finances/vehicle-savings/${p.id}`)}>
                    <td><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><div className="avatar">{initials(p.driverName)}</div><div>{p.driverName}<div className="note">{p.phone}</div></div></div></td>
                    <td><b>{formatPlate(p.plate)}</b></td>
                    <td className="num">{pct(p.bps)}</td><td className="num">{naira(p.remainingKobo)}</td><td className="num">{naira(p.savedKobo)}<div className="note">{p.percentPaid}% of {naira(p.outstandingKobo)}</div></td>
                    <td>{savingsPill(p.status)}</td>
                  </tr>
                ))}
              </tbody></table></div>
            )}
            <Pager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
          </div>
        </>
      )}
    </>
  );
}

export function VehicleSavingsDetail() {
  const { id } = useParams();
  const { me } = useOutletContext<{ me: { role: string } | null }>();
  const { data: d, error, reload } = useLoad<Detail>(`/admin/console/vehicle-savings/${id}`);
  const [ask, setAsk] = useState<'suspend' | 'resume' | 'complete' | 'cancel' | null>(null);
  const [terms, setTerms] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  if (!d) return <Loading error={error} retry={reload} />;
  const p = d.plan;
  const isAdmin = me?.role === 'admin';
  const live = ['awaiting_agreement', 'active', 'suspended'].includes(p.status);
  const mismatch = d.heldInLedgerKobo !== p.savedKobo;
  const WORDS = {
    suspend: ['Suspend this plan?', 'Nothing is set aside from the driver\'s trips until you resume it.', 'Suspend'],
    resume: ['Resume this plan?', 'The agreed share is set aside from the driver\'s next trip.', 'Resume'],
    complete: ['Mark this plan as paid off?', 'Nothing more will be set aside. Use this when the balance was settled some other way. The history stays.', 'Mark as paid off'],
    cancel: ['Cancel this plan?', 'It stops for good and cannot be reopened. What was already set aside stays in the driver\'s savings account until it is dealt with. The driver can be given a new plan.', 'Cancel plan'],
  } as const;
  return (
    <>
      <div className="head">
        <div><Link to="/finances/vehicle-savings" className="note">← Vehicle savings</Link><h1>{p.vehicle ? formatPlate(p.vehicle.plate) : ''} · {p.driverName}</h1>
          <div className="sub">{p.vehicle ? `${p.vehicle.colour} ${p.vehicle.make} · ` : ''}approved {dateTime(p.approvedAt)}</div></div>
        <div className="grow" />{savingsPill(p.status)}
        {isAdmin && live && <button className="btn" onClick={() => setTerms(true)}>Change terms</button>}
      </div>
      {p.status === 'awaiting_agreement' && <div className="banner" role="status">Waiting for the driver to accept these terms. Nothing is set aside from any trip until they do.</div>}
      {mismatch && <div className="banner error" role="alert">The ledger holds {naira(d.heldInLedgerKobo)} but the contributions add up to {naira(p.savedKobo)}. Tell the engineers before changing anything.</div>}
      <div className="stats">
        <Stat icon="wallet" label="Owed when approved" value={naira(p.outstandingKobo)} />
        <Stat icon="check" label="Set aside so far" value={naira(p.savedKobo)} tone="green" note={`${p.percentPaid}%`} />
        <Stat icon="clock" label="Still to pay" value={naira(p.remainingKobo)} />
        <Stat icon="pie" label="Share of each trip" value={pct(p.bps)} />
      </div>
      <div className="grid g2" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card"><h3>Driver</h3>
            {kv('Driver', <Link to={`/people/${p.driverId}`} style={{ color: 'var(--accent)' }}>{p.driverName}</Link>)}{kv('Phone', p.phone)}
            {kv('Agreement', p.agreementAccepted ? 'Accepted by the driver' : 'Not accepted yet')}
            {p.applicationId && kv('Application', <Link to={`/onboarding/${p.applicationId}`} style={{ color: 'var(--accent)' }}>Open</Link>)}
            <div className="note" style={{ marginTop: 8 }}>The savings are kept in a ledger account of their own, apart from the driver's wallet. The driver cannot spend or withdraw them, and cannot change this plan.</div></div>
          <div className="card"><h3>History of this plan</h3>
            {d.events.map((e) => (
              <div className="line" key={e.id} style={{ alignItems: 'flex-start' }}>
                <span><b>{EVENT[e.kind] ?? e.kind}</b> · {e.by}<div className="note">{dateTime(e.at)}</div>
                  {e.reason && <div className="note" style={{ whiteSpace: 'pre-line' }}>{e.reason}</div>}
                  {e.detail.before && e.detail.after && <div className="note">{pct(e.detail.before.bps)} of earnings, {naira(e.detail.before.outstandingKobo)} owed → {pct(e.detail.after.bps)}, {naira(e.detail.after.outstandingKobo)}{e.detail.driverMustAcceptAgain ? ' (the driver must accept again)' : ''}</div>}</span>
              </div>
            ))}</div>
          {isAdmin && live && (
            <div className="card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {p.status === 'active' && <button className="btn ghost" onClick={() => setAsk('suspend')}>Suspend</button>}
              {p.status === 'suspended' && <button className="btn ghost" onClick={() => setAsk('resume')}>Resume</button>}
              <button className="btn ghost" onClick={() => setAsk('complete')}>Mark as paid off</button>
              <button className="btn outline-red" onClick={() => setAsk('cancel')}>Cancel plan</button>
            </div>
          )}
        </div>
        <div className="card" style={{ padding: 0, alignSelf: 'start' }}>
          <div style={{ padding: '16px 18px 4px' }}><h3>What was set aside</h3></div>
          {d.contributions.length === 0 ? <div className="empty">Nothing yet. Each completed trip adds the agreed share once the plan is running.</div> : (
            <div className="table-scroll"><table><thead><tr><th>Trip</th><th className="num">Driver earned</th><th className="num">Set aside</th><th className="num">Still to pay</th></tr></thead><tbody>
              {d.contributions.map((c) => (
                <tr key={c.id}><td>{c.tripCode}<div className="note">{dateTime(c.at)} · {pct(Math.round(c.percent * 100))}</div></td>
                  <td className="num">{naira(c.driverShareKobo)}</td><td className="num">{naira(c.amountKobo)}</td><td className="num">{naira(c.remainingAfterKobo)}</td></tr>
              ))}
            </tbody></table></div>
          )}
        </div>
      </div>
      {terms && <TermsModal d={d} onClose={() => setTerms(false)} onDone={() => { setToast('Terms changed. The driver has to accept them again.'); reload(); }} />}
      {ask && <ReasonModal title={WORDS[ask][0]} text={WORDS[ask][1]} confirm={WORDS[ask][2]} danger={ask === 'cancel'} onClose={() => setAsk(null)}
        onSubmit={async (reason) => { await post(`/admin/vehicle-savings/${p.id}/${ask}`, { reason }); setToast('Plan updated'); reload(); }} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

/** A change to the share or the amount still owed. It takes effect on future trips only, and the driver must accept it before anything is set aside. */
function TermsModal({ d, onClose, onDone }: { d: Detail; onClose: () => void; onDone: () => void }) {
  const p = d.plan;
  const [share, setShare] = useState(String(p.bps / 100));
  const [owed, setOwed] = useState(moneyInput(String(p.outstandingKobo / 100)));
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const bps = Math.round(Number(share) * 100);
  const kobo = toKobo(owed);
  const shareOk = Number.isFinite(bps) && bps >= d.bounds.minBps && bps <= d.bounds.maxBps;
  const owedOk = Number.isFinite(kobo) && kobo > p.savedKobo;
  const changed = bps !== p.bps || kobo !== p.outstandingKobo;
  return (
    <Modal onClose={onClose}>
      <h3 style={{ fontSize: 16, fontWeight: 700 }}>Change the terms · {p.driverName}</h3>
      <div className="note">Applies to future trips only; what was already set aside stays. The driver must accept the new terms before anything more is set aside.</div>
      <div className="grid g2">
        <div className="field"><label htmlFor="ts">Share of each trip (%)</label>
          <input id="ts" className="input" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value.replace(/[^0-9.]/g, ''))} aria-describedby="ts-help" />
          <div id="ts-help" className={shareOk ? 'note' : 'error'}>From {d.bounds.minBps / 100}% to {d.bounds.maxBps / 100}% (the approved limit)</div></div>
        <div className="field"><label htmlFor="to">Amount still owed (₦)</label>
          <input id="to" className="input" inputMode="decimal" value={owed} onChange={moneyChange(setOwed)} aria-describedby="to-help" />
          <div id="to-help" className={owedOk ? 'note' : 'error'}>Already set aside: {naira(p.savedKobo)}. It must be more than that.</div></div>
      </div>
      <div className="field"><label htmlFor="tr">Reason</label>
        <textarea id="tr" className="input" placeholder="Say why. This is kept in the history of the plan." value={reason} onChange={(e) => setReason(sentence(e.target.value))} maxLength={500} /></div>
      {error && <div className="error" role="alert">{error}</div>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={busy || !shareOk || !owedOk || !changed || reason.trim().length < 3}
          onClick={() => run(() => post(`/admin/vehicle-savings/${p.id}/terms`, { ...(bps !== p.bps ? { bps } : {}), ...(kobo !== p.outstandingKobo ? { outstandingKobo: kobo } : {}), reason: reason.trim() }), () => { onDone(); onClose(); })}>{busy ? 'Working…' : 'Change terms'}</button>
      </div>
    </Modal>
  );
}
