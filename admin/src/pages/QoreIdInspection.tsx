import { useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { post } from '../api';
import { kv, useAction, useConfirm } from '../bits';
import { dateTime, Loading, Pill, useLoad } from '../ui';

// Testing only (21 Oct 2026): the driver's submitted details next to what QoreID returns. Nothing on this page changes a driver's application.
// Opening the page asks nobody; only the "Run check" button asks QoreID, after a confirmation, and each press is billed.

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
  stored: { status: string; statusLabel: string; last4: string | null; checkedAt: string | null; attempts: number; provider: string; providerReference: string | null; lastNote: string | null; nameMatch: string | null; expiry: string | null; birthdate: string | null } | null;
  comparison: CompareRow[];
}
interface Run {
  checkedAt: string; provider: string | null; endpoint: string | null; outcome: string; statusLabel: string; reference: string | null; note: string | null;
  record: { firstName: string; lastName: string; birthdate: string | null; expiryDate: string | null } | null;
  comparison: CompareRow[];
}

const shown = (v: string | null | undefined) => (v ? v : '-');

function Verdict({ r }: { r: Result }) {
  const x = RESULT[r];
  return <Pill tone={x.tone}>{x.label}</Pill>;
}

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
              <td><Verdict r={r.result} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Inspect({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const { data: d, error, reload } = useLoad<Inspection>(`/admin/driver-applications/${id}/qoreid`);
  const [run, setRun] = useState<Run | null>(null);
  const confirm = useConfirm();
  const act = useAction();
  if (!d) return <Loading error={error} retry={reload} />;

  const askAndRun = () => confirm.ask(
    {
      title: 'Run the QoreID check now?',
      text: "This asks QoreID the same question the onboarding check would. QoreID bills each lookup. The answer shows on this page only: the driver's application does not change.",
      confirm: 'Yes, run the check',
    },
    () => act.run(async () => { setRun(await post<Run>(`/admin/driver-applications/${id}/qoreid/run`, {})); }),
  );

  const shownRows = run ? run.comparison : d.comparison;

  return (
    <>
      <div className="note" style={{ margin: '0 0 14px' }}>Testing only. Nothing here approves, rejects or blocks the driver. Application status: {d.applicationStatus.toLowerCase().replace(/_/g, ' ')}.</div>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <div className="grid g2">
        <div className="card">
          <h3>Driver's submitted details</h3>
          {kv('Full name', shown(d.driver.name))}
          {kv('Date of birth', shown(d.driver.dateOfBirth))}
          {kv('Licence number', shown(d.driver.licenceNumber))}
          {kv('Licence expiry', shown(d.driver.licenceExpiry))}
          <div className="note" style={{ marginTop: 10 }}>Only the fields QoreID's licence check uses are shown. NIN and LASDRI are not sent to QoreID.</div>
        </div>

        <div className="card">
          <h3>QoreID verification</h3>
          {!d.checksOn && <div className="note" style={{ marginBottom: 8 }}>The provider is not set up on this server (LICENCE_PROVIDER), so no check can run.</div>}
          {d.stored ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {kv('Last stored answer', <Pill tone={d.stored.status === 'verified' ? 'green' : d.stored.status === 'not_found' ? 'red' : 'amber'}>{d.stored.statusLabel}</Pill>)}
              {kv('Checked at', d.stored.checkedAt ? dateTime(d.stored.checkedAt) : '-')}
              {kv('Provider', d.stored.provider)}
              {kv('Reference', shown(d.stored.providerReference))}
              {kv('Attempts', String(d.stored.attempts))}
              {d.stored.lastNote && kv('Provider note', d.stored.lastNote)}
            </div>
          ) : <div className="note">No check has been stored for this licence number yet.</div>}

          {run && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
              <h3>Latest run (this page only)</h3>
              {kv('Result', <Pill tone={run.outcome === 'found' ? 'green' : run.outcome === 'not_found' ? 'red' : 'amber'}>{run.statusLabel}</Pill>)}
              {kv('Checked at', dateTime(run.checkedAt))}
              {kv('Provider', shown(run.provider))}
              {kv('Endpoint', shown(run.endpoint))}
              {kv('Request reference', shown(run.reference))}
              {run.note && kv('Failure or note', run.note)}
              {run.record && (
                <>
                  {kv('Name returned', `${run.record.firstName} ${run.record.lastName}`)}
                  {kv('Date of birth returned', shown(run.record.birthdate))}
                  {kv('Expiry returned', shown(run.record.expiryDate))}
                </>
              )}
            </div>
          )}

          {isAdmin && d.driver.licenceNumber && (
            <button className="btn" style={{ marginTop: 14 }} disabled={act.busy} onClick={askAndRun}>
              {act.busy ? 'Asking QoreID…' : 'Run QoreID check now'}
            </button>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>Comparison</h3>
        <div className="note" style={{ margin: '4px 0 10px' }}>
          {run ? 'Comparing the driver\'s details with the latest run.' : 'Comparing the driver\'s details with the last stored answer. Run a check to see the full response.'}
          {' '}A successful answer from QoreID is not the same as a verified identity: the comparison decides.
        </div>
        <ComparisonTable rows={shownRows} />
      </div>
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
          <div className="sub">Compare what the driver submitted with what QoreID returns. Testing only.</div>
        </div>
      </div>
      {!isAdmin ? (
        <div className="card"><div className="note">Only administrators can open this page.</div></div>
      ) : (
        <Inspect id={id!} isAdmin={isAdmin} />
      )}
    </>
  );
}
