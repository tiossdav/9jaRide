import { useCallback, useMemo, useState } from 'react';
import { call, post } from '../api';
import { Toast, go, useConfirm } from '../bits';
import { LiveMap, MapShape } from '../map';
import { Loading, Modal, Pill, useLoad } from '../ui';

type Corner = [number, number];
type State = 'draft' | 'pending' | 'live' | 'off';
interface Zone { id: string; name: string; lat: number; lng: number; boundary: Corner[]; appliesTo: 'pickup' | 'dropoff' | 'either'; multiplier: number; days: number[]; startMinute: number; endMinute: number; state: State; note: string | null; legacy: boolean; areaKm2: number }
interface Demand { zoneId: string; requests: number; unmet: number; driversFree: number; recommended: number | null }
type Draft = Omit<Zone, 'id' | 'state' | 'legacy' | 'areaKm2'> & { id?: string };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const APPLIES = { dropoff: 'Trips going there', pickup: 'Trips starting there', either: 'Trips starting or ending there' } as const;
const STATE: Record<State, { text: string; tone: 'green' | 'red' | 'amber' | 'grey'; colour: string }> = {
  live: { text: 'Live', tone: 'green', colour: '#d9480f' }, pending: { text: 'Waiting for approval', tone: 'amber', colour: '#f59f00' },
  draft: { text: 'Draft', tone: 'grey', colour: '#4c6ef5' }, off: { text: 'Off', tone: 'red', colour: '#868e96' },
};
const toClock = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinutes = (clock: string) => { const [h, m] = clock.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const dayText = (days: number[]) => (days.length === 7 ? 'Every day' : [...days].sort().map((d) => DAYS[d - 1]).join(', '));
const hoursText = (z: Pick<Zone, 'startMinute' | 'endMinute'>) => (z.startMinute === 0 && z.endMinute === 1440 ? 'All day' : `${toClock(z.startMinute)} to ${toClock(z.endMinute)}`);

/** A round first shape of `km` kilometres around a point, which staff then drag into the real shape. */
function circleAround(lat: number, lng: number, km: number): Corner[] {
  const dLat = km / 111.32, dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  return Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * 2 * Math.PI; return [lat + dLat * Math.sin(a), lng + dLng * Math.cos(a)] as Corner; });
}
const NEW: Draft = { name: '', lat: 6.4281, lng: 3.4219, boundary: circleAround(6.4281, 3.4219, 1.5), appliesTo: 'either', multiplier: 1.2, days: [1, 2, 3, 4, 5], startMinute: 16 * 60, endMinute: 20 * 60, note: null };

export default function PricingZones() {
  const { data, error, reload } = useLoad<{ maxMultiplier: number; zones: Zone[] }>('/admin/pricing-zones');
  const demand = useLoad<{ windowMinutes: number; minRequests: number; zones: Demand[] }>('/admin/pricing-zones/demand');
  const busy = useMemo(() => new Map((demand.data?.zones ?? []).map((d) => [d.zoneId, d])), [demand.data]);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const confirm = useConfirm();
  const shapes = useMemo<MapShape[]>(() => (data?.zones ?? []).map((z) => ({ corners: z.boundary, color: STATE[z.state].colour, label: z.name })), [data]);
  if (!data) return <Loading error={error} retry={reload} />;
  const act = (title: string, text: string, label: string, path: string, done: string, danger = false) =>
    confirm.ask({ title, text, confirm: label, danger }, () => go(() => post(path, {}), () => { setToast(done); reload(); }));
  return (
    <>
      <div className="head"><div><h1>Pricing Zones</h1><div className="sub">Where and when a trip costs more. Riders see one price, with this already in it. A zone counts only after a second admin approves it.</div></div><div className="grow" /><button className="btn" onClick={() => setEditing(NEW)}>+ Add zone</button></div>
      <div className="card" style={{ padding: 0 }}><LiveMap dots={[]} shapes={shapes} height={340} /></div>
      <div className="card" style={{ padding: 0, marginTop: 14 }}>
        <table><thead><tr><th>Zone</th><th>Fare</th><th>Applies to</th><th>Days</th><th>Hours (Lagos)</th><th>Busy now</th><th>State</th><th /></tr></thead><tbody>
          {data.zones.map((z) => (
            <tr key={z.id}>
              <td><b>{z.name}</b><div className="note">{z.areaKm2.toFixed(1)} km²{z.legacy ? ' · moved over from Surge Areas' : ''}</div>{z.note && z.state !== 'live' && <div className="note">{z.note}</div>}</td>
              <td>{z.multiplier}×</td><td>{APPLIES[z.appliesTo]}</td><td>{dayText(z.days)}</td><td>{hoursText(z)}</td>
              <td><BusyNow d={busy.get(z.id)} min={demand.data?.minRequests ?? 5} mins={demand.data?.windowMinutes ?? 15} /></td>
              <td><Pill tone={STATE[z.state].tone}>{STATE[z.state].text}</Pill></td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {(z.state === 'draft' || z.state === 'off') && <><button className="btn" style={{ height: 30 }} onClick={() => act(`Ask for approval of ${z.name}?`, 'Check the shape, fare, days and hours first. A different admin must then approve it before it counts in any price.', 'Yes, ask', `/admin/pricing-zones/${z.id}/propose`, 'Sent for approval')}>Ask for approval</button>{' '}</>}
                {z.state === 'pending' && <><button className="btn" style={{ height: 30 }} onClick={() => act(`Approve ${z.name}?`, `From the next price, trips ${APPLIES[z.appliesTo].toLowerCase()} here cost ${z.multiplier}× the fare, ${dayText(z.days).toLowerCase()}, ${hoursText(z).toLowerCase()}. You cannot approve a zone you asked for yourself.`, 'Yes, approve', `/admin/pricing-zones/${z.id}/approve`, 'Approved: now live')}>Approve</button>{' '}</>}
                {(z.state === 'live' || z.state === 'pending') && <><button className="btn outline-red" style={{ height: 30 }} onClick={() => act(`Switch off ${z.name}?`, 'New prices stop including it at once. Trips already priced keep the price they were shown.', 'Yes, switch off', `/admin/pricing-zones/${z.id}/off`, 'Switched off', true)}>Switch off</button>{' '}</>}
                <button className="btn ghost" style={{ height: 30 }} onClick={() => setEditing(z)}>{z.state === 'live' ? 'Edit' : 'Edit shape'}</button>{' '}
                {z.state !== 'live' && <button className="btn outline-red" style={{ height: 30 }} onClick={() => confirm.ask({ title: `Delete ${z.name}?`, text: 'This removes the zone for good.', confirm: 'Yes, delete', danger: true },
                  () => go(() => call('DELETE', `/admin/pricing-zones/${z.id}`), () => { setToast('Deleted'); reload(); }))}>Delete</button>}
              </td>
            </tr>
          ))}
          {data.zones.length === 0 && <tr><td colSpan={8}><div className="empty">No zones. Every trip costs the normal fare.</div></td></tr>}
        </tbody></table>
      </div>
      <div className="note" style={{ marginTop: 10 }}>Where zones overlap, only the highest one counts. The most a zone may charge is {data.maxMultiplier}× the fare. Changing a zone puts it back to a draft, so it needs approving again. "Busy now" is only a suggestion from recent requests and free drivers: it never changes a price.</div>
      {editing && <ZoneForm zone={editing} max={data.maxMultiplier} others={data.zones.filter((o) => o.id !== editing.id)} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setToast('Saved as a draft'); reload(); }} />}
      {confirm.node}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function BusyNow({ d, min, mins }: { d?: Demand; min: number; mins: number }) {
  if (!d) return <span className="note">…</span>;
  return (
    <div>
      <div>{d.requests} request{d.requests === 1 ? '' : 's'}{d.unmet ? `, ${d.unmet} unmet` : ''} · {d.driversFree} driver{d.driversFree === 1 ? '' : 's'} free</div>
      <div className="note">{d.recommended === null ? `Too few requests in ${mins} min (under ${min}) to suggest` : d.recommended > 1 ? `Suggests ${d.recommended}×` : 'No increase suggested'}</div>
    </div>
  );
}

function ZoneForm({ zone, max, others, onClose, onDone }: { zone: Draft; max: number; others: Zone[]; onClose: () => void; onDone: () => void }) {
  const [z, setZ] = useState<Draft>(zone);
  // the shape the map draws; dragging a corner changes z.boundary but not this, so the map is not redrawn under the hand
  const [drawn, setDrawn] = useState<Corner[]>(zone.boundary);
  const [size, setSize] = useState(1.5);
  const confirm = useConfirm();
  const set = (patch: Partial<Draft>) => setZ((old) => ({ ...old, ...patch }));
  const edit = useCallback((corners: Corner[]) => setZ((old) => ({ ...old, boundary: corners })), []);
  const shapes = useMemo<MapShape[]>(() => [
    ...others.map((o) => ({ corners: o.boundary, color: '#868e96' })),
    { corners: drawn, color: '#d9480f', editable: true, onEdit: edit },
  ], [drawn, others, edit]);
  const redraw = (lat: number, lng: number, km: number) => { const c = circleAround(lat, lng, km); setDrawn(c); set({ lat, lng, boundary: c }); };
  const ok = z.name.trim().length >= 2 && z.multiplier > 1 && z.multiplier <= max && z.days.length > 0 && z.startMinute !== z.endMinute && z.boundary.length >= 3;
  const save = () => {
    const { id, ...body } = z;
    return id ? call('PUT', `/admin/pricing-zones/${id}`, body) : post('/admin/pricing-zones', body);
  };
  return (
    <Modal onClose={onClose}>
      <h3 style={{ fontSize: 16, fontWeight: 700 }}>{zone.id ? 'Edit zone' : 'Add a zone'}</h3>
      <div className="field"><label htmlFor="zn">Name (only staff see it)</label><input id="zn" className="input" placeholder="Victoria Island" value={z.name} onChange={(e) => set({ name: e.target.value })} autoFocus /></div>
      <div className="note">Drag a corner to move it. Drag the small dot between two corners to add a corner. Press the map to start the shape again, as a circle, round that spot.</div>
      <LiveMap dots={[{ lat: z.lat, lng: z.lng, color: '#d9480f', place: true }]} shapes={shapes} onPick={(lat, lng) => redraw(lat, lng, size)} height={300} focus={drawn} />
      <div className="field"><label htmlFor="zr">Size of the starting circle: {size.toFixed(1)} km</label><input id="zr" type="range" min={0.5} max={6} step={0.1} value={size} onChange={(e) => { const km = Number(e.target.value); setSize(km); redraw(z.lat, z.lng, km); }} /></div>
      <div className="field"><label htmlFor="zm">Multiply the fare by (up to {max})</label><input id="zm" className="input" type="number" min={1.05} max={max} step={0.05} value={z.multiplier} onChange={(e) => set({ multiplier: Number(e.target.value) })} /></div>
      <div className="field"><label htmlFor="za">Applies to</label><select id="za" className="input" value={z.appliesTo} onChange={(e) => set({ appliesTo: e.target.value as Zone['appliesTo'] })}>{Object.entries(APPLIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div className="field"><label>Days</label><div>{DAYS.map((d, i) => <label key={d} style={{ marginRight: 10 }}><input type="checkbox" checked={z.days.includes(i + 1)} onChange={(e) => set({ days: e.target.checked ? [...z.days, i + 1] : z.days.filter((x) => x !== i + 1) })} /> {d}</label>)}</div></div>
      <div className="field"><label>Hours, Lagos time</label>
        <div><input aria-label="From" type="time" className="input" style={{ width: 130 }} value={toClock(z.startMinute)} onChange={(e) => set({ startMinute: toMinutes(e.target.value) })} /> to{' '}
          <input aria-label="To" type="time" className="input" style={{ width: 130 }} value={toClock(z.endMinute)} onChange={(e) => set({ endMinute: toMinutes(e.target.value) || 1440 })} /></div>
        <div className="note">00:00 to 00:00 means all day.</div></div>
      <div className="field"><label htmlFor="zt">Note (only staff see it)</label><input id="zt" className="input" value={z.note ?? ''} maxLength={300} onChange={(e) => set({ note: e.target.value })} /></div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!ok} onClick={() => confirm.ask({ title: `Save ${z.name.trim()}?`, text: 'It is saved as a draft and changes no price until a different admin approves it.', confirm: 'Yes, save' }, () => go(save, onDone))}>Save</button>
      </div>
      {confirm.node}
    </Modal>
  );
}
