import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { blobUrl, download, post } from '../api';
import { SearchBox, Toast, useAction } from '../bits';
import { Loading, Modal, Pill, dateTime, useLoad } from '../ui';

interface Rec {
  id: string; rideId: string; tripCode: string; segmentNo: number; startedAt: string; endedAt: string; durationS: number; sizeBytes: number;
  status: string; incidentRef: string | null; uploadedAt: string; expiresAt: string;
  driver: { id: string; name: string; phone: string }; rider: { id: string; name: string; phone: string };
}
interface Page { total: number; items: Rec[] }
interface Trip { rideId: string; parts: Rec[] }

const PAGE = 25;
const length = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
const size = (b: number) => (b >= 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);

/**
 * Trip audio, for investigations: one row per trip, opening to all of its pieces. Only super-admins can open this page; every time a recording is played or downloaded the server writes that to the
 * audit log (who, which recording, when). Audio is fetched with the person's sign-in and played from memory: it has no public web address.
 */
export default function Recordings() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<Page>(`/admin/recordings?grouped=1&pageSize=${PAGE}&page=${page}${search ? `&search=${encodeURIComponent(search)}` : ''}`);
  const [open, setOpen] = useState<string | null>(null);
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const [linking, setLinking] = useState<Rec | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const act = useAction();

  useEffect(() => () => { if (playing) URL.revokeObjectURL(playing.url); }, [playing]);

  const play = (r: Rec) => act.run(async () => {
    const url = await blobUrl(`/admin/recordings/${r.id}/audio`, 'recording');
    setPlaying((old) => { if (old) URL.revokeObjectURL(old.url); return { id: r.id, url }; });
  });
  const save = (r: Rec) => download(`/admin/recordings/${r.id}/audio?download=1`, `trip-${r.tripCode}-part-${r.segmentNo + 1}.m4a`);
  const closePlayer = () => { if (playing) URL.revokeObjectURL(playing.url); setPlaying(null); };
  const toggle = (rideId: string) => { closePlayer(); setOpen(open === rideId ? null : rideId); };

  // the server sends every piece of each trip on the page, in order: gather them under their trip
  const trips: Trip[] = [];
  for (const r of data?.items ?? []) {
    const last = trips[trips.length - 1];
    if (last && last.rideId === r.rideId) last.parts.push(r); else trips.push({ rideId: r.rideId, parts: [r] });
  }

  return (
    <>
      <div className="head"><div><h1>Trip Recordings</h1><div className="sub">Audio recorded from the moment a driver confirms arrival. A trip is recorded in pieces of about ten minutes: open a trip to hear all of them. Use it only to look into a reported incident. Every play and download is logged.</div></div></div>
      <div style={{ marginBottom: 14 }}><SearchBox placeholder="Trip code, driver or rider name or phone, incident reference" onSearch={(s) => { setPage(1); setSearch(s); }} /></div>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {trips.length === 0 ? <div className="empty">{search ? 'No recording matches that.' : 'No trip has been recorded yet.'}</div> : (
            <table><thead><tr><th>Trip</th><th>Driver</th><th>Rider</th><th>Recorded</th><th>Pieces</th><th>Status</th><th>Incident</th><th /></tr></thead><tbody>
              {trips.map((t) => {
                const first = t.parts[0];
                const available = t.parts.filter((p) => p.status === 'AVAILABLE');
                const incidents = [...new Set(t.parts.map((p) => p.incidentRef).filter((x): x is string => !!x))];
                const totalS = t.parts.reduce((n, p) => n + p.durationS, 0);
                const totalBytes = t.parts.reduce((n, p) => n + p.sizeBytes, 0);
                const shown = open === t.rideId;
                return (
                  <Fragment key={t.rideId}>
                    <tr>
                      <td><Link to={`/trips/${first.rideId}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{first.tripCode}</Link></td>
                      <td>{first.driver.name}<div className="note">{first.driver.phone}</div></td>
                      <td>{first.rider.name}<div className="note">{first.rider.phone}</div></td>
                      <td>{dateTime(first.startedAt)}<div className="note">{length(totalS)} · {size(totalBytes)}</div></td>
                      <td>{t.parts.length}</td>
                      <td>{available.length > 0 ? <><Pill tone="green">Available</Pill><div className="note">{available.some((p) => p.incidentRef) ? 'Kept for the incident' : `Deleted ${dateTime(available[0].expiresAt)}`}</div></> : <Pill tone="grey">Deleted</Pill>}</td>
                      <td>{incidents.length ? incidents.join(', ') : '-'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn" style={{ height: 30 }} aria-expanded={shown} onClick={() => toggle(t.rideId)}>{shown ? 'Hide recordings' : 'View recordings'}</button>
                      </td>
                    </tr>
                    {shown && (
                      <tr><td colSpan={8}>
                        <table aria-label={`Recordings of trip ${first.tripCode}`}><thead><tr><th>Piece</th><th>Recorded</th><th>Status</th><th>Incident</th><th style={{ textAlign: 'right' }}>
                          {available.length > 1 && <button className="btn ghost" style={{ height: 28 }} disabled={act.busy} onClick={() => act.run(async () => { for (const p of available) await save(p); })}>Download all</button>}
                        </th></tr></thead><tbody>
                          {t.parts.map((r) => (
                            <Fragment key={r.id}>
                              <tr>
                                <td>Piece {r.segmentNo + 1}</td>
                                <td>{dateTime(r.startedAt)}<div className="note">{length(r.durationS)} · {size(r.sizeBytes)}</div></td>
                                <td><Pill tone={r.status === 'AVAILABLE' ? 'green' : 'grey'}>{r.status === 'AVAILABLE' ? 'Available' : 'Deleted'}</Pill></td>
                                <td>{r.incidentRef ?? '-'}</td>
                                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{r.status === 'AVAILABLE' && <>
                                  <button className="btn" style={{ height: 30 }} disabled={act.busy} aria-label={`Play piece ${r.segmentNo + 1}`} onClick={() => play(r)}>Play</button>{' '}
                                  <button className="btn ghost" style={{ height: 30 }} disabled={act.busy} aria-label={`Download piece ${r.segmentNo + 1}`} onClick={() => act.run(() => save(r))}>Download</button>{' '}
                                  <button className="btn ghost" style={{ height: 30 }} onClick={() => setLinking(r)}>{r.incidentRef ? 'Change incident' : 'Link incident'}</button></>}</td>
                              </tr>
                              {playing?.id === r.id && (
                                <tr><td colSpan={5}>
                                  <audio controls autoPlay src={playing.url} style={{ width: '100%' }} aria-label={`Recording of trip ${r.tripCode}, part ${r.segmentNo + 1}`} onEnded={() => undefined} />
                                  <div style={{ textAlign: 'right' }}><button className="btn ghost" style={{ height: 28 }} onClick={closePlayer}>Close player</button></div>
                                </td></tr>
                              )}
                            </Fragment>
                          ))}
                        </tbody></table>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody></table>
          )}
          {data.total > PAGE && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 18px' }}>
              <span className="note">{(page - 1) * PAGE + 1}-{Math.min(page * PAGE, data.total)} of {data.total}</span>
              <span><button className="btn ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>{' '}<button className="btn ghost" disabled={page * PAGE >= data.total} onClick={() => setPage(page + 1)}>Next</button></span>
            </div>
          )}
        </div>
      )}
      {linking && <LinkIncident rec={linking} onClose={() => setLinking(null)} onDone={() => { setLinking(null); setToast('Saved'); reload(); }} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function LinkIncident({ rec, onClose, onDone }: { rec: Rec; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState(rec.incidentRef ?? '');
  const act = useAction();
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>Incident for trip {rec.tripCode}</h3>
      <p className="note">Type the reference of the reported incident (for example the SOS or support ticket number). While a recording is linked to an incident it is not deleted by the retention rule. Leave it empty to unlink.</p>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <input className="input" style={{ width: '100%' }} value={ref} maxLength={120} placeholder="Incident reference" aria-label="Incident reference" onChange={(e) => setRef(e.target.value)} autoFocus />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={act.busy} onClick={() => act.run(async () => { await post(`/admin/recordings/${rec.id}/incident`, { reference: ref.trim() }); onDone(); })}>{act.busy ? 'Saving...' : 'Save'}</button>
      </div>
    </Modal>
  );
}
