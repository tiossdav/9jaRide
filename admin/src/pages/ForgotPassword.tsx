import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { forgotPassword, resetPassword } from '../api';
import { passwordChecks } from '../ChangePassword';
import { PasswordInput } from '../ui';

function Shell({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="login">
      <div className="left">
        <div className="logo">9ja<b>Ride</b></div>
        <div style={{ color: '#bfe3c6', fontSize: 16, fontWeight: 600, marginTop: 6 }}>Admin portal</div>
      </div>
      <div className="right">
        <div>
          <h1>{title}</h1>
          <div className="sub">{sub}</div>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Asks for a reset link by email. The answer is the same whether or not the address belongs to someone, so it cannot be used to find out who is on the team. */
export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await forgotPassword(email); setSent(true); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (sent) {
    return (
      <Shell title="Check your email" sub="If that address belongs to someone on the team, we have sent a link to choose a new password. It works once and expires in 30 minutes.">
        <div className="note">Nothing arrived? Look in spam, wait a minute and ask again, or ask an administrator to reset your password for you.</div>
        <p style={{ marginTop: 16 }}><Link to="/login" style={{ color: 'var(--accent)' }}>Back to sign in</Link></p>
      </Shell>
    );
  }
  return (
    <Shell title="Forgot your password?" sub="Enter your work email and we will send you a link to choose a new one.">
      <form onSubmit={submit}>
        <div className="field"><label htmlFor="fp-email">Email address</label>
          <input id="fp-email" className="input" type="email" autoComplete="username" placeholder="you@9jaridepro.com" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></div>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn lg" disabled={busy || !email}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <p style={{ marginTop: 16 }}><Link to="/login" style={{ color: 'var(--accent)' }}>Back to sign in</Link></p>
      </form>
    </Shell>
  );
}

/** Where the emailed link lands: choose the new password. Afterwards every old session is over, so the person signs in again. */
export function ResetPassword() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const checks = passwordChecks(next, '');
  const ok = checks.every((c) => c.ok) && again === next;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await resetPassword(token, next); setDone(true); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (!token) {
    return <Shell title="This link is not complete" sub="Open the link from your email again, or ask for a new one."><Link to="/forgot-password" style={{ color: 'var(--accent)' }}>Ask for a new link</Link></Shell>;
  }
  if (done) {
    return (
      <Shell title="Password changed" sub="You can now sign in with your new password. Any other place you were signed in has been signed out.">
        <button className="btn lg" onClick={() => nav('/login', { replace: true })}>Go to sign in</button>
      </Shell>
    );
  }
  return (
    <Shell title="Choose a new password" sub="Pick one only you know.">
      <form onSubmit={submit}>
        <div className="field"><label htmlFor="rp1">New password</label><PasswordInput id="rp1" autoComplete="new-password" placeholder="At least 8 characters" value={next} onChange={setNext} autoFocus /></div>
        <ul aria-label="Password rules" style={{ listStyle: 'none', margin: '0 0 10px', padding: 0, display: 'grid', gap: 4, fontSize: 13 }}>
          {checks.filter((c) => !c.label.startsWith('Different')).map((c) => <li key={c.label} style={{ color: c.ok ? 'var(--green, #15803d)' : 'inherit', fontWeight: c.ok ? 600 : 500 }}><span aria-hidden="true">{c.ok ? '✓' : '○'}</span> {c.label}</li>)}
        </ul>
        <div className="field"><label htmlFor="rp2">Confirm new password</label><PasswordInput id="rp2" autoComplete="new-password" placeholder="Re-enter your new password" value={again} onChange={setAgain} /></div>
        {again && again !== next && <div className="error" role="alert">The two passwords do not match.</div>}
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn lg" disabled={busy || !ok}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </Shell>
  );
}
