import { useState } from 'react';
import { ApiError, post } from '../api';
import { kv } from '../bits';
import { dateTime, Modal, Pill } from '../ui';

// Manual NIN and driver's licence verification, for administrators. Each document has its own button, state and result. Pressing it opens a window and asks
// the provider once (billed); a document already verified for the same details is never asked again. Nothing here approves or rejects the driver.

export type Doc = 'nin' | 'licence';
export interface VerificationState { status: 'not_verified' | 'found' | 'verified' | 'failed'; reason: string | null; checkedAt: string | null; reference: string | null }

type Result = 'match' | 'partial' | 'mismatch' | 'not_available' | 'not_compared';
const RESULT: Record<Result, { label: string; tone: 'green' | 'red' | 'amber' | 'grey' }> = {
  match: { label: 'Match', tone: 'green' },
  partial: { label: 'Partial match', tone: 'amber' },
  mismatch: { label: 'Mismatch', tone: 'red' },
  not_available: { label: 'Not available', tone: 'grey' },
  not_compared: { label: 'Not compared', tone: 'grey' },
};

interface CompareRow { field: string; driver: string | null; record: string | null; result: Result; note: string | null }
interface Run {
  alreadyVerified?: boolean; awaitingConfirmation?: boolean; technical?: boolean;
  checkedAt: string | null; provider: string | null; outcome: string; statusLabel: string; httpStatus: number | null; rawAnswer?: string | null;
  reference: string | null; note: string | null; comparison: CompareRow[]; verification: VerificationState;
  photo?: string | null;
  record?: { firstName: string; lastName: string; birthdate: string | null; expiryDate: string | null } | null;
  returned?: Record<string, string> | null;
}

const TITLE: Record<Doc, string> = { nin: 'NIN verification', licence: "Driver's licence verification" };
const PATH: Record<Doc, string> = { nin: 'qoreid/run-nin', licence: 'qoreid/run' };
const shown = (v: string | null | undefined) => (v ? v : '-');

/** Field by field, one small block each (no table, so nothing scrolls sideways): what the driver submitted, what came back, and whether they agree. */
function Comparison({ rows }: { rows: CompareRow[] }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.field} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '8px 12px', overflowWrap: 'anywhere' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <b>{r.field}</b><Pill tone={RESULT[r.result].tone}>{RESULT[r.result].label}</Pill>
          </div>
          <div className="note" style={{ marginTop: 4 }}>Submitted: {shown(r.driver)}</div>
          <div className="note">Returned: {shown(r.record)}</div>
          {r.note && <div className="note">{r.note}</div>}
        </div>
      ))}
    </div>
  );
}

/** The Verify button beside a document's number. Its words follow the state: Verify, Verifying..., ✓ Verified, or Retry Verification. */
export function VerifyButton({ appId, doc, state, details, disabled, onDone }: { appId: string; doc: Doc; state: VerificationState | undefined; details: [string, string | null][]; disabled?: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const current = run?.verification ?? state;
  const verified = current?.status === 'verified';
  const found = current?.status === 'found'; // the record was found: it waits for an administrator to look at it and confirm
  const label = running ? 'Verifying...' : found ? 'Review' : 'Verify';

  // Once verified there is nothing left to press: a plain green word takes the button's place.
  if (verified && !open) return <span style={{ color: 'var(--accent)', fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}>✓ Verified</span>;

  async function start() {
    if (running || verified) return;
    setRunning(true); setError(null); setRun(null);
    try {
      const answer = await Promise.race([
        post<Run>(`/admin/driver-applications/${appId}/${PATH[doc]}`, {}),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('The check is taking too long. Close this window and try again in a minute.')), 45_000)),
      ]);
      // an older server answers without the new fields: read what it did say
      setRun({ ...answer, comparison: answer.comparison ?? [], verification: answer.verification ?? { status: 'not_verified', reason: null, checkedAt: null, reference: null } });
    } catch (e) {
      setError((e as ApiError).message ?? 'The check could not be completed. Try again.');
    } finally {
      setRunning(false);
    }
  }
  async function confirm() {
    if (confirming) return;
    setConfirming(true); setError(null);
    try {
      const done = await post<VerificationState>(`/admin/driver-applications/${appId}/verification/${doc}/confirm`, {});
      setRun((r) => (r ? { ...r, verification: done, awaitingConfirmation: false } : r));
      onDone();
    } catch (e) {
      setError((e as ApiError).message ?? 'Could not confirm. Try again.');
    } finally {
      setConfirming(false);
    }
  }
  const close = () => { if (running || confirming) return; setOpen(false); onDone(); };
  // a found record kept from an earlier check is shown again as soon as the window opens (it asks nobody and costs nothing)
  const openWindow = () => { setOpen(true); if (current?.status === 'found' && !run) void start(); };

  return (
    <>
      <button type="button" className="btn" style={{ height: 26, padding: '0 10px', flexShrink: 0, whiteSpace: 'nowrap' }}
        disabled={disabled || running} aria-label={`${label} ${TITLE[doc]}`} onClick={openWindow}>{label}</button>
      {open && (
        <Modal onClose={close}>
          <h3 style={{ fontSize: 16, fontWeight: 700 }}>{TITLE[doc]}</h3>
          {!run && !running && <div style={{ margin: '8px 0' }}>{details.map(([k, v]) => kv(k, v ?? '-'))}<div className="note" style={{ marginTop: 8 }}>Verify looks this number up in the official records (each lookup is billed) and shows what comes back next to these details.</div></div>}
          {running && <div className="note" role="status" aria-busy="true">Verifying. This can take a few seconds…</div>}
          {error && <div className="banner error" role="alert">{error}</div>}
          {run && !running && <Outcome doc={doc} run={run} />}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="btn ghost" onClick={close} disabled={running || confirming}>Close</button>
            {!running && !verified && !found && <button className="btn" onClick={start}>Verify</button>}
            {!running && found && <button className="btn" onClick={confirm} disabled={confirming}>{confirming ? 'Confirming…' : 'Confirm verified'}</button>}
          </div>
        </Modal>
      )}
    </>
  );
}

function Outcome({ doc, run }: { doc: Doc; run: Run }) {
  const v = run.verification;
  const technical = run.technical || (v.status === 'not_verified');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {v.status === 'found' && <div className="banner">{`Record found. Look at it next to what the driver submitted, then confirm. ${v.reason ?? ''}`}</div>}
      {v.status === 'verified' && <div className="banner">{run.alreadyVerified ? 'Already verified. It was not looked up again.' : 'Confirmed. This is now shown as Verified.'}</div>}
      {v.status === 'failed' && <div className="banner error">Not verified. {v.reason}</div>}
      {technical && v.status !== 'failed' && <div className="banner error">The check could not be completed{run.note ? `: ${run.note}` : ` (${run.statusLabel})`}. Nothing was recorded. Try again.</div>}
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {run.photo && <img src={run.photo} alt="Photograph on the official record" style={{ width: 96, height: 120, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />}
        <div style={{ flex: 1, minWidth: 220 }}>
          {kv('Result', <Pill tone={v.status === 'verified' ? 'green' : v.status === 'failed' ? 'red' : 'amber'}>{run.statusLabel}</Pill>)}
          {run.checkedAt && kv('Checked at', dateTime(run.checkedAt))}
          {run.httpStatus != null && kv('HTTP status', String(run.httpStatus))}
          {kv('Request reference', shown(run.reference))}
          {run.record && (<>{kv('Name returned', `${run.record.firstName} ${run.record.lastName}`)}{kv('Date of birth returned', shown(run.record.birthdate))}{doc === 'licence' && kv('Expiry returned', shown(run.record.expiryDate))}</>)}
          {run.returned && Object.entries(run.returned).filter(([k]) => !/^(nin|firstname|lastname|birthdate)$/i.test(k)).map(([k, val]) => kv(k, val))}
        </div>
      </div>
      {run.comparison.some((r) => r.result !== 'not_compared') && <Comparison rows={run.comparison} />}
      {run.rawAnswer && (
        <details>
          <summary className="note" style={{ cursor: 'pointer' }}>Answer as received</summary>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 12, margin: '6px 0 0' }}>{run.rawAnswer}</pre>
        </details>
      )}
      <div className="note">The result is information for the reviewer. It does not approve or reject the driver.</div>
    </div>
  );
}
