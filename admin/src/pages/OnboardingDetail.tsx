import { useState } from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Link } from '../links';
import { post } from '../api';
import { DocumentViewer, ReasonModal, Toast, go, kv, useAction, useConfirm } from '../bits';
import type { LicenceCheck } from '../bits';
import { VerifyButton } from './Verification';
import type { VerificationState } from './Verification';
import { arrangementLabel, AuthImage, dateTime, documentLabel, formatPlate, Loading, Modal, moneyInput, moneyChange, naira, Pill, title, toKobo, useLoad } from '../ui';
import { AssignModal } from './AssignVehicle';
import { usable, useRideTypes } from '../rideTypes';

interface App {
  id: string; driverId: string; driverName: string; phone: string; status: string; accountStatus: string;
  arrangement: string; owner: { name: string; phone: string } | null; deductionBps: number | null;
  payment: { outstandingKobo: number; requestedBps: number } | null;
  emailVerifiedAt: string | null;
  /** What the driver accepted about the vehicle while applying, as shown to them, with when and who confirmed it. */
  agreement: { arrangement: string; accepted: boolean; text: string; terms: Record<string, any>; acceptedAt: string | null; confirmedAt: string | null; confirmedBy: string | null } | null;
  vehicle: { category: string; make: string | null; colour: string | null; plate: string | null };
  approvedCategory: string | null;
  ninCheck: { status: 'not_checked' | 'pending' | 'verified' | 'failed'; reason: string | null };
  /** Null when the licence check is switched off. */
  licenceCheck: LicenceCheck | null;
  /** The administrator's check of each document, kept apart. A result counts only for the details it was made for. */
  verification?: { nin: VerificationState; licence: VerificationState };
  personal: {
    email: string | null; contactPreference: string | null; dateOfBirth: string | null; nin: string | null; lassdri: string | null; address: string | null;
    nextOfKin: { name: string | null; phone: string | null; relationship: string | null; address: string | null };
  };
  reviewNote: string | null; submittedAt: string; reviewedAt: string | null;
  documents: { kind: string; number: string | null; fileId: string | null; expiresOn: string | null; expired: boolean }[];
  missingDocuments: string[];
}


export default function OnboardingDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data: a, error, reload } = useLoad<App>(`/admin/driver-applications/${id}`);
  const [ask, setAsk] = useState<'changes' | 'reject' | null>(null);
  const confirm = useConfirm();
  const { me } = useOutletContext<{ me: { role: string } | null }>();
  const { label, paused } = useRideTypes();
  const [assigning, setAssigning] = useState(false);
  const [approving, setApproving] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ path: string; title: string } | null>(null);
  const act = useAction();
  if (!a) return <Loading error={error} retry={reload} />;
  const open = a.status === 'SUBMITTED';
  const platform = a.arrangement === 'platform_plan'; // the older fixed-instalment plan: the approver picks the car
  const business = a.arrangement === 'business_vehicle'; // a business gives the vehicle later; only the driver is checked now
  const payingOff = a.arrangement === 'own_payment_plan'; // still paying for their own car: an admin confirms what is owed and the share to set aside
  const blocked = a.missingDocuments.length > 0 || a.documents.some((d) => d.expired);
  const p = a.personal;
  const selfie = a.documents.find((d) => d.kind === 'selfie');

  return (
    <>
      <div className="head">
        <div><Link to="/drivers" className="note">← Drivers</Link><h1>{a.driverName}</h1><div className="sub">Application submitted {dateTime(a.submittedAt)} · {a.phone}</div></div>
        <div className="grow" /><Pill tone={a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'red' : 'amber'}>{title(a.status)}</Pill>
      </div>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <div className="grid g2">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card"><h3>Personal information</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, margin: '8px 0 10px' }}>{selfie?.fileId ? <AuthImage fileId={selfie.fileId} alt={`${a.driverName} photo`} size={84} /> : <span className="chip red">Driver photo missing</span>}<div className="note">Driver photo</div></div>
            {kv('Name', a.driverName)}{kv('Phone number', a.phone)}{kv('Email', <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{p.email ?? '-'}{a.emailVerifiedAt ? <span className="chip" title={dateTime(a.emailVerifiedAt)}>Verified by code</span> : <span className="chip red">Not verified</span>}</span>)}{kv('Contact by', p.contactPreference ? title(p.contactPreference) : '-')}
            {kv('Date of birth', p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : '-')}{kv('NIN', <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>{p.nin ?? '-'}{me?.role === 'admin' && p.nin && <VerifyButton appId={a.id} doc="nin" state={a.verification?.nin} onDone={reload} details={[['Full name', a.driverName], ['Date of birth', p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : null], ['NIN', p.nin]]} />}</span>)}{kv('LASDRI number', p.lassdri ?? '-')}{kv('Address', p.address ?? '-')}</div>
          <div className="card"><h3>Next of kin</h3>
            {kv('Name', p.nextOfKin.name ?? '-')}{kv('Phone number', p.nextOfKin.phone ?? '-')}{kv('Relationship', p.nextOfKin.relationship ?? '-')}{kv('Address', p.nextOfKin.address ?? '-')}</div>
          <div className="card"><h3>Vehicle</h3>
            {kv('Arrangement', arrangementLabel(a.arrangement))}
            {business ? <div className="note" style={{ margin: '6px 0' }}>Business Vehicle: the driver enters no vehicle or repayment details. Only the driver is checked here. Once you approve them, an administrator gives them a vehicle from Fleet, and the business's default repayment plan applies (recorded separately from the service charge). The driver then sees the vehicle and the plan in the app.</div>
              : platform ? <div className="note" style={{ margin: '6px 0' }}>The driver asked for a platform vehicle. Choose the car and set the payment plan when you approve.</div>
              : <>{kv('Plate number', formatPlate(a.vehicle.plate))}{kv('Model', a.vehicle.make)}{kv('Colour', a.vehicle.colour)}{kv('Owner', a.owner ? `${a.owner.name} · ${a.owner.phone}` : `${a.driverName} (the driver)`)}{a.deductionBps ? kv('Share of earnings toward the car', `${a.deductionBps / 100}%`) : null}</>}
            {a.payment && kv('Still owed (driver says)', <b>{naira(a.payment.outstandingKobo)}</b>)}{a.payment && kv('Share the driver asks to set aside', `${a.payment.requestedBps / 100}%`)}
            {!paused && kv('Category asked for', label(a.vehicle.category))}
            {a.agreement && <AgreementCard ag={a.agreement} />}
            {!paused && a.approvedCategory && kv('Category confirmed', <b>{label(a.approvedCategory)}</b>)}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {a.reviewNote && <div className="card"><h3>Reviewer note</h3><p style={{ marginTop: 8 }}>{a.reviewNote}</p>{a.reviewedAt && <div className="note" style={{ marginTop: 6 }}>{dateTime(a.reviewedAt)}</div>}</div>}
          <div className="card"><h3>Documents</h3>
            {a.documents.map((d) => kv(documentLabel(d.kind), <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
              {d.number && <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}><span className="note">{d.number}</span>
                {d.kind === 'drivers_licence' && me?.role === 'admin' && <VerifyButton appId={a.id} doc="licence" state={a.verification?.licence} onDone={reload}
                  details={[['Full name', a.driverName], ['Date of birth', p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : null], ['Licence number', d.number], ['Licence expiry', d.expiresOn ? d.expiresOn.slice(0, 10) : null]]} />}</span>}
              <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
                {d.expiresOn && <span className="note">expires {d.expiresOn.slice(0, 10)}</span>}
                {d.expired ? <span className="chip red" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>Expired</span> : <span className="chip" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>On file</span>}
                {d.fileId && <button className="btn ghost" style={{ height: 26, padding: '0 10px', flexShrink: 0 }} onClick={() => setViewing({ path: `/files/${d.fileId}`, title: documentLabel(d.kind) })}>View</button>}</span></span>))}
            {a.missingDocuments.map((m) => kv(title(m), <span className="chip red">Missing</span>))}</div>
          {open ? (
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3>Decision</h3>
              {blocked && <div className="note">Approval is blocked until every required document is present and in date.</div>}
              {/* DISABLED (21 Oct 2026): approval does not wait for the licence check any more (testing only; see the Verify buttons).
              {a.licenceCheck && a.licenceCheck.status !== 'verified' && <div className="note">Approval needs the driver's licence found in the official record{a.licenceCheck.status === 'pending' ? '. The check is still running; try again in a minute.' : a.licenceCheck.status === 'not_found' ? ', and it was not found. The driver can correct the number and send again.' : '. Use Check now beside the licence.'}</div>} */}
              <button className="btn" disabled={act.busy || blocked} onClick={() => (platform ? setAssigning(true) : payingOff ? setPlanning(true) : setApproving(true))}>{platform ? 'Assign vehicle and approve' : payingOff ? 'Confirm payment plan and approve' : business ? 'Approve driver' : 'Inspect and approve'}</button>
              <button className="btn ghost" onClick={() => setAsk('changes')}>Request changes</button>
              <button className="btn outline-red" onClick={() => setAsk('reject')}>Reject</button>
            </div>
          ) : <div className="card"><h3>Decision</h3><div className="note" style={{ marginTop: 6 }}>This application is closed. {a.status === 'APPROVED' && <Link to={`/people/${a.driverId}`} style={{ color: 'var(--accent)' }}>Open the driver</Link>}</div></div>}
        </div>
      </div>
      {ask === 'changes' && <ChangesModal app={a} onClose={() => setAsk(null)} onDone={() => { setToast('Changes requested'); reload(); }} />}
      {ask === 'reject' && <ReasonModal title="Reject application" confirm="Reject" danger onClose={() => setAsk(null)} onSubmit={async (reason) => { await post(`/admin/driver-applications/${a.id}/reject`, { reason }); nav('/drivers'); }} />}
      {assigning && <AssignModal app={a} onClose={() => setAssigning(false)} onDone={() => { setToast('Driver approved and vehicle assigned'); reload(); }} />}
      {approving && <InspectModal app={a} onClose={() => setApproving(false)} onDone={() => { setToast('Driver approved'); reload(); }} />}
      {planning && <PaymentPlanModal app={a} isAdmin={me?.role === 'admin'} onClose={() => setPlanning(false)} onDone={() => { setToast('Driver approved. The plan starts when the driver accepts it.'); reload(); }} />}
      {confirm.node}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
      {viewing && <DocumentViewer path={viewing.path} title={viewing.title} onClose={() => setViewing(null)} />}
    </>
  );
}

/** The reviewer looks at the vehicle and confirms (or corrects) the category the driver asked for. */
function InspectModal({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: () => void }) {
  const { on, label, paused } = useRideTypes();
  const [picked, setCategory] = useState(app.vehicle.category);
  const category = usable(on, picked);
  const [inspected, setInspected] = useState(false);
  const confirm = useConfirm();
  return (
    <Modal onClose={onClose}>
      <h3 style={{ fontSize: 16, fontWeight: 700 }}>Inspect and approve {app.driverName}</h3>
      <div className="note">{app.vehicle.plate ? <>{app.vehicle.colour} {app.vehicle.make} · {formatPlate(app.vehicle.plate)}. </> : null}{paused ? null : <>The driver asked for <b>{label(app.vehicle.category)}</b>. </>}{app.vehicle.plate ? (paused ? 'Look at the vehicle, its photo and its inspection certificate before you approve.' : 'Confirm the category after you have looked at the vehicle, its photo and its inspection certificate.') : 'The business will give them a vehicle; this is the kind of trips they will be sent on.'}</div>
      {!paused && <div className="field"><label htmlFor="ic">Confirmed category</label>
        <select id="ic" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>{on.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></div>}
      {!paused && category !== app.vehicle.category && <div className="banner" role="status">This is different from what the driver asked for. Trips and fares for this driver will follow {label(category)}.</div>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={inspected} onChange={(e) => setInspected(e.target.checked)} /> {app.vehicle.plate ? 'I have inspected this vehicle and its documents.' : 'I have checked this driver and their documents.'}</label>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!inspected} onClick={() => confirm.ask(
          { title: `Approve ${app.driverName} as ${label(category)}?`, text: 'They can go online and take trips as soon as you confirm. This creates their vehicle record.', confirm: 'Yes, approve' },
          () => go(() => post(`/admin/driver-applications/${app.id}/approve`, { category }), () => { onDone(); onClose(); }),
        )}>Approve driver</button>
      </div>
      {confirm.node}
    </Modal>
  );
}

/**
 * A driver still paying for their own car. An admin checks the vehicle and the documents, and confirms what is still owed and the share of each trip
 * to set aside. The plan is created waiting for the driver to accept it: nothing is taken from any trip before they do.
 */
function PaymentPlanModal({ app, isAdmin, onClose, onDone }: { app: App; isAdmin: boolean; onClose: () => void; onDone: () => void }) {
  const rules = useLoad<{ defaultBps: number; minBps: number; maxBps: number }>('/admin/console/vehicle-savings/rules');
  const { on, paused } = useRideTypes();
  const [picked, setCategory] = useState(app.vehicle.category);
  const category = usable(on, picked);
  const [owed, setOwed] = useState(moneyInput(String((app.payment?.outstandingKobo ?? 0) / 100)));
  const [share, setShare] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const confirm = useConfirm();
  const r = rules.data;
  const shown = share ?? String((app.payment?.requestedBps ?? r?.defaultBps ?? 0) / 100);
  const bps = Math.round(Number(shown) * 100);
  const kobo = toKobo(owed);
  const shareOk = !!r && Number.isFinite(bps) && bps >= r.minBps && bps <= r.maxBps;
  const owedOk = Number.isFinite(kobo) && kobo >= 100;
  if (!isAdmin) return (<Modal onClose={onClose}><h3 style={{ fontSize: 16, fontWeight: 700 }}>An admin must approve this</h3><div className="note">A payment plan sets money aside from the driver's earnings, so only an admin can confirm it.</div><div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn ghost" onClick={onClose}>Close</button></div></Modal>);
  return (
    <Modal onClose={onClose}>
      <h3 style={{ fontSize: 16, fontWeight: 700 }}>Confirm the payment plan and approve {app.driverName}</h3>
      <div className="note">The driver says they still owe <b>{naira(app.payment?.outstandingKobo)}</b> and asked to set aside <b>{(app.payment?.requestedBps ?? 0) / 100}%</b>. Check the vehicle documents, then confirm the figures that will apply.</div>
      <div className="grid g2">
        <div className="field"><label htmlFor="pp-owed">Amount still owed (₦)</label><input id="pp-owed" className="input" inputMode="decimal" value={owed} onChange={moneyChange(setOwed)} /></div>
        <div className="field"><label htmlFor="pp-share">Share of each trip (%)</label><input id="pp-share" className="input" inputMode="decimal" value={shown} onChange={(e) => setShare(e.target.value.replace(/[^0-9.]/g, ''))} aria-describedby="pp-help" />
          <div id="pp-help" className={shareOk || !r ? 'note' : 'error'}>{r ? `From ${r.minBps / 100}% to ${r.maxBps / 100}% (the approved limit; usual ${r.defaultBps / 100}%)` : 'Loading the limits…'}</div></div>
      </div>
      {!paused && <div className="field"><label htmlFor="pp-cat">Confirmed category</label>
        <select id="pp-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>{on.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></div>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I have inspected the vehicle and its documents, and checked what is still owed.</label>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!checked || !shareOk || !owedOk} onClick={() => confirm.ask(
          { title: `Approve ${app.driverName}?`, text: `${(bps / 100)}% of each trip's earnings will be set aside toward ${naira(kobo)}, once the driver accepts the plan. Nothing is taken before they accept.`, confirm: 'Yes, approve' },
          () => go(() => post(`/admin/driver-applications/${app.id}/approve`, { category, savings: { outstandingKobo: kobo, bps } }), () => { onDone(); onClose(); }),
        )}>Approve driver</button>
      </div>
      {confirm.node}
    </Modal>
  );
}

/** Staff pick the parts that need fixing; the driver updates only those and the rest of the application stays as entered. */
function ChangesModal({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<string[]>([]);
  const options: [string, string][] = [
    ['about_you', 'About you (personal information)'], ['next_of_kin', 'Next of kin'], ['vehicle', 'Vehicle details'],
    ...app.documents.map((d) => [d.kind, documentLabel(d.kind)] as [string, string]),
  ];
  const toggle = (k: string) => setItems((x) => (x.includes(k) ? x.filter((i) => i !== k) : [...x, k]));
  return (
    <ReasonModal title="Request changes" text="Tick what needs fixing. The driver is taken straight to those parts and everything else stays saved." confirm="Send request" onClose={onClose}
      onSubmit={async (note) => { await post(`/admin/driver-applications/${app.id}/request-changes`, { note, items }); onDone(); }}>
      <div style={{ display: 'grid', gap: 6, margin: '10px 0' }}>
        {options.map(([k, label]) => (
          <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}><input type="checkbox" checked={items.includes(k)} onChange={() => toggle(k)} />{label}</label>
        ))}
      </div>
    </ReasonModal>
  );
}

/** The terms the driver accepted while applying, exactly as they were shown, and who confirmed them. Recorded only: nothing is deducted because of this card. */
function AgreementCard({ ag }: { ag: NonNullable<App['agreement']> }) {
  const t = ag.terms;
  const biz = ag.arrangement === 'business_vehicle';
  return (
    <div className="note" style={{ margin: '8px 0' }}>
      <b>{ag.arrangement === 'own' ? 'Confirmed: car fully paid' : ag.arrangement === 'own_payment_plan' ? 'Repayment agreement accepted' : 'Business vehicle terms acknowledged'}</b>
      <div style={{ margin: '6px 0' }}>{ag.text}</div>
      {biz && <>
        {kv('Business', t.businessName)}{kv('Vehicle', [t.vehicle?.plate && formatPlate(t.vehicle.plate), t.vehicle?.model].filter(Boolean).join(' · ') || 'not given')}
        {kv('Daily payment', <b>{naira(t.dailyAmountKobo)} every day by {t.deadline}</b>)}
        {kv('Revenue share (separate)', t.revenueShare?.applies ? [t.revenueShare.percent && `${t.revenueShare.percent}%`, t.revenueShare.terms].filter(Boolean).join(' · ') : 'None')}
        {t.otherObligations && kv('Other obligations', t.otherObligations)}
      </>}
      {kv('Accepted by the driver', dateTime(ag.acceptedAt))}
      {kv('Confirmed by us', ag.confirmedAt ? dateTime(ag.confirmedAt) : 'Not yet: approving the application confirms it')}
    </div>
  );
}
