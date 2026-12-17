import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Link } from '../links';
import { post } from '../api';
import { AdjustModal } from '../adjust';
import { AddVehicleModal } from './VehicleDetail';
import { DocumentViewer, NinChip, ReasonModal, Toast, kv } from '../bits';
import { arrangementLabel, AuthImage, dateTime, documentLabel, formatPlate, initials, Loading, naira, Stat, statusChip, title, useLoad } from '../ui';
import { Plan, statusPill } from './VehiclePlans';
import { CustomerProfile } from './CustomerProfile';

interface Person {
  id: string; name: string; phone: string; email: string | null; referralCode: string | null; homeAddress: string | null; riderRating: number | null; riderRatings: number; role: 'rider' | 'driver'; status: 'active' | 'suspended'; joinedAt: string;
  completedTrips: number; cancelledTrips: number; totalKobo: number; rating: number | null; ratings: number; walletKobo: number;
  vehicles: { id: string; category: string; make: string; colour: string; plate: string; active: boolean; arrangement: string; owner_name: string | null; owner_phone: string | null }[];
  application: { id: string; status: string; arrangement: string } | null;
  vehiclePlan: Plan | null;
  recentTrips: { id: string; code: string; status: string; at: string; totalKobo: number | null }[];
  statusHistory: { status: string; reason: string; at: string; by: string | null }[];
}

/** One page for both a driver and a customer; the driver gets vehicles and rating on top. */
export default function PersonPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: p, error, reload } = useLoad<Person>(`/admin/console/people/${id}`);
  const [ask, setAsk] = useState<'suspend' | 'reinstate' | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [addingVehicle, setAddingVehicle] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  if (!p) return <Loading error={error} retry={reload} />;
  const driver = p.role === 'driver';
  const back = driver ? '/drivers' : '/customers';

  return (
    <>
      {!driver ? <CustomerProfile c={p} onSuspend={() => setAsk('suspend')} onReinstate={() => setAsk('reinstate')} onAdjust={() => setAdjust(true)} /> : (<>
      <div className="head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className="avatar" style={{ width: 56, height: 56, fontSize: 18 }}>{initials(p.name)}</div>
          <div><Link to={back} className="note">← {driver ? 'Drivers' : 'Customers'}</Link><h1>{p.name}</h1>
            <div className="sub">{p.phone} · joined {dateTime(p.joinedAt)}</div></div>
        </div>
        <div className="grow" />
        {p.status === 'suspended' ? <span className="chip red">Suspended</span> : <span className="chip">Active</span>}
        <button className="btn ghost" onClick={() => setAdjust(true)}>Adjust wallet</button>
        {p.status === 'active'
          ? <button className="btn outline-red" onClick={() => setAsk('suspend')}>Suspend account</button>
          : <button className="btn" onClick={() => setAsk('reinstate')}>Reinstate account</button>}
      </div>

      <div className="stats">
        <Stat icon="check" label="Completed trips" value={p.completedTrips} />
        <Stat icon="x" label="Cancelled" value={p.cancelledTrips} tone={p.cancelledTrips ? 'red' : undefined} />
        <Stat icon="wallet" label={driver ? 'Earned in fares' : 'Spent'} value={naira(p.totalKobo)} />
        {driver ? <Stat icon="activity" label="Rating" value={p.rating ?? '-'} note={`${p.ratings} rating${p.ratings === 1 ? '' : 's'}`} /> : <Stat icon="wallet" label="Wallet balance" value={naira(p.walletKobo)} />}
      </div>

      <div className="grid g2" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {driver && <DriverDetails applicationId={p.application?.id ?? null} name={p.name} />}
          {driver && (
            <div className="card"><div className="cardhead"><div><h3>Vehicles</h3></div><button className="btn ghost" style={{ height: 30 }} onClick={() => setAddingVehicle(true)}>Add vehicle</button></div>
              {p.vehicles.length === 0 ? <div className="note" style={{ marginTop: 8 }}>No vehicle on file{p.application ? <>. Application: <Link to={`/onboarding/${p.application.id}`} style={{ color: 'var(--accent)' }}>{title(p.application.status)}</Link></> : ''}.</div> :
                p.vehicles.map((v) => <div className="line" key={v.id}><span><Link to={`/vehicles/${v.id}`} style={{ color: 'var(--accent)' }}>{formatPlate(v.plate)}</Link> <span className="note">{v.colour} {v.make} · {title(v.category)} · {arrangementLabel(v.arrangement)}{v.owner_name ? ` (${v.owner_name}, ${v.owner_phone})` : ''}</span></span>{v.active ? <span className="chip">In use</span> : <span className="chip grey">Retired</span>}</div>)}
              {p.application && p.vehicles.length > 0 && <div className="note" style={{ marginTop: 8 }}>Onboarding: <Link to={`/onboarding/${p.application.id}`} style={{ color: 'var(--accent)' }}>{title(p.application.status)}</Link></div>}
            </div>
          )}
          {driver && p.vehiclePlan && (
            <div className="card"><div className="cardhead"><div><h3>Vehicle payment plan</h3></div>{statusPill(p.vehiclePlan.status)}</div>
              <div className="line"><span className="note">Paid so far</span><span>{naira(p.vehiclePlan.paidKobo)} of {naira(p.vehiclePlan.terms.totalKobo)}</span></div>
              <div className="line"><span className="note">Still owed</span><span>{naira(p.vehiclePlan.outstandingKobo)}</span></div>
              {p.vehiclePlan.overdueKobo > 0 && ['active', 'defaulted'].includes(p.vehiclePlan.status) && <div className="line"><span className="note">Behind by</span><span>{naira(p.vehiclePlan.overdueKobo)}</span></div>}
              <div className="note" style={{ marginTop: 8 }}><Link to={`/finances/vehicle-plans/${p.vehiclePlan.id}`} style={{ color: 'var(--accent)' }}>Open the plan and payments</Link></div></div>
          )}
          <div className="card" style={{ padding: 0 }}>
            <div style={{ padding: '16px 18px 4px' }}><h3>Recent trips</h3></div>
            {p.recentTrips.length === 0 ? <div className="empty">No trips yet.</div> : (
              <table><thead><tr><th>Trip</th><th>When</th><th>Status</th><th className="num">Fare</th></tr></thead><tbody>
                {p.recentTrips.map((t) => <tr key={t.id} className="link" onClick={() => nav(`/trips/${t.id}`)}><td>{t.code}</td><td>{dateTime(t.at)}</td><td>{statusChip(t.status)}</td><td className="num">{t.totalKobo == null ? '-' : naira(t.totalKobo)}</td></tr>)}
              </tbody></table>
            )}
          </div>
        </div>
        <div className="card" style={{ alignSelf: 'start' }}>
          <h3>Account history</h3>
          {p.statusHistory.length === 0 ? <div className="note" style={{ marginTop: 8 }}>No suspensions or reinstatements.</div> : (
            <div className="timeline" style={{ marginTop: 8 }}>{p.statusHistory.map((h, i) => (
              <div className="tl" key={i} style={{ gridTemplateColumns: '90px 1fr auto' }}><span className="note">{dateTime(h.at)}</span><span><b>{h.status === 'suspended' ? 'Suspended' : 'Reinstated'}</b> · {h.reason}</span><span className="note">{h.by ?? 'System'}</span></div>
            ))}</div>
          )}
        </div>
      </div>
      </>)}

      {ask === 'suspend' && <ReasonModal title={`Suspend ${p.name}?`} text={driver ? 'They are signed out and cannot go online or take trips.' : 'They are signed out and cannot book rides.'} confirm="Suspend" danger onClose={() => setAsk(null)}
        onSubmit={async (reason) => { await post(`/admin/users/${p.id}/suspend`, { reason }); setToast('Account suspended'); reload(); }} />}
      {ask === 'reinstate' && <ReasonModal title={`Reinstate ${p.name}?`} confirm="Reinstate" onClose={() => setAsk(null)}
        onSubmit={async (reason) => { await post(`/admin/users/${p.id}/reinstate`, { reason }); setToast('Account reinstated'); reload(); }} />}
      {adjust && <AdjustModal userId={p.id} who={p.name} onClose={() => setAdjust(false)} onDone={() => setToast('Sent for approval')} />}
      {addingVehicle && <AddVehicleModal driverId={p.id} driverName={p.name} onClose={() => setAddingVehicle(false)} onDone={() => { setToast('Vehicle added'); reload(); }} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

interface Application {
  id: string; status: string; arrangement: string; submittedAt: string; reviewedAt: string | null; reviewNote: string | null; emailVerifiedAt: string | null;
  ninCheck: { status: string; reason: string | null };
  personal: { email: string | null; dateOfBirth: string | null; nin: string | null; lassdri: string | null; address: string | null; nextOfKin: { name: string | null; phone: string | null; relationship: string | null; address: string | null } };
  agreement: { arrangement: string; text: string; acceptedAt: string | null; confirmedAt: string | null } | null;
  documents: { kind: string; number: string | null; fileId: string | null; expiresOn: string | null; expired: boolean }[];
}

/**
 * Everything the driver gave when they applied, on the driver's own page, so it can be read at any time and not only while the application is waiting
 * for review: contact and identity details, next of kin, how they drive, what they accepted, and their documents (each can be opened).
 */
function DriverDetails({ applicationId, name }: { applicationId: string | null; name: string }) {
  if (!applicationId) return <div className="card"><h3>Driver details</h3><div className="note" style={{ marginTop: 8 }}>No application on file for this driver.</div></div>;
  return <DriverDetailsFor applicationId={applicationId} name={name} />;
}

function DriverDetailsFor({ applicationId, name }: { applicationId: string; name: string }) {
  const { data: a, error } = useLoad<Application>(`/admin/driver-applications/${applicationId}`);
  const [viewing, setViewing] = useState<{ path: string; title: string } | null>(null);
  if (!a) return <div className="card"><h3>Driver details</h3><div className="note" style={{ marginTop: 8 }}>{error ? 'The application could not be loaded.' : 'Loading...'}</div></div>;
  const p = a.personal;
  const selfie = a.documents.find((d) => d.kind === 'selfie');
  return (
    <div className="card">
      <div className="cardhead"><div><h3>Driver details</h3><div className="note">As given when {name} applied</div></div>
        <Link to={`/onboarding/${a.id}`} className="btn ghost" style={{ height: 30 }}>Full application</Link></div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, margin: '8px 0 10px' }}>
        {selfie?.fileId ? <AuthImage fileId={selfie.fileId} alt={`${name} photo`} size={72} /> : <span className="chip red">Driver photo missing</span>}
        <div><span className={'chip' + (a.status === 'APPROVED' ? '' : a.status === 'REJECTED' ? ' red' : '')}>{title(a.status)}</span>
          <div className="note" style={{ marginTop: 4 }}>Applied {dateTime(a.submittedAt)}{a.reviewedAt ? ` · reviewed ${dateTime(a.reviewedAt)}` : ''}</div></div>
      </div>
      {kv('Email', <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{p.email ?? '-'}{a.emailVerifiedAt ? <span className="chip" title={dateTime(a.emailVerifiedAt)}>Verified by code</span> : <span className="chip red">Not verified</span>}</span>)}
      {kv('Date of birth', p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : '-')}
      {kv('NIN', <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>{p.nin ?? '-'}<NinChip c={a.ninCheck} /></span>)}
      {kv('LASDRI number', p.lassdri ?? '-')}
      {kv('Home address', p.address ?? '-')}
      {kv('How they drive', arrangementLabel(a.arrangement))}
      {kv('Next of kin', [p.nextOfKin.name, p.nextOfKin.relationship, p.nextOfKin.phone].filter(Boolean).join(' · ') || '-')}
      {p.nextOfKin.address && kv('Next of kin address', p.nextOfKin.address)}
      {a.agreement && kv('Accepted', <span title={a.agreement.text}>{a.agreement.arrangement === 'own' ? 'Car fully paid' : 'Repayment terms'} · {dateTime(a.agreement.acceptedAt)}{a.agreement.confirmedAt ? ' · confirmed by us' : ''}</span>)}
      {a.reviewNote && kv('Review note', a.reviewNote)}
      <div style={{ marginTop: 8 }}>
        {a.documents.map((d) => kv(documentLabel(d.kind), <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {d.number ?? ''}{d.expiresOn ? <span className="note">expires {d.expiresOn.slice(0, 10)}</span> : null}{d.expired && <span className="chip red">Expired</span>}
          {d.fileId && <button className="btn ghost" style={{ minHeight: 26, padding: '2px 10px' }} onClick={() => setViewing({ path: `/files/${d.fileId}`, title: documentLabel(d.kind) })}>View</button>}</span>))}
      </div>
      {viewing && <DocumentViewer path={viewing.path} title={viewing.title} onClose={() => setViewing(null)} />}
    </div>
  );
}
