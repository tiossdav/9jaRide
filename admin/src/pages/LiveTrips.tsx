import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { kv } from '../bits';
import { LiveMap, Loading, MapDot, MapLine, Stat, dateTime, statusChip, timeOnly, title, useLoad } from '../ui';

// Live trip GPS monitoring: every trip in progress on one map, where its driver is right now, and how far to trust that. Reads the same GPS readings the
// phones send to the server and refreshes by itself every few seconds. Nothing here changes a trip.

type Signal = 'live' | 'delayed' | 'stale' | 'none';
interface Current { lat: number | null; lng: number | null; at: string | null; speedKmh: number | null; accuracyM: number | null; ageSeconds: number | null; signal: Signal }
interface Person { id: string; name: string; phone: string }
interface Trip {
  id: string; code: string; status: string; category: string;
  pickup: { lat: number; lng: number; address: string | null }; dropoff: { lat: number; lng: number; address: string | null };
  rider: Person; driver: (Person & { vehicle: string | null }) | null;
  acceptedAt: string | null; startedAt: string | null;
  current: Current; route: { lat: number; lng: number; at?: string; speedKmh?: number | null; accuracyM?: number | null }[];
  distanceM: { toPickup: number; trip: number };
}
interface List { at: string; trips: Trip[]; counts: { ongoing: number; live: number; delayed: number; stale: number; none: number } }
interface Detail extends Trip { ongoing: boolean; timeline: { status: string; reason: string | null; at: string }[] }

const COLOR: Record<Signal, string> = { live: '#34c759', delayed: '#f0a43a', stale: '#e5484d', none: '#8aa392' };
const WORDS: Record<Signal, string> = { live: 'Live', delayed: 'Delayed', stale: 'Stale', none: 'No GPS signal' };

/** "4s ago", "3 min ago": how old a reading is, in the fewest words. */
export const ago = (s: number | null) => (s == null ? 'never' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`);
const km = (m: number) => `${(m / 1000).toFixed(1)} km`;

/** How good a GPS fix is, from its accuracy radius in metres. */
const fix = (m: number | null) => (m == null ? null : m <= 20 ? 'good' : m <= 50 ? 'fair' : 'poor');

export function SignalChip({ c }: { c: Current }) {
  const cls = c.signal === 'live' ? 'chip' : c.signal === 'delayed' ? 'chip amber' : c.signal === 'stale' ? 'chip red' : 'chip grey';
  const hint = c.signal === 'live' ? 'The phone is sending its position' : c.signal === 'delayed' ? 'The last reading is more than 30 seconds old' : c.signal === 'stale' ? 'The last reading is more than 2 minutes old: the dot may not be where the car is' : 'No position has come in for this trip';
  return <span className={cls} title={hint}>{c.signal === 'none' ? WORDS.none : `${WORDS[c.signal]} · ${ago(c.ageSeconds)}`}</span>;
}

export default function LiveTrips() {
  const { data: d, error, reload } = useLoad<List>('/admin/console/live-trips', 5_000);
  const [picked, setPicked] = useState<string | null>(null);
  const selected = d?.trips.find((t) => t.id === picked) ?? null;

  const dots = useMemo<MapDot[]>(() => {
    const out: MapDot[] = [];
    for (const t of d?.trips ?? []) {
      const c = t.current;
      if (c.lat == null || c.lng == null) continue;
      out.push({
        lat: c.lat, lng: c.lng, color: COLOR[c.signal], faded: c.signal === 'stale', selected: t.id === picked, onClick: () => setPicked(t.id),
        label: `${t.code}: ${t.driver?.name ?? 'Driver'} with ${t.rider.name} · ${WORDS[c.signal]}${c.ageSeconds != null ? `, ${ago(c.ageSeconds)}` : ''}${c.accuracyM != null ? ` · ±${Math.round(c.accuracyM)} m` : ''}`,
      });
    }
    // the chosen trip also shows where it started from and where it is going
    if (selected) {
      out.push({ lat: selected.pickup.lat, lng: selected.pickup.lng, color: '#3b82f6', place: true, label: `Pickup: ${selected.pickup.address ?? 'coordinates only'}` });
      out.push({ lat: selected.dropoff.lat, lng: selected.dropoff.lng, color: '#d9631a', place: true, label: `Destination: ${selected.dropoff.address ?? 'coordinates only'}` });
    }
    return out;
  }, [d, picked, selected]);

  const lines = useMemo<MapLine[]>(() => (d?.trips ?? []).filter((t) => t.route.length > 1).map((t) => ({
    points: t.route.map((p) => [p.lat, p.lng] as [number, number]), color: COLOR[t.current.signal], weight: t.id === picked ? 6 : 3,
  })), [d, picked]);

  const focus = useMemo<[number, number][] | null>(() => {
    if (!selected) return null;
    const c = selected.current;
    return [[selected.pickup.lat, selected.pickup.lng], [selected.dropoff.lat, selected.dropoff.lng], ...(c.lat != null && c.lng != null ? [[c.lat, c.lng] as [number, number]] : [])];
  }, [picked]); // eslint-disable-line react-hooks/exhaustive-deps -- reframe when the choice changes, not on every refresh
  if (!d) return <Loading error={error} retry={reload} />;
  const trouble = d.counts.delayed + d.counts.stale + d.counts.none;
  return (
    <>
      <div className="head"><div><h1>Live trip GPS monitoring</h1><div className="sub">Every trip in progress and where its driver is. Updates every 5 seconds. Last refresh {timeOnly(d.at)}.</div></div></div>
      {error && <div className="banner">Could not refresh: {error}. Showing the last update.</div>}
      {trouble > 0 && <div className="banner" role="status">{trouble} of {d.counts.ongoing} {trouble === 1 ? 'trip has' : 'trips have'} a delayed, stale or missing GPS signal. Those positions may not be where the car is.</div>}
      <div className="stats">
        <Stat icon="pin" label="Trips in progress" value={d.counts.ongoing} />
        <Stat icon="map" label="Live signal" value={d.counts.live} note="reading under 30 s old" />
        <Stat icon="warn" label="Delayed" value={d.counts.delayed} note="30 s to 2 min" />
        <Stat icon="warn" label="Stale or no GPS" value={d.counts.stale + d.counts.none} note={`${d.counts.stale} stale · ${d.counts.none} none`} />
      </div>
      <div className="grid g21" style={{ marginTop: 14 }}>
        <div className="card">
          <h3>Live map</h3>
          <div style={{ display: 'flex', gap: 6, margin: '8px 0 10px', flexWrap: 'wrap' }}>
            <span className="chip">● Live</span><span className="chip amber">● Delayed</span><span className="chip red">● Stale</span><span className="chip blue">▢ Pickup</span><span className="chip" style={{ color: '#d9631a', background: 'rgba(217,99,26,.14)' }}>▢ Destination</span>
          </div>
          <LiveMap dots={dots} lines={lines} height={480} focus={focus} />
          {d.trips.length === 0 && <div className="empty" style={{ marginTop: 10 }}>No trips in progress.</div>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {picked && <TripPanel id={picked} onClose={() => setPicked(null)} />}
          <div className="card">
            <h3>Trips in progress</h3>
            {d.trips.length === 0 ? <div className="empty">No trips in progress.</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                {d.trips.map((t) => (
                  <button key={t.id} type="button" onClick={() => setPicked(t.id === picked ? null : t.id)} aria-pressed={t.id === picked} aria-label={`Trip ${t.code}`}
                    style={{ textAlign: 'left', border: '1px solid ' + (t.id === picked ? 'var(--accent)' : 'var(--border)'), background: 'var(--raised)', borderRadius: 10, padding: '10px 12px', color: 'var(--text)', cursor: 'pointer', font: 'inherit' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}><b>{t.code}</b>{statusChip(t.status)}</div>
                    <div className="note" style={{ margin: '4px 0 6px', overflowWrap: 'anywhere' }}>{t.driver?.name ?? 'No driver'} → {t.rider.name}</div>
                    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      <SignalChip c={t.current} />
                      {fix(t.current.accuracyM) === 'poor' && <span className="chip amber" title="The phone says its position could be off by this much, so the dot may not be exact">Weak GPS · ±{Math.round(t.current.accuracyM as number)} m</span>}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** One trip in full, refreshing on its own. */
function TripPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: t, error, reload } = useLoad<Detail>(`/admin/console/live-trips/${id}`, 5_000);
  if (!t) return <div className="card"><Loading error={error} retry={reload} /></div>;
  const c = t.current;
  const fixWord = fix(c.accuracyM);
  const covered = t.distanceM.toPickup + t.distanceM.trip;
  return (
    <div className="card" aria-label={`Details of trip ${t.code}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 style={{ flex: 1 }}>Trip {t.code}</h3>{statusChip(t.status)}
        <button className="btn ghost" style={{ height: 28, padding: '0 10px' }} onClick={onClose} aria-label="Close the trip details">Close</button>
      </div>
      {!t.ongoing && <div className="banner" role="status">This trip is no longer in progress.</div>}
      <div style={{ margin: '8px 0' }}><SignalChip c={c} /></div>

      <div className="note" style={{ marginTop: 8 }}>PEOPLE</div>
      {kv('Rider', <span><Link to={`/people/${t.rider.id}`} style={{ color: 'var(--accent)' }}>{t.rider.name}</Link> · {t.rider.phone}</span>)}
      {kv('Driver', t.driver ? <span><Link to={`/people/${t.driver.id}`} style={{ color: 'var(--accent)' }}>{t.driver.name}</Link> · {t.driver.phone}</span> : '-')}
      {t.driver?.vehicle && kv('Vehicle', t.driver.vehicle)}

      <div className="note" style={{ marginTop: 10 }}>JOURNEY</div>
      {kv('Pickup', t.pickup.address ?? `${t.pickup.lat.toFixed(5)}, ${t.pickup.lng.toFixed(5)}`)}
      {kv('Destination', t.dropoff.address ?? `${t.dropoff.lat.toFixed(5)}, ${t.dropoff.lng.toFixed(5)}`)}
      {kv('Accepted', t.acceptedAt ? dateTime(t.acceptedAt) : '-')}
      {kv('Trip started', t.startedAt ? dateTime(t.startedAt) : 'Not yet')}

      <div className="note" style={{ marginTop: 10 }}>LIVE GPS</div>
      {kv('Coordinates', c.lat != null && c.lng != null ? `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}` : 'No position yet')}
      {kv('Speed', c.speedKmh != null ? `${Math.round(c.speedKmh)} km/h` : 'Not reported')}
      {kv('GPS accuracy', c.accuracyM != null ? `±${Math.round(c.accuracyM)} m${fixWord ? ` (${fixWord})` : ''}` : 'Not reported')}
      {kv('Last update', c.at ? `${timeOnly(c.at)} (${ago(c.ageSeconds)})` : 'No reading yet')}

      <div className="note" style={{ marginTop: 10 }}>DISTANCE AND ROUTE</div>
      {kv('Distance covered', km(covered))}
      {kv('To the pickup', km(t.distanceM.toPickup))}
      {kv('On the trip', km(t.distanceM.trip))}
      {kv('Route recorded', `${t.route.length} point${t.route.length === 1 ? '' : 's'}`)}
      <div className="note" style={{ marginTop: 6 }}>The route is drawn on the map. Distance counts only readings that passed the checks, so it can be a little less than the line looks.</div>
      <div style={{ marginTop: 10 }}><Link to={`/trips/${t.id}`} style={{ color: 'var(--accent)' }}>Open the full trip record</Link> · {title(t.category)}</div>
    </div>
  );
}
