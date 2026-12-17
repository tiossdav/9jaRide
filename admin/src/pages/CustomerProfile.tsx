import { ReactNode, useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { Link } from '../links';
import { NumberedPager } from '../filters';
import { Icon, Loading, Pill, dateTime, initials, naira, paymentChip, statusChip, title, useLoad } from '../ui';
import { WalletTransactions } from './FinanceScreens';

export interface Customer {
  id: string; name: string; phone: string; email: string | null; referralCode: string | null; homeAddress: string | null; status: 'active' | 'suspended'; joinedAt: string;
  completedTrips: number; cancelledTrips: number; riderRating: number | null; riderRatings: number;
}

type Tab = 'profile' | 'trips' | 'wallet' | 'ratings' | 'referrals';

const Check = ({ ok, yes = 'Verified', no = 'Not Verified' }: { ok: boolean; yes?: string; no?: string }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: ok ? 'var(--green, #3ecf8e)' : 'var(--red, #e5484d)', fontWeight: 600, fontSize: 13 }}>
    <Icon name={ok ? 'check' : 'x'} size={14} />{ok ? yes : no}
  </span>
);

const row = (label: string, value: ReactNode) => <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 2 }}><span className="note">{label}</span><span style={{ fontWeight: 600 }}>{value || '--'}</span></div>;

function ProfileTab({ c }: { c: Customer }) {
  const profileComplete = !!(c.name && c.email && c.homeAddress);
  return (
    <div className="grid g2" style={{ alignItems: 'start' }}>
      <div className="card">
        <h3>Verification Status</h3>
        <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
          {([['Account Verified', c.status === 'active' && !!c.phone], ['Phone Verified', !!c.phone], ['Email on file', !!c.email], ['Home address on file', !!c.homeAddress], ['Profile Complete', profileComplete]] as const).map(([label, ok]) => (
            <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border)', paddingBottom: 10 }}><span>{label}</span><Check ok={ok} no={label.includes('on file') ? 'Missing' : 'Not Verified'} yes={label.includes('on file') ? 'On file' : 'Verified'} /></div>
          ))}
        </div>
      </div>
      <div className="card">
        <h3>Personal Details</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16, marginTop: 12 }}>
          {row('Full Name', c.name)}{row('Joined', new Date(c.joinedAt).toLocaleDateString('en-US', { timeZone: 'Africa/Lagos', month: 'short', day: '2-digit', year: 'numeric' }))}{row('Phone', c.phone)}
          {row('Email', c.email)}{row('Address', c.homeAddress)}{row('Referral Code', c.referralCode)}
        </div>
      </div>
    </div>
  );
}

interface Trips { total: number; page: number; pageSize: number; items: { id: string; code: string; status: string; paymentStatus: string; method: string; at: string; totalKobo: number | null; driver: string | null }[] }

function TripsTab({ c }: { c: Customer }) {
  const nav = useNavigate();
  const [page, setPage] = useState(1);
  const { data: d, error, reload } = useLoad<Trips>(`/admin/console/trips?page=${page}&pageSize=10&search=${encodeURIComponent(c.phone)}`);
  if (!d) return <Loading error={error} retry={reload} />;
  return (
    <div className="card" style={{ padding: 0 }}>
      {d.items.length === 0 ? <div className="empty">No trips yet.</div> : (
        <table><thead><tr><th>Date</th><th>Trip ref</th><th>Driver</th><th>Payment</th><th>Method</th><th>Status</th><th className="num">Amount</th></tr></thead><tbody>
          {d.items.map((t) => (
            <tr key={t.id} className="link" onClick={() => nav(`/trips/${t.id}`)}><td>{dateTime(t.at)}</td><td style={{ color: 'var(--accent)' }}>{t.code}</td><td>{t.driver ?? '-'}</td><td>{paymentChip(t.paymentStatus)}</td><td>{title(t.method)}</td><td>{statusChip(t.status)}</td><td className="num">{naira(t.totalKobo ?? 0)}</td></tr>
          ))}
        </tbody></table>
      )}
      <NumberedPager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
    </div>
  );
}

interface Rating { stars: number; tags: string[]; at: string; rideId: string; code: string; from: string }
const Stars = ({ n }: { n: number }) => <span aria-label={`${n} out of 5`} style={{ color: '#e0b04a', letterSpacing: 2 }}>{'★'.repeat(n)}<span style={{ color: 'var(--muted)' }}>{'★'.repeat(5 - n)}</span></span>;

function RatingsTab({ id }: { id: string }) {
  const nav = useNavigate();
  const { data, error, reload } = useLoad<Rating[]>(`/admin/console/people/${id}/ratings`);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="card" style={{ padding: 0 }}>
      {data.length === 0 ? <div className="empty">No ratings yet.</div> : (
        <table><thead><tr><th>Date</th><th>Trip ref</th><th>Rated by</th><th>Rating</th><th>Comments</th></tr></thead><tbody>
          {data.map((r) => <tr key={r.rideId + r.at} className="link" onClick={() => nav(`/trips/${r.rideId}`)}><td>{dateTime(r.at)}</td><td style={{ color: 'var(--accent)' }}>{r.code}</td><td>{r.from}</td><td><Stars n={r.stars} /></td><td>{r.tags.length ? r.tags.join(', ') : '-'}</td></tr>)}
        </tbody></table>
      )}
    </div>
  );
}

interface Referral { id: string; at: string; finishedFirstTripAt: string | null; direction: 'brought_in' | 'brought_by'; person: { id: string; name: string } }

function ReferralsTab({ id, code }: { id: string; code: string | null }) {
  const { data, error, reload } = useLoad<Referral[]>(`/admin/console/people/${id}/referrals`);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="card" style={{ padding: 0 }}>
      <div style={{ padding: '16px 18px 4px' }}><h3>Referrals</h3><div className="hint">Referral code: <b>{code ?? 'none yet'}</b></div></div>
      {data.length === 0 ? <div className="empty">No referrals.</div> : (
        <table><thead><tr><th>Date</th><th>Person</th><th>Relationship</th><th>First trip</th></tr></thead><tbody>
          {data.map((r) => <tr key={r.id}><td>{dateTime(r.at)}</td><td><Link to={`/people/${r.person.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.person.name}</Link></td>
            <td>{r.direction === 'brought_in' ? 'Joined with their code' : 'Brought them in'}</td><td>{r.finishedFirstTripAt ? dateTime(r.finishedFirstTripAt) : <Pill tone="amber">Not yet</Pill>}</td></tr>)}
        </tbody></table>
      )}
    </div>
  );
}

/** A customer's page, laid out as in the design: a header, then Profile, Trips, Wallet, Ratings and Referrals tabs. Wallet is for finance and administrators; Trips is not for finance. */
export function CustomerProfile({ c, onSuspend, onReinstate, onAdjust }: { c: Customer; onSuspend: () => void; onReinstate: () => void; onAdjust: () => void }) {
  const role = useOutletContext<{ me: { role?: string } | null } | null>()?.me?.role;
  const [tab, setTab] = useState<Tab>('profile');
  const tabs: [Tab, string][] = [['profile', 'Profile'], ...(role !== 'finance' ? [['trips', 'Trips'] as [Tab, string]] : []), ...(role === 'finance' || role === 'admin' || role === 'partner' ? [['wallet', 'Wallet'] as [Tab, string]] : []), ['ratings', 'Ratings'], ['referrals', 'Referrals']];
  return (
    <>
      <div className="head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}><Link to="/customers" className="btn ghost" aria-label="Back to customers" style={{ padding: '6px 10px' }}><Icon name="back" size={16} /></Link><h1>{c.name}</h1></div>
        <div className="grow" />
        <button className="btn ghost" onClick={onAdjust}>Adjust wallet</button>
        {c.status === 'active' ? <button className="btn outline-red" onClick={onSuspend}>Suspend account</button> : <button className="btn" onClick={onReinstate}>Activate</button>}
      </div>
      <div className="card" style={{ position: 'relative' }}>
        {c.status === 'suspended' ? <span className="chip red" style={{ position: 'absolute', right: 18, top: 16 }}>Suspended</span> : <span className="chip" style={{ position: 'absolute', right: 18, top: 16 }}>Active</span>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div className="avatar" style={{ width: 64, height: 64, fontSize: 20 }}>{initials(c.name)}</div>
          <div style={{ flex: 1, minWidth: 240 }}>
            <h2 style={{ fontSize: 20, fontWeight: 700 }}>{c.name}</h2>
            <div style={{ display: 'flex', gap: 8, margin: '8px 0 12px', flexWrap: 'wrap' }}>
              <Pill>{c.completedTrips} Total Trips</Pill><Pill tone="amber">★ {c.riderRating ?? '-'} Rating</Pill>
            </div>
            <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap' }} className="note"><span>✉ {c.email ?? '--'}</span><span>☎ {c.phone}</span><span>⌖ {c.homeAddress ?? 'N/A'}</span></div>
          </div>
        </div>
      </div>
      <div className="pilltabs" role="tablist" style={{ marginTop: 14 }}>{tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={'pilltab' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{label}</button>)}</div>
      {tab === 'profile' && <ProfileTab c={c} />}
      {tab === 'trips' && <TripsTab c={c} />}
      {tab === 'wallet' && <WalletTransactions userId={c.id} />}
      {tab === 'ratings' && <RatingsTab id={c.id} />}
      {tab === 'referrals' && <ReferralsTab id={c.id} code={c.referralCode} />}
    </>
  );
}
