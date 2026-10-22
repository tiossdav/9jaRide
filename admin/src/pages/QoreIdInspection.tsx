import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { post } from '../api';
import { kv, useAction, useConfirm } from '../bits';
import { dateTime, Loading, Pill, useLoad } from '../ui';

// Testing only: the driver's submitted details next to what QoreID returns, for the NIN and for the driver's licence. Nothing on this page changes a
// driver's application. Opening it asks nobody; only a "Run" button asks QoreID, after a confirmation, and each lookup is billed.

type Result = 'match' | 'partial' | 'mismatch' | 'not_available' | 'not_compared';
const RESULT: Record<Result, { label: string; tone: 'green' | 'red' | 'amber' | 'grey' }> = {
  match: { label: 'Match', tone: 'green' },
  partial: { label: 'Partial match', tone: 'amber' },
  mismatch: { label: 'Mismatch', tone: 'red' },
  not_available: { label: 'Not available', tone: 'grey' },
  not_compared: { label: 'Not compared', tone: 'grey' },
};

interface CompareRow { field: string; driver: string | null; record: string | null; result: Result; note: string | null }
interface Inspection {
  mode: 'testing'; checksOn: boolean; applicationStatus: string;
  driver: { name: string; dateOfBirth: string | null; licenceNumber: string | null; licenceExpiry: string | null };
  nin: { number: string | null; comparison: CompareRow[] };
  stored: { status: string; statusLabel: string; last4: string | null; checkedAt: string | null; attempts: number; provider: string; providerReference: string | null; lastNote: string | null } | null;
  comparison: CompareRow[];
}
interface Run {
  checkedAt: string; provider: string | null; endpoint: string | null; outcome: string; statusLabel: string; httpStatus: number | null; rawAnswer: string | null;
  reference: string | null; note: string | null; comparison: CompareRow[];
  record?: { firstName: string; lastName: string; birthdate: string | null; expiryDate: string | null } | null;
  returned?: Record<string, string> | null;
}

const shown = (v: string | null | undefined) => (v ? v : '-');
const tone = (o: string) => (o === 'found' ? 'green' : o === 'not_found' ? 'red' : 'amber') as 'green' | 'red' | 'amber';

function ComparisonTable({ rows }: { rows: CompareRow[] }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table>
        <thead><tr><th>Field</th><th>Driver's details</th><th>QoreID response</th><th>Comparison</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.field}>
              <td>{r.field}</td>
              <td>{shown(r.driver)}</td>
              <td>{shown(r.record)}{r.note && <div className="note">{r.note}</div>}</td>
              <td><Pill tone={RESULT[r.result].tone}>{RESULT[r.result].label}</Pill></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What one run of a check showed: the outcome, the HTTP status, QoreID's reference, anything it returned, and the answer as text. */
function RunDetails({ run }: { run: Run }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
      <h3>Latest run (this page only)</h3>
      {kv('Result', <Pill tone={tone(run.outcome)}>{run.statusLabel}</Pill>)}
      {kv('Checked at', dateTime(run.checkedAt))}
      {kv('Provider', shown(run.provider))}
      {kv('Endpoint', shown(run.endpoint))}
      {kv('HTTP status', run.httpStatus != null ? String(run.httpStatus) : 'no answer')}
      {kv('Request reference', shown(run.reference))}
      {run.note && kv('Failure or note', run.note)}
      {run.record && (
        <>
          {kv('Name returned', `${run.record.firstName} ${run.record.lastName}`)}
          {kv('Date of birth returned', shown(run.record.birthdate))}
          {kv('Expiry returned', shown(run.record.expiryDate))}
        </>
      )}
      {run.returned && Object.entries(run.returned).map(([k, v]) => kv(k, v))}
      {run.rawAnswer && (
        <details>
          <summary className="note" style={{ cursor: 'pointer' }}>QoreID's answer as received</summary>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12, margin: '6px 0 0' }}>{run.rawAnswer}</pre>
        </details>
      )}
    </div>
  );
}

function Inspect({ id }: { id: string }) {
  const { data: d, error, reload } = useLoad<Inspection>(`/admin/driver-applications/${id}/qoreid`);
  const [nin, setNin] = useState<Run | null>(null);
  const [lic, setLic] = useState<Run | null>(null);
  const confirm = useConfirm();
  const act = useAction();
  const nav = useNavigate();
  if (!d) return <Loading error={error} retry={reload} />;

  const runNin = async () => setNin(await post<Run>(`/admin/driver-applications/${id}/qoreid/run-nin`, {}));
  const runLic = async () => setLic(await post<Run>(`/admin/driver-applications/${id}/qoreid/run`, {}));
  const ask = (what: string, run: () => Promise<unknown>) => confirm.ask(
    {
      title: `Run ${what} now?`,
      text: "This asks QoreID. QoreID bills each lookup. The answers show on this page only: the driver's application does not change.",
      confirm: 'Yes, run it',
    },
    () => act.run(async () => { await run(); }),
  );
  const canNin = !!d.nin.number;
  const canLic = !!d.driver.licenceNumber;

  return (
    <>
      <div className="note" style={{ margin: '0 0 14px' }}>Testing only. Nothing here approves, rejects or blocks the driver. Application status: {d.applicationStatus.toLowerCase().replace(/_/g, ' ')}.</div>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      {!d.checksOn && <div className="banner error">The provider is not set up on this server (LICENCE_PROVIDER), so no check can run.</div>}

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Driver's submitted details</h3>
        {kv('Full name', shown(d.driver.name))}
        {kv('Date of birth', shown(d.driver.dateOfBirth))}
        {kv('NIN', shown(d.nin.number))}
        {kv('Licence number', shown(d.driver.licenceNumber))}
        {kv('Licence expiry', shown(d.driver.licenceExpiry))}
        <div className="note" style={{ marginTop: 10 }}>Only the fields QoreID's checks use are shown. LASDRI is not checked by QoreID.</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
          <button className="btn" disabled={act.busy || (!canNin && !canLic)} onClick={() => ask('both QoreID checks', async () => { if (canNin) await runNin(); if (canLic) await runLic(); })}>
            {act.busy ? 'Asking QoreID…' : 'Run both checks'}
          </button>
          <button className="btn ghost" onClick={() => nav(`/onboarding/${id}?approve=1`)}>Continue to approval</button>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h3>NIN check</h3>
          {!canNin && <div className="note">This application has no NIN.</div>}
          {canNin && <div className="note">Compares the NIN, name and date of birth with the NIN record.</div>}
          {nin && <RunDetails run={nin} />}
          {canNin && <button className="btn ghost" style={{ marginTop: 12 }} disabled={act.busy} onClick={() => ask('the NIN check', runNin)}>Run NIN check only</button>}
          <div style={{ marginTop: 14 }}><ComparisonTable rows={nin ? nin.comparison : d.nin.comparison} /></div>
        </div>

        <div className="card">
          <h3>Driver's licence check</h3>
          {d.stored ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {kv('Last stored answer', <Pill tone={d.stored.status === 'verified' ? 'green' : d.stored.status === 'not_found' ? 'red' : 'amber'}>{d.stored.statusLabel}</Pill>)}
              {kv('Checked at', d.stored.checkedAt ? dateTime(d.stored.checkedAt) : '-')}
              {kv('Reference', shown(d.stored.providerReference))}
              {d.stored.lastNote && kv('Provider note', d.stored.lastNote)}
            </div>
          ) : <div className="note">No check has been stored for this licence number yet.</div>}
          {lic && <RunDetails run={lic} />}
          {canLic && <button className="btn ghost" style={{ marginTop: 12 }} disabled={act.busy} onClick={() => ask('the licence check', runLic)}>Run licence check only</button>}
          <div style={{ marginTop: 14 }}><ComparisonTable rows={lic ? lic.comparison : d.comparison} /></div>
        </div>
      </div>

      <div className="note" style={{ margin: '12px 0 0' }}>A successful answer from QoreID is not the same as a verified identity: the comparison decides.</div>
      {confirm.node}
    </>
  );
}

export default function QoreIdInspection() {
  const { id } = useParams();
  const { me } = useOutletContext<{ me: { role: string } | null }>();
  const isAdmin = me?.role === 'admin';
  return (
    <>
      <div className="head">
        <div>
          <Link to={`/onboarding/${id}`} className="note">← Application</Link>
          <h1>QoreID inspection</h1>
          <div className="sub">Compare what the driver submitted with what QoreID returns, for the NIN and the driver's licence. Testing only.</div>
        </div>
      </div>
      {!isAdmin ? (
        <div className="card"><div className="note">Only administrators can open this page.</div></div>
      ) : (
        <Inspect id={id!} />
      )}
    </>
  );
}
