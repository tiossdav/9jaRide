import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../api';
import { Segmented, Toast, useAction } from '../bits';
import { Loading, Modal, Pill, dateTime, useLoad } from '../ui';

interface Review {
  id: string; kind: string; title: string; severity: 'critical' | 'warning' | 'info'; level: 'log' | 'page' | 'alert'; detail: Record<string, unknown>; createdAt: string; resolvedAt: string | null; resolution: string | null;
  trip: { id: string; code: string; status: string }; driver: { name: string; phone: string } | null; rider: { name: string; phone: string };
}

const TONE: Record<Review['severity'], 'red' | 'amber' | 'blue'> = { critical: 'red', warning: 'amber', info: 'blue' };
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const FILTERS = [['open', 'Waiting'], ['all', 'All, with what the system settled']] as const;

/** What the server proved, in plain words, for the staff member who has to settle it. */
function facts(r: Review): string[] {
  const d = r.detail as Record<string, any>;
  const t = (v?: string) => (v ? dateTime(v) : '');
  const out: string[] = [];
  if (d.silentSince) out.push(`No reading from the driver's phone since ${t(d.silentSince)}.`);
  if (d.askedAt) out.push(`The car had not moved for 5 minutes. Both phones were asked at ${t(d.askedAt)} if all is well, and nobody answered.`);
  if (d.by) out.push(`The ${d.by} said they are not okay.`);
  if (d.addedM != null) out.push(`${d.gaps} stretch${d.gaps === 1 ? '' : 'es'} nobody recorded ${d.gaps === 1 ? 'was' : 'were'} added by road distance: ${km(d.addedM)} more, ${km(d.bridgedDistanceM)} in all (quoted ${km(d.quotedDistanceM)}).`);
  if (d.arrivedAt) out.push(`The driver's GPS reached the destination at ${t(d.arrivedAt)}${d.savedAt ? `; End trip was saved at ${t(d.savedAt)}` : ' and has not ended the trip'}.`);
  if (d.endedAt) out.push(`The driver tapped End trip at ${t(d.endedAt)}; it reached the server at ${t(d.savedAt)}.`);
  if (Array.isArray(d.failedAttempts) && d.failedAttempts.length) out.push(`End trip could not be sent at: ${d.failedAttempts.map((a: string) => t(a)).join(', ')}.`);
  if (d.computedKobo != null) out.push(`The fare worked out to ₦${(d.computedKobo / 100).toLocaleString('en-NG')}; the quote's top was ₦${(d.quotedHighKobo / 100).toLocaleString('en-NG')}. It was charged at the quote.`);
  if (d.reason) out.push(`${String(d.reason).replace(/^./, (c) => c.toUpperCase())}. Charged at the quoted distance and time.`);
  return out;
}

/** Trips that need a person: settle each from the facts, then resolve it with a note. They also arrive as pop-ups in the bell. */
export default function TripReviews() {
  const [status, setStatus] = useState<'open' | 'all'>('open');
  const { data, error, reload } = useLoad<Review[]>(`/admin/trip-reviews?status=${status}`, 20_000);
  const [resolving, setResolving] = useState<Review | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  return (
    <>
      <div className="head"><div><h1>Trip Reviews</h1><div className="sub">Only what needs a person: someone who is not okay, a car that stopped and nobody answered, nobody's phone reporting, or a fare held. The system settles the rest by itself and keeps it on the trip: choose All to see it. Resolve each with a note.</div></div></div>
      <div style={{ marginBottom: 14 }}><Segmented options={FILTERS} value={status} onChange={setStatus} /></div>
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {data.length === 0 ? <div className="empty">Nothing needs a decision.</div> : (
            <table><thead><tr><th>What happened</th><th>Trip</th><th>People</th><th>Raised</th><th /></tr></thead><tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td style={{ maxWidth: 420 }}><Pill tone={r.level === 'log' ? 'grey' : TONE[r.severity]}>{r.level === 'log' ? 'Recorded' : r.severity === 'critical' ? 'Urgent' : 'Check'}</Pill> <b>{r.title}</b>
                    {facts(r).map((f) => <div key={f} className="note">{f}</div>)}
                    {r.resolvedAt && <div className="note">{r.level === 'log' ? 'Recorded by the system' : `Resolved ${dateTime(r.resolvedAt)}: ${r.resolution}`}</div>}</td>
                  <td><Link to={`/trips/${r.trip.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.trip.code}</Link><div className="note">{r.trip.status.replace(/_/g, ' ').toLowerCase()}</div></td>
                  <td>{r.driver ? <>{r.driver.name}<div className="note">{r.driver.phone}</div></> : '-'}<div className="note">Rider: {r.rider.name} · {r.rider.phone}</div></td>
                  <td className="note">{dateTime(r.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>{!r.resolvedAt && <button className="btn" style={{ height: 30 }} onClick={() => setResolving(r)}>Resolve</button>}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </div>
      )}
      {resolving && <ResolveForm review={resolving} onClose={() => setResolving(null)} onDone={() => { setResolving(null); setToast('Resolved'); reload(); }} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function ResolveForm({ review, onClose, onDone }: { review: Review; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const act = useAction();
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>Resolve: {review.title}</h3>
      <p className="note">Trip {review.trip.code}. Say what you found and what was decided (for example, that you spoke to the driver and the fare stands, or that you approved an adjustment). This is kept with the trip.</p>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <textarea className="input" style={{ width: '100%' }} rows={4} maxLength={500} placeholder="What was decided" aria-label="Resolution note" value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={act.busy || note.trim().length < 3} onClick={() => act.run(async () => { await post(`/admin/trip-reviews/${review.id}/resolve`, { note: note.trim() }); onDone(); })}>{act.busy ? 'Saving...' : 'Resolve'}</button>
      </div>
    </Modal>
  );
}
