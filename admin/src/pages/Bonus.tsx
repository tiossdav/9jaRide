import { useEffect, useState } from 'react';
import { sentence } from '../capitalize';
import { Link } from 'react-router-dom';
import { call, get, post } from '../api';
import { Pager, Segmented, Toast, useAction, useConfirm } from '../bits';
import { Loading, Modal, Pill, Stat, dateTime, moneyChange, naira, title, toKobo, useLoad } from '../ui';

interface Rule { kind: 'maintenance' | 'referral'; amountKobo: number; thresholdKm: number | null; active: boolean; updatedAt: string }
interface Summary { pendingCount: number; fundBalanceKobo: number }
interface Source { code: string; name: string; balanceKobo: number; chosen: boolean }
interface Award { id: string; kind: 'maintenance' | 'referral'; milestone: number | null; amountKobo: number; status: 'PENDING' | 'PAID' | 'REJECTED'; note: string | null; createdAt: string; decidedAt: string | null; user: { id: string; name: string; phone: string; role: string } }
interface Referral { id: string; createdAt: string; finishedFirstTripAt: string | null; referrer: { id: string; name: string; role: string }; referred: { id: string; name: string; role: string } }

const kobo = (k: number) => String(k / 100).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Whether the signed-in person is an admin (finance staff can look and approve, but not change the rules or record a top-up). */
function useIsAdmin() {
  const [admin, setAdmin] = useState(false);
  useEffect(() => { get('/me').then((m) => setAdmin(m?.role === 'admin')).catch(() => undefined); }, []);
  return admin;
}

/** The two bonuses and the account they are paid from. */
export function BonusRules() {
  const rules = useLoad<Rule[]>('/admin/bonus/rules');
  const summary = useLoad<Summary>('/admin/bonus/summary');
  const sources = useLoad<Source[]>('/admin/bonus/sources');
  const isAdmin = useIsAdmin();
  const [addingSource, setAddingSource] = useState(false);
  const act = useAction();
  const [editing, setEditing] = useState<Rule | null>(null);
  const [funding, setFunding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  if (!rules.data || !summary.data || !sources.data) return <Loading error={rules.error ?? summary.error ?? sources.error} retry={() => { rules.reload(); summary.reload(); sources.reload(); }} />;
  const done = (text: string) => { setEditing(null); setFunding(false); setAddingSource(false); setToast(text); rules.reload(); summary.reload(); sources.reload(); };
  const chosen = sources.data.find((s) => s.chosen) ?? sources.data[0];
  return (
    <>
      <div className="head"><div><h1>Bonus Rules</h1><div className="sub">What drivers and riders can earn. Every award waits in Bonus Awards for a team member to approve it, and is paid from the bonus account.</div></div></div>
      <div className="stats">
        <Stat icon="wallet" label="Bonus account" value={naira(summary.data.fundBalanceKobo)} note="Top it up outside the app, then record it here" tone={summary.data.fundBalanceKobo > 0 ? 'green' : 'amber'} />
        <Stat icon="award" label="Waiting for approval" value={summary.data.pendingCount} />
      </div>
      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <b>Top-ups are taken from</b>
            <div className="note">The account the bonus money comes from when you record a top-up. Add your own source account, for example the bank account the bonus money is held in.</div>
          </div>
          {isAdmin ? (
            <>
              <select className="select" aria-label="Top-up source account" value={chosen.code} disabled={act.busy} onChange={(e) => act.run(() => call('PUT', '/admin/bonus/source', { code: e.target.value }), () => done('Source saved'))}>
                {sources.data.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
              <button className="btn ghost" onClick={() => setAddingSource(true)}>Add a source account</button>
            </>
          ) : <b>{chosen.name}</b>}
        </div>
        {act.error && <div className="banner error" role="alert" style={{ marginTop: 10 }}>{act.error}</div>}
      </div>
      {isAdmin && <div style={{ margin: '14px 0' }}><button className="btn" onClick={() => setFunding(true)}>Record a top-up</button></div>}
      <div className="card" style={{ padding: 0, marginTop: 14 }}>
        <table><thead><tr><th>Bonus</th><th>Who gets it</th><th>Amount</th><th>Status</th><th /></tr></thead><tbody>
          {rules.data.map((r) => (
            <tr key={r.kind}>
              <td><b>{r.kind === 'maintenance' ? 'Maintenance bonus' : 'Referral bonus'}</b></td>
              <td>{r.kind === 'maintenance'
                ? <>A driver whose qualifying distance reaches {r.thresholdKm?.toLocaleString('en-NG')} km, once<div className="note">Counts the way to each pickup plus the trip itself, once the trip is finished.</div></>
                : <>Both people: the one who brought someone in, and the new rider or driver, after the new person&apos;s first finished trip</>}</td>
              <td>{r.amountKobo > 0 ? naira(r.amountKobo) : <span className="note">Not set: nothing is awarded</span>}</td>
              <td><Pill tone={r.active && r.amountKobo > 0 ? 'green' : 'grey'}>{r.active && r.amountKobo > 0 ? 'On' : 'Off'}</Pill></td>
              <td style={{ textAlign: 'right' }}>{isAdmin && <button className="btn ghost" style={{ height: 30 }} onClick={() => setEditing(r)}>Edit</button>}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
      {editing && <RuleForm rule={editing} onClose={() => setEditing(null)} onDone={() => done('Saved')} />}
      {funding && <FundForm from={chosen.name} onClose={() => setFunding(false)} onDone={() => done('Top-up recorded')} />}
      {addingSource && <SourceForm onClose={() => setAddingSource(false)} onDone={() => done('Source account added')} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

function RuleForm({ rule, onClose, onDone }: { rule: Rule; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(rule.amountKobo ? kobo(rule.amountKobo) : '');
  const [km, setKm] = useState(rule.thresholdKm ? String(rule.thresholdKm) : '');
  const [active, setActive] = useState(rule.active);
  const act = useAction();
  const valid = (amount === '' || toKobo(amount) >= 0) && (rule.kind === 'referral' || Number(km) > 0);
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>{rule.kind === 'maintenance' ? 'Maintenance bonus' : 'Referral bonus'}</h3>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <div className="field"><label htmlFor="ba">{rule.kind === 'referral' ? 'Amount for each of the two people (₦)' : 'Amount (₦)'}</label><input id="ba" className="input" inputMode="decimal" value={amount} onChange={moneyChange(setAmount)} /></div>
      {rule.kind === 'maintenance' && <div className="field"><label htmlFor="bk">Qualifying distance (km)</label><input id="bk" className="input" inputMode="numeric" value={km} onChange={(e) => setKm(e.target.value.replace(/\D/g, '').slice(0, 7))} /></div>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0' }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Switched on</label>
      <div className="note">An amount of 0 awards nothing. Awards already waiting keep the amount they were made with.</div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={!valid || act.busy} onClick={() => act.run(async () => { await call('PUT', `/admin/bonus/rules/${rule.kind}`, { amountKobo: amount ? toKobo(amount) : 0, active, ...(rule.kind === 'maintenance' ? { thresholdKm: Number(km) } : {}) }); onDone(); })}>{act.busy ? 'Saving...' : 'Save'}</button>
      </div>
    </Modal>
  );
}

function SourceForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const act = useAction();
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>Add a source account</h3>
      <p className="note">A name for where the bonus money comes from, for example the bank account it is held in. It is kept outside the app's own books, so it shows as negative as it funds the bonus account. After adding it, choose it above.</p>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <div className="field"><label htmlFor="sn">Account name</label><input id="sn" className="input" value={name} maxLength={60} placeholder="For example Bonus account, GTBank" onChange={(e) => setName(sentence(e.target.value))} autoFocus /></div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={act.busy || name.trim().length < 3} onClick={() => act.run(async () => { await post('/admin/bonus/sources', { name: name.trim() }); onDone(); })}>{act.busy ? 'Saving...' : 'Add account'}</button>
      </div>
    </Modal>
  );
}

function FundForm({ from, onClose, onDone }: { from: string; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const act = useAction();
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>Record a top-up</h3>
      <p className="note">Use this after the money has been put into the bonus account outside the app. It makes the amount available for approving awards, and is taken from <b>{from}</b>.</p>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      <div className="field"><label htmlFor="fa">Amount (₦)</label><input id="fa" className="input" inputMode="decimal" value={amount} onChange={moneyChange(setAmount)} autoFocus /></div>
      <div className="field"><label htmlFor="fr">Reference (transfer or receipt number)</label><input id="fr" className="input" value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} /></div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={act.busy || !amount || toKobo(amount) < 100 || !reference.trim()} onClick={() => act.run(async () => { await post('/admin/bonus/fund', { amountKobo: toKobo(amount), reference: reference.trim() }); onDone(); })}>{act.busy ? 'Saving...' : 'Record top-up'}</button>
      </div>
    </Modal>
  );
}

const STATUS: Record<Award['status'], [Parameters<typeof Pill>[0]['tone'], string]> = { PENDING: ['amber', 'Waiting'], PAID: ['green', 'Paid'], REJECTED: ['grey', 'Rejected'] };
const FILTERS = [['PENDING', 'Waiting'], ['PAID', 'Paid'], ['REJECTED', 'Rejected'], ['', 'All']] as const;

/** Awards waiting for a decision, and the ones already decided. */
export function BonusAwards() {
  const [status, setStatus] = useState<'PENDING' | 'PAID' | 'REJECTED' | ''>('PENDING');
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ total: number; items: Award[] }>(`/admin/bonus/awards?page=${page}${status ? `&status=${status}` : ''}`);
  const [toast, setToast] = useState<string | null>(null);
  const confirm = useConfirm();
  const act = useAction();
  const decide = (a: Award, what: 'approve' | 'reject') => confirm.ask(
    what === 'approve'
      ? { title: `Pay ${naira(a.amountKobo)} to ${a.user.name}?`, text: 'It is paid into their wallet from the bonus account right away.', confirm: 'Yes, approve' }
      : { title: `Reject this award for ${a.user.name}?`, text: 'Nothing is paid and it cannot be undone.', confirm: 'Yes, reject', danger: true },
    async () => { await post(`/admin/bonus/awards/${a.id}/${what}`, {}); setToast(what === 'approve' ? 'Paid' : 'Rejected'); reload(); });
  return (
    <>
      <div className="head"><div><h1>Bonus Awards</h1><div className="sub">Maintenance and referral bonuses. Approving pays the person from the bonus account.</div></div></div>
      <div style={{ marginBottom: 14 }}><Segmented options={FILTERS} value={status} onChange={(s) => { setPage(1); setStatus(s); }} /></div>
      {act.error && <div className="banner error" role="alert">{act.error}</div>}
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {data.items.length === 0 ? <div className="empty">{status === 'PENDING' ? 'Nothing is waiting for approval.' : 'Nothing here yet.'}</div> : (
            <table><thead><tr><th>Person</th><th>Bonus</th><th>Amount</th><th>Made</th><th>Status</th><th /></tr></thead><tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td><Link to={`/people/${a.user.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{a.user.name}</Link><div className="note">{title(a.user.role)} · {a.user.phone}</div></td>
                  <td>{a.kind === 'maintenance' ? 'Maintenance' : 'Referral'}<div className="note">{a.note}</div></td>
                  <td>{naira(a.amountKobo)}</td>
                  <td className="note">{dateTime(a.createdAt)}</td>
                  <td><Pill tone={STATUS[a.status][0]}>{STATUS[a.status][1]}</Pill>{a.decidedAt && <div className="note">{dateTime(a.decidedAt)}</div>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{a.status === 'PENDING' && <>
                    <button className="btn" style={{ height: 30 }} onClick={() => decide(a, 'approve')}>Approve</button>{' '}
                    <button className="btn ghost" style={{ height: 30 }} onClick={() => decide(a, 'reject')}>Reject</button></>}</td>
                </tr>
              ))}
            </tbody></table>
          )}
          {data.total > 25 && <Pager page={page} pageSize={25} total={data.total} onPage={setPage} />}
        </div>
      )}
      {confirm.node}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </>
  );
}

/** Who brought whom, and whether the new person has finished their first trip yet. */
export function Referrals() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad<{ total: number; items: Referral[] }>(`/admin/bonus/referrals?page=${page}`);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="head"><div><h1>Referrals</h1><div className="sub">People who joined with someone&apos;s referral code. Both are rewarded after the new person&apos;s first finished trip.</div></div></div>
      <div className="card" style={{ padding: 0 }}>
        {data.items.length === 0 ? <div className="empty">Nobody has used a referral code yet.</div> : (
          <table><thead><tr><th>Brought in by</th><th>New person</th><th>Joined</th><th>First trip</th></tr></thead><tbody>
            {data.items.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/people/${r.referrer.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.referrer.name}</Link><div className="note">{title(r.referrer.role)}</div></td>
                <td><Link to={`/people/${r.referred.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.referred.name}</Link><div className="note">{title(r.referred.role)}</div></td>
                <td className="note">{dateTime(r.createdAt)}</td>
                <td>{r.finishedFirstTripAt ? <Pill tone="green">Finished {dateTime(r.finishedFirstTripAt)}</Pill> : <Pill>Not yet</Pill>}</td>
              </tr>
            ))}
          </tbody></table>
        )}
        {data.total > 25 && <Pager page={page} pageSize={25} total={data.total} onPage={setPage} />}
      </div>
    </>
  );
}
