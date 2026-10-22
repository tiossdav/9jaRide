import { useEffect, useState } from 'react';
import { ApiError, call } from '../api';
import { Toast } from '../bits';
import { Loading, useLoad } from '../ui';

interface Settings { enabled: boolean; afterDays: number[] }

/**
 * When the reminders go to drivers who signed up but have not sent their application. Up to three, each on a day after sign-up that staff choose; they go out
 * at 10:00 Lagos time by text, email and in the app, once each, and stop the moment the driver sends the application.
 */
export default function DriverReminders() {
  const { data, error, reload } = useLoad<Settings>('/admin/reminders');
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<string[]>(['', '', '']);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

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

  return (
    <>
      <div className="head"><div><h1>Driver reminders</h1><div className="sub">Reminders to drivers who signed up but have not sent their application, by text, email and in the app.</div></div></div>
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
        <div className="note">They go out at 10:00 Lagos time, once each. A driver who has sent an application is never reminded. Leave the second and third empty to send fewer.</div>
        {problem && <div className="error" role="alert">{problem}</div>}
        <div><button className="btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>
      </div>
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}
