import { useState } from 'react';
import { get, post } from '../api';
import { Link } from '../links';
import { Segmented, Toast, useAction, useConfirm } from '../bits';
import { Loading, Modal, Pill, dateTime, naira, useLoad } from '../ui';
import { useEffect } from 'react';

interface Issue {
  rideId: string; rideCode: string; status: 'OPEN' | 'BILL_PENDING' | 'RECEIVED' | 'BILLED'; openedAt: string; resolvedAt: string | null; fareKobo: number;
  driver: string; driverPhone: string; rider: string; riderPhone: string; ticketId: string | null; ticketCode: string | null; message: string | null;
  billReason: string | null; billRequestedAt: string | null; decidedAt: string | null; decisionNote: string | null;
  paymentMethod: string; paymentStatus: string; settledVia: string | null; settledMethod: string | null; paidOnlineAt: string | null; payReference: string | null;
}

const LABEL: Record<Issue['status'], [string, 'amber' | 'blue' | 'green' | 'grey']> = {
  OPEN: ['Driver says not paid', 'amber'], BILL_PENDING: ['Bill waiting for approval', 'blue'], RECEIVED: ['Driver was paid', 'green'], BILLED: ['Rider billed', 'green'],
};
const VIA: Record<string, string> = { driver: 'The driver confirmed the cash', support: 'Support confirmed the driver was paid', support_bill: 'Support billed the rider', rider_online: 'The rider paid in the app' };

/** The trip's record, in order: when it was reported, what was asked and decided, how and when it was settled. */
function Trail({ i }: { i: Issue }) {
  const rows: [string, string][] = [['Reported by the driver', dateTime(i.openedAt)]];
  if (i.billRequestedAt) rows.push([`Bill asked for${i.billReason ? `: ${i.billReason}` : ''}`, dateTime(i.billRequestedAt)]);
  if (i.decidedAt && !i.settledVia) rows.push([`Decision${i.decisionNote ? `: ${i.decisionNote}` : ''}`, dateTime(i.decidedAt)]);
  if (i.paidOnlineAt) rows.push([`Paid in the app (${i.settledMethod ?? 'card'}${i.payReference ? `, ref ${i.payReference}` : ''})`, dateTime(i.paidOnlineAt)]);
  else if (i.resolvedAt) rows.push([VIA[i.settledVia ?? ''] ?? 'Settled', dateTime(i.resolvedAt)]);
  return <div className="note" style={{ marginTop: 4 }}>
    <div>Paid by: {i.paymentMethod === 'cash' ? 'cash' : i.paymentMethod} · Payment status: {i.paymentStatus === 'PAID' ? 'Paid' : 'Unpaid'}</div>
    {rows.map(([a, b]) => <div key={a + b}>{b} · {a}</div>)}
  </div>;
}

const FILTERS = [['waiting', 'Waiting'], ['resolved', 'Settled']] as const;

/**
 * Cash trips where the driver says the rider did not hand over the cash. The trip's money is already out of the driver's earnings; here support settles it:
 * the driver was paid after all, or the rider is billed (a different person approves, like any manual money movement).
 */
export default function CashIssues() {
  const [filter, setFilter] = useState<'waiting' | 'resolved'>('waiting');
  const { data, error, reload } = useLoad<{ items: Issue[] }>(`/admin/cash-issues?status=${filter}`, 20_000);
  const [role, setRole] = useState<string>('');
  useEffect(() => { get('/me').then((m) => setRole(m?.role ?? '')).catch(() => undefined); }, []);
  const [ask, setAsk] = useState<{ issue: Issue; kind: 'received' | 'bill' | 'reject' } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const confirm = useConfirm();
  const canAsk = role === 'support' || role === 'admin';
  const canApprove = role === 'finance' || role === 'admin';
  const approve = (i: Issue) => confirm.ask({ title: `Bill ${i.rider} ${naira(i.fareKobo)}?`, text: `${i.rider} is charged the fare (their wallet goes below zero if it must, and they cannot book until it is cleared) and ${i.driver} is paid their share of trip ${i.rideCode}. A different person must approve.`, confirm: 'Yes, approve' },
    async () => { await post(`/admin/cash-issues/${i.rideId}/approve`); setToast('Approved: the rider is billed and the driver is paid.'); reload(); });
  return (
    <>
      <div className="head"><div><h1>Cash not received</h1><div className="sub">A driver says the rider did not hand over the cash. The trip is out of the driver's earnings until you settle it: the driver was paid after all, or the rider is billed.</div></div></div>
      <div style={{ marginBottom: 14 }}><Segmented options={FILTERS} value={filter} onChange={setFilter} /></div>
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {data.items.length === 0 ? <div className="empty">{filter === 'waiting' ? 'No trip is waiting on a cash payment.' : 'Nothing settled yet.'}</div> : (
            <table><thead><tr><th>Trip</th><th>Driver</th><th>Rider</th><th>Fare</th><th>Status</th><th /></tr></thead><tbody>
              {data.items.map((i) => (
                <tr key={i.rideId}>
                  <td><Link to={`/trips/${i.rideId}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{i.rideCode}</Link><div className="note">{dateTime(i.openedAt)}</div></td>
                  <td>{i.driver}<div className="note">{i.driverPhone}</div></td>
                  <td>{i.rider}<div className="note">{i.riderPhone}</div></td>
                  <td>{naira(i.fareKobo)}</td>
                  <td><Pill tone={LABEL[i.status][1]}>{LABEL[i.status][0]}</Pill>
                    {i.message && <div className="note" style={{ maxWidth: 280 }}>{i.message}{i.ticketId && <> · <Link to={`/support/${i.ticketId}`} style={{ color: 'var(--accent)' }}>{i.ticketCode}</Link></>}</div>}
                                        <Trail i={i} /></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {i.status === 'OPEN' && canAsk && <>
                      <button className="btn ghost" style={{ height: 30, marginRight: 6 }} onClick={() => setAsk({ issue: i, kind: 'received' })}>Driver was paid</button>
                      <button className="btn" style={{ height: 30 }} onClick={() => setAsk({ issue: i, kind: 'bill' })}>Bill the rider</button></>}
                    {i.status === 'BILL_PENDING' && canApprove && <>
                      <button className="btn ghost" style={{ height: 30, marginRight: 6 }} onClick={() => setAsk({ issue: i, kind: 'reject' })}>Reject</button>
                      <button className="btn" style={{ height: 30 }} onClick={() => approve(i)}>Approve</button></>}
                  </td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
      {ask && <Decide {...ask} onClose={() => setAsk(null)} onDone={(t) => { setAsk(null); setToast(t); reload(); }} />}
      {confirm.node}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function Decide({ issue, kind, onClose, onDone }: { issue: Issue; kind: 'received' | 'bill' | 'reject'; onClose: () => void; onDone: (toast: string) => void }) {
  const [text, setText] = useState('');
  const act = useAction();
  const copy = {
    received: { title: 'The driver was paid', hint: 'What did you find? (for example: the rider showed proof, or the driver admitted they were paid)', field: 'note', button: 'Put the trip back', path: 'received', done: 'The trip counts for the driver again.', min: 0 },
    bill: { title: 'Bill the rider', hint: 'Why is the rider being billed? A different person has to approve before any money moves.', field: 'reason', button: 'Send for approval', path: 'bill', done: 'Sent for approval.', min: 5 },
    reject: { title: 'Reject the bill', hint: 'Why is it being rejected? The trip goes back to waiting.', field: 'reason', button: 'Reject', path: 'reject', done: 'Rejected: the trip is waiting again.', min: 3 },
  }[kind];
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>{copy.title}: trip {issue.rideCode}</h3>
      <p className="note">{copy.hint}</p>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <textarea className="input" style={{ width: '100%' }} rows={4} maxLength={1000} aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={act.busy || text.trim().length < copy.min} onClick={() => act.run(async () => { await post(`/admin/cash-issues/${issue.rideId}/${copy.path}`, { [copy.field]: text.trim() }); onDone(copy.done); })}>{copy.button}</button>
      </div>
    </Modal>
  );
}
