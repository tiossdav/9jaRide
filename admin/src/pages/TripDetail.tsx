import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Link, useCanOpenPeople } from '../links';
import { AdjustModal } from '../adjust';
import { call } from '../api';
import { Toast } from '../bits';
import { LiveMap, Loading, dateTime, duration, naira, paymentChip, statusChip, timeOnly, title, useLoad } from '../ui';
import type { MapDot, MapLine } from '../ui';
import { useRideTypes } from '../rideTypes';

interface Trip {
  id: string; code: string; status: string; paymentStatus: string; method: string; category: string; createdAt: string; scheduledFor: string | null;
  pickup: { address: string | null }; dropoff: { address: string | null };
  rider: { id: string; name: string; phone: string };
  driver: { id: string; name: string; phone: string; vehicle: string | null } | null;
  tracking: { pickupLegM: number; tripM: number; acceptedPoints: number; ignoredPoints: number; final: boolean; ignoredBecause?: { noise: number; inaccurate: number; jump: number; duplicate: number } } | null;
  check?: { endedFarM: number | null; flagged: boolean } | null;
  fare: { totalKobo: number; distanceM: number; durationS: number; waitingS: number; outsideEstimate: boolean; lines: { kind: string; label: string; amountKobo: number }[]; rates: { category: string; effectiveFrom: string } | null } | null;
  estimate: { lowKobo: number; highKobo: number } | null;
  timeline: { status: string; reason: string | null; at: string }[];
  chat?: { from: string; role: string; text: string; at: string }[];
}

/** In words, why GPS readings were not counted toward the distance. Trips from before the reasons were recorded show only the total. */
function ignoredWhy(t: NonNullable<Trip['tracking']>): string {
  const b = t.ignoredBecause;
  if (!b || b.noise + b.inaccurate + b.jump + b.duplicate === 0) return 'not recorded for this trip';
  return [
    b.noise && `${b.noise} standing still or crawling (under 8 m)`,
    b.inaccurate && `${b.inaccurate} weak signal (worse than 50 m)`,
    b.jump && `${b.jump} jumped (faster than a car)`,
    b.duplicate && `${b.duplicate} repeated or out of order`,
  ].filter(Boolean).join(' · ');
}

interface Trail {
  source: 'live' | 'archive' | 'none'; reason: string | null; held: boolean; retentionDays: number; total: number; status: string;
  pickup: { lat: number; lng: number }; dropoff: { lat: number; lng: number };
  points: { lat: number; lng: number; at: string; accuracyM: number | null; speedKmh: number | null }[];
}
const KEPT_BECAUSE: Record<string, string> = { flagged: 'this trip was flagged by the distance check', sos: 'this trip had an SOS', held: 'staff chose to keep it' };

/**
 * The route the driver actually drove, drawn from their GPS readings, with the pickup and drop-off. Readings are kept for a few days; after that only flagged trips,
 * trips with an SOS and trips staff kept still have one. Every look is written to the audit trail.
 */
function TrailCard({ tripId, pickup, dropoff }: { tripId: string; pickup: { address: string | null }; dropoff: { address: string | null } }) {
  const { data: r, error, reload } = useLoad<Trail>(`/admin/console/trips/${tripId}/trail`);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!r) return <div className="card"><h3>Route driven</h3><Loading error={error} retry={reload} /></div>;
  const path = r.points.map((p) => [p.lat, p.lng] as [number, number]);
  const dots: MapDot[] = [
    { lat: r.pickup.lat, lng: r.pickup.lng, color: '#3b82f6', place: true, label: `Pickup: ${pickup.address ?? 'coordinates only'}` },
    { lat: r.dropoff.lat, lng: r.dropoff.lng, color: '#d9631a', place: true, label: `Drop-off: ${dropoff.address ?? 'coordinates only'}` },
    ...(path.length ? [{ lat: path[path.length - 1][0], lng: path[path.length - 1][1], color: '#0f7a12', label: `Last reading, ${timeOnly(r.points[r.points.length - 1].at)}` }] : []),
  ];
  const lines: MapLine[] = path.length > 1 ? [{ points: path, color: '#0f7a12', weight: 4 }] : [];
  const focus = [...path, [r.pickup.lat, r.pickup.lng] as [number, number], [r.dropoff.lat, r.dropoff.lng] as [number, number]];
  async function keep() {
    setBusy(true);
    try { await call('POST', `/admin/console/trips/${tripId}/keep-trail`, {}); setNote('This route will be kept'); reload(); }
    catch { setNote('Could not keep it. Try again.'); } finally { setBusy(false); }
  }
  return (
    <div className="card"><h3>Route driven</h3>
      {r.source === 'none' ? (
        <div className="hint" style={{ marginTop: 8 }}>No route is stored for this trip. GPS readings are cleared {r.retentionDays} days after they are taken, except for flagged trips, trips with an SOS and trips someone chose to keep.</div>
      ) : (
        <>
          <LiveMap dots={dots} lines={lines} focus={focus} height={300} />
          <div className="note" style={{ marginTop: 8 }}>
            {r.total} reading{r.total === 1 ? '' : 's'}{r.points.length < r.total ? `, showing ${r.points.length}` : ''}.{' '}
            {r.source === 'live'
              ? `Kept for ${r.retentionDays} days, then cleared unless the trip is flagged, has an SOS, or someone keeps it.`
              : `Kept past ${r.retentionDays} days because ${KEPT_BECAUSE[r.reason ?? ''] ?? 'it was set aside'}.`}
          </div>
          {r.source === 'live' && !r.held && <div style={{ marginTop: 8 }}><button className="btn ghost" onClick={keep} disabled={busy}>{busy ? 'Keeping…' : 'Keep this route'}</button></div>}
          {r.held && <div style={{ marginTop: 8 }}><span className="chip">Kept by staff</span></div>}
        </>
      )}
      {note && <Toast text={note} onDone={() => setNote(null)} />}
    </div>
  );
}

export default function TripDetail() {
  const { paused } = useRideTypes();
  const { id } = useParams();
  const canSeeTrail = useCanOpenPeople(); // the GPS trail follows a person's movements: a look-only partner is not shown it
  const { data: t, error, reload } = useLoad<Trip>(`/admin/console/trips/${id}`);
  const [adjust, setAdjust] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  if (!t) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="head">
        <div><Link to="/trips" className="note">← Trips</Link><h1>Trip {t.code}</h1><div className="sub">{dateTime(t.createdAt)}{!paused && <> · {title(t.category)}</>} · {title(t.method)}</div></div>
        <div className="grow" />{statusChip(t.status)}{paymentChip(t.paymentStatus)}
        {t.status === 'TRIP_COMPLETED' && <button className="btn ghost" onClick={() => setAdjust(true)}>Refund or adjust</button>}
      </div>
      <div className="grid g2">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card"><h3>Route</h3>
            <div className="line"><span className="note">Pickup</span><span>{t.pickup.address ?? 'Coordinates only'}</span></div>
            <div className="line"><span className="note">Drop-off</span><span>{t.dropoff.address ?? 'Coordinates only'}</span></div>
            {t.fare && <div className="line"><span className="note">Distance (charged)</span><span>{(t.fare.distanceM / 1000).toFixed(1)} km</span></div>}
            {t.tracking && <><div className="line"><span className="note">Driver to pickup (GPS)</span><span>{(t.tracking.pickupLegM / 1000).toFixed(1)} km</span></div><div className="line"><span className="note">Trip distance (GPS){t.tracking.final ? '' : ', so far'}</span><span>{(t.tracking.tripM / 1000).toFixed(1)} km</span></div><div className="line"><span className="note">GPS readings used / ignored</span><span>{t.tracking.acceptedPoints} / {t.tracking.ignoredPoints}</span></div>
              {t.tracking.ignoredPoints > 0 && <div className="line"><span className="note">Why readings were ignored</span><span style={{ textAlign: 'right' }}>{ignoredWhy(t.tracking)}</span></div>}</>}
            {t.check?.endedFarM != null && <div className="line"><span className="note">Trip ended from the drop-off</span><span>{t.check.endedFarM >= 1000 ? `${(t.check.endedFarM / 1000).toFixed(1)} km` : `${t.check.endedFarM} m`} away{t.check.flagged && t.check.endedFarM > 1500 ? <> <span className="chip amber" title="The driver ended the trip well short of where the rider was going">Ended short</span></> : null}</span></div>}</div>
          {t.driver && canSeeTrail && <TrailCard tripId={t.id} pickup={t.pickup} dropoff={t.dropoff} />}
          <div className="card"><h3>People</h3>
            <div className="line"><span className="note">Rider</span><span><Link to={`/people/${t.rider.id}`} style={{ color: 'var(--accent)' }}>{t.rider.name}</Link> · {t.rider.phone}</span></div>
            <div className="line"><span className="note">Driver</span><span>{t.driver ? <><Link to={`/people/${t.driver.id}`} style={{ color: 'var(--accent)' }}>{t.driver.name}</Link> · {t.driver.phone}</> : 'Not assigned'}</span></div>
            {t.driver?.vehicle && <div className="line"><span className="note">Vehicle</span><span>{t.driver.vehicle}</span></div>}</div>
          <div className="card"><h3>Timeline</h3>
            <div className="timeline" style={{ marginTop: 8 }}>{t.timeline.map((h, i) => (
              <div className="tl" key={i}><span className="note">{timeOnly(h.at)}</span><span>{title(h.status)}</span><span className="note">{h.reason ?? ''}</span></div>))}</div></div>
          {t.chat && t.chat.length > 0 && <div className="card"><h3>Chat between rider and driver</h3>
            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>{t.chat.map((m, i) => (<div key={i} style={{ display: 'flex', gap: 8, fontSize: 13 }}><span className="note" style={{ width: 52, flex: 'none' }}>{timeOnly(m.at)}</span><b style={{ flex: 'none' }}>{m.from} <span className="note">({m.role})</span></b><span>{m.text}</span></div>))}</div></div>}
        </div>
        <div className="card" style={{ alignSelf: 'start' }}>
          <h3>Fare snapshot</h3>
          {t.fare ? (
            <>
              {t.fare.rates && <div className="hint">Rates used: {!paused && <>{title(t.fare.rates.category)} · </>}effective {dateTime(t.fare.rates.effectiveFrom)}</div>}
              <div style={{ marginTop: 8 }}>
                {t.fare.lines.map((l) => <div className="line" key={l.kind}><span>{l.label}</span><span>{naira(l.amountKobo, true)}</span></div>)}
                <div className="line total"><span>Total</span><span>{naira(t.fare.totalKobo)}</span></div>
              </div>
              {t.estimate && <div className="note" style={{ marginTop: 8 }}>{t.fare.outsideEstimate ? 'Outside' : 'Within'} estimate {naira(t.estimate.lowKobo)} - {naira(t.estimate.highKobo)}</div>}
              <div className="note" style={{ marginTop: 4 }}>Trip time {duration(t.fare.durationS)} · waiting {duration(t.fare.waitingS)}</div>
            </>
          ) : (
            <div className="hint" style={{ marginTop: 8 }}>No fare yet: the trip has not been completed.{t.estimate ? ` Estimate ${naira(t.estimate.lowKobo)} - ${naira(t.estimate.highKobo)}.` : ''}</div>
          )}
        </div>
      </div>
      {adjust && <AdjustModal userId={t.rider.id} rideId={t.id} who={`trip ${t.code}`} onClose={() => setAdjust(false)} onDone={() => setToast('Sent for approval')} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}
