import { useEffect, useState } from 'react';
import { ApiError, call } from '../api';
import { Toast } from '../bits';
import { Loading, useLoad } from '../ui';

interface Settings { enabled: boolean; afterDays: number[]; goLiveAt?: string | null }
interface Preview { eligible: number; withEmail: number; withoutEmail: number; alreadyReminded: number; days: number[]; goLiveAt: string | null; stopAfterDays: number }

const STAGES = ['1. Friendly reminder (first)', '2. Encouraging follow-up (second)', '3. Stronger call to action (third)', '4. Weekly check-in (every week after)'];

/**
 * When the reminders go to drivers who signed up but have not sent their application. Up to three, each on a day after sign-up that staff choose, then one every week
 * until eight weeks after sign-up (ten at most). They go out between 9:00 and 18:00 Lagos time, and stop the moment the driver sends the application. Each of the four
 * has its own wording, and an administrator can send any one of them to their own address to see it first.
 */
export default function DriverReminders() {
  const { data, error, reload } = useLoad<Settings>('/admin/reminders');
  const { data: preview } = useLoad<Preview>('/admin/reminders/preview');
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<string[]>(['', '', '']);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [stage, setStage] = useState('1');
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setDays([0, 1, 2].map((i) => (data.afterDays[i] != null ? String(data.afterDays[i]) : '')));
  }, [data]);

  if (!data) return <Loading error={error} retry={reload} />;

  async function save() {
    setProblem(null);
    const filled = days.map((d) => d.trim()).filter((d) => d !== '');
    const numbers = filled.map(Number);
    if (!numbers.length || numbers.some((n) => !Number.isInteger(n) || n < 1 || n > 60)) { setProblem('Give at least one reminder, each a whole number of days from 1 to 60.'); return; }
    if (numbers.some((n, i) => i > 0 && n <= numbers[i - 1])) { setProblem('Each reminder must come on a later day than the one before.'); return; }
    setSaving(true);
    try {
      await call('PUT', '/admin/reminders', { enabled, afterDays: numbers });
      setToast('Saved');
      reload();
    } catch (e) {
      setProblem((e as ApiError).message ?? 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  }

  /** Sends the chosen reminder to this administrator's own sign-in address, to see the wording and that mail works. */
  async function sendTest() {
    setProblem(null); setTesting(true);
    try {
      const r = await call<{ sentTo: string; stage: number }>('POST', '/admin/reminders/test', { stage: Number(stage) });
      setToast(`Reminder ${r.stage} sent to ${r.sentTo}`);
    } catch (e) {
      setProblem((e as ApiError).message ?? 'Could not send the test. Try again.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <div className="head"><div><h1>Driver reminders</h1><div className="sub">Reminders to drivers who signed up but have not sent their application: three on the days you choose, then one every week until eight weeks after sign-up.</div></div></div>
      {preview && (
        <div className="card" style={{ maxWidth: 520, marginBottom: 14 }}>
          <b>{preview.eligible}</b> driver{preview.eligible === 1 ? '' : 's'} {preview.eligible === 1 ? 'has' : 'have'} not sent an application. <b>{preview.withEmail}</b> can be emailed (a verified address); the other <b>{preview.withoutEmail}</b> are reached by text.
          <div className="note">Reminders go out on day {preview.days.join(', ')} after sign-up ({preview.days.length} in all, then no more). {preview.alreadyReminded} {preview.alreadyReminded === 1 ? 'has' : 'have'} had at least one already.</div>
        </div>
      )}
      <div className="card" style={{ maxWidth: 520, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Send reminders
        </label>
        {[0, 1, 2].map((i) => (
          <div className="field" key={i}>
            <label htmlFor={`rd-${i}`}>{['First', 'Second', 'Third'][i]} reminder: days after sign-up{i > 0 ? ' (optional)' : ''}</label>
            <input id={`rd-${i}`} className="input" inputMode="numeric" value={days[i]} disabled={!enabled}
              onChange={(e) => setDays(days.map((d, j) => (j === i ? e.target.value.replace(/\D/g, '').slice(0, 2) : d)))} />
          </div>
        ))}
        <div className="note">
          After these, one more goes out every week until eight weeks after sign-up. They go out between 9:00 and 18:00 Lagos time, once each and never more than one a day.
          A driver who has sent an application is never reminded. The first three go by text, email and in the app; the weekly ones by email (by text when the driver has no
          email address) and in the app. Everyone who signed up before this schedule began starts counting when it began{(preview?.goLiveAt ?? data.goLiveAt) ? ` (${new Date((preview?.goLiveAt ?? data.goLiveAt) as string).toLocaleDateString()})` : ' (the next time the reminders run)'}.
          Leave the second and third empty to send fewer.
        </div>
        {problem && <div className="error" role="alert">{problem}</div>}
        <div><button className="btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>
      </div>
      <div className="card" style={{ maxWidth: 520, marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ margin: 0 }}>See a reminder first</h3>
        <div className="field">
          <label htmlFor="rd-test">Send me a test of</label>
          <select id="rd-test" className="input" value={stage} onChange={(e) => setStage(e.target.value)}>
            {STAGES.map((l, i) => <option key={l} value={String(i + 1)}>{l}</option>)}
          </select>
        </div>
        <div><button className="btn ghost" onClick={sendTest} disabled={testing}>{testing ? 'Sending…' : 'Send me a test email'}</button></div>
        <div className="note">It goes to the email you sign in with, looks as a driver would get it, and nobody else receives it. It is not counted as a reminder.</div>
      </div>
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}
