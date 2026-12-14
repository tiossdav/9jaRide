import { useCallback, useMemo, useState } from 'react';
import { call, post } from '../api';
import { Toast, go, useConfirm } from '../bits';
import { LiveMap } from '../map';
import { Loading, Modal, Pill, useLoad } from '../ui';

interface Zone { id: string; name: string; lat: number; lng: number; radiusM: number; appliesTo: 'pickup' | 'dropoff' | 'either'; multiplier: number; days: number[]; startMinute: number; endMinute: number; active: boolean }
type Draft = Omit<Zone, 'id'> & { id?: string };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const APPLIES = { dropoff: 'Trips going there', pickup: 'Trips starting there', either: 'Trips starting or ending there' } as const;
const toClock = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinutes = (clock: string) => { const [h, m] = clock.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const dayText = (days: number[]) => (days.length === 7 ? 'Every day' : [...days].sort().map((d) => DAYS[d - 1]).join(', '));
const hoursText = (z: Zone) => (z.startMinute === 0 && z.endMinute === 1440 ? 'All day' : `${toClock(z.startMinute)} to ${toClock(z.endMinute)}`);
const NEW: Draft = { name: '', lat: 6.4281, lng: 3.4219, radiusM: 1500, appliesTo: 'dropoff', multiplier: 1.2, days: [1, 2, 3, 4, 5], startMinute: 16 * 60, endMinute: 20 * 60, active: true };

export default function SurgeAreas() {
  const { data, error, reload } = useLoad<{ maxMultiplier: number; zones: Zone[] }>('/admin/surge-zones');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const confirm = useConfirm();
  const circles = useMemo(() => (data?.zones ?? []).map((z) => ({ lat: z.lat, lng: z.lng, radiusM: z.radiusM, color: z.active ? '#d9480f' : '#868e96' })), [data]);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="head"><div><h1>Surge Areas</h1><div className="sub">Where and when a trip costs more. Riders see one price, with this already in it.</div></div><div className="grow" /><button className="btn" onClick={() => setEditing(NEW)}>+ Add surge area</button></div>
      <div className="card" style={{ padding: 0 }}><LiveMap dots={[]} circles={circles} height={320} /></div>
      <div className="card" style={{ padding: 0, marginTop: 14 }}>
        <table><thead><tr><th>Name</th><th>Fare</th><th>Applies to</th><th>Days</th><th>Hours (Lagos)</th><th>State</th><th /></tr></thead><tbody>
          {data.zones.map((z) => (
            <tr key={z.id}>
              <td><b>{z.name}</b><div className="note">{(z.radiusM / 1000).toFixed(1)} km around</div></td>
              <td>{z.multiplier}×</td><td>{APPLIES[z.appliesTo]}</td><td>{dayText(z.days)}</td><td>{hoursText(z)}</td>
              <td>{z.active ? <Pill tone="green">On</Pill> : <Pill tone="red">Off</Pill>}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button className="btn ghost" style={{ height: 30 }} onClick={() => setEditing(z)}>Edit</button>{' '}
                <button className="btn outline-red" style={{ height: 30 }} onClick={() => confirm.ask({ title: `Delete ${z.name}?`, text: 'New prices stop including it at once. Trips already priced keep the price they were shown.', confirm: 'Yes, delete', danger: true },
                  () => go(() => call('DELETE', `/admin/surge-zones/${z.id}`), () => { setToast('Deleted'); reload(); }))}>Delete</button>
              </td>
            </tr>
          ))}
          {data.zones.length === 0 && <tr><td colSpan={7}><div className="empty">No surge areas. Every trip costs the normal fare.</div></td></tr>}
        </tbody></table>
      </div>
      <div className="note" style={{ marginTop: 10 }}>Where areas overlap, only the highest one counts. The most an area may charge is {data.maxMultiplier}× the fare.</div>
      {editing && <ZoneForm zone={editing} max={data.maxMultiplier} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setToast('Saved'); reload(); }} />}
      {confirm.node}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function ZoneForm({ zone, max, onClose, onDone }: { zone: Draft; max: number; onClose: () => void; onDone: () => void }) {
  const [z, setZ] = useState<Draft>(zone);
  const confirm = useConfirm();
  const set = (patch: Partial<Draft>) => setZ((old) => ({ ...old, ...patch }));
  const pick = useCallback((lat: number, lng: number) => setZ((old) => ({ ...old, lat, lng })), []);
  const circle = useMemo(() => [{ lat: z.lat, lng: z.lng, radiusM: z.radiusM, color: '#d9480f' }], [z.lat, z.lng, z.radiusM]);
  const ok = z.name.trim().length >= 2 && z.multiplier > 1 && z.multiplier <= max && z.days.length > 0 && z.startMinute !== z.endMinute && z.radiusM >= 100 && z.radiusM <= 20000;
  const save = () => {
    const { id, ...body } = z;
    return id ? call('PUT', `/admin/surge-zones/${id}`, body) : post('/admin/surge-zones', body);
  };
  return (
    <Modal onClose={onClose}>
      <h3 style={{ fontSize: 16, fontWeight: 700 }}>{zone.id ? 'Edit surge area' : 'Add a surge area'}</h3>
      <div className="field"><label htmlFor="zn">Name (only staff see it)</label><input id="zn" className="input" placeholder="Victoria Island evening" value={z.name} onChange={(e) => set({ name: e.target.value })} autoFocus /></div>
      <div className="note">Press the map to place the centre of the area.</div>
      <LiveMap dots={[{ lat: z.lat, lng: z.lng, color: '#d9480f', place: true }]} circles={circle} onPick={pick} height={240} />
      <div className="field"><label htmlFor="zr">Size: {(z.radiusM / 1000).toFixed(1)} km around the centre</label><input id="zr" type="range" min={200} max={8000} step={100} value={z.radiusM} onChange={(e) => set({ radiusM: Number(e.target.value) })} /></div>
      <div className="field"><label htmlFor="zm">Multiply the fare by (up to {max})</label><input id="zm" className="input" type="number" min={1.05} max={max} step={0.05} value={z.multiplier} onChange={(e) => set({ multiplier: Number(e.target.value) })} /></div>
      <div className="field"><label htmlFor="za">Applies to</label><select id="za" className="input" value={z.appliesTo} onChange={(e) => set({ appliesTo: e.target.value as Zone['appliesTo'] })}>{Object.entries(APPLIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div className="field"><label>Days</label><div>{DAYS.map((d, i) => <label key={d} style={{ marginRight: 10 }}><input type="checkbox" checked={z.days.includes(i + 1)} onChange={(e) => set({ days: e.target.checked ? [...z.days, i + 1] : z.days.filter((x) => x !== i + 1) })} /> {d}</label>)}</div></div>
      <div className="field"><label>Hours, Lagos time</label>
        <div><input aria-label="From" type="time" className="input" style={{ width: 130 }} value={toClock(z.startMinute)} onChange={(e) => set({ startMinute: toMinutes(e.target.value) })} /> to{' '}
          <input aria-label="To" type="time" className="input" style={{ width: 130 }} value={toClock(z.endMinute)} onChange={(e) => set({ endMinute: toMinutes(e.target.value) || 1440 })} /></div>
        <div className="note">00:00 to 00:00 means all day.</div></div>
      <div className="field"><label><input type="checkbox" checked={z.active} onChange={(e) => set({ active: e.target.checked })} /> Switched on</label></div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!ok} onClick={() => confirm.ask({ title: `Charge ${z.multiplier}× in ${z.name.trim()}?`, text: `${APPLIES[z.appliesTo]}, ${dayText(z.days).toLowerCase()}. Riders are charged this from their next price.`, confirm: 'Yes, save' }, () => go(save, onDone))}>Save</button>
      </div>
      {confirm.node}
    </Modal>
  );
}
