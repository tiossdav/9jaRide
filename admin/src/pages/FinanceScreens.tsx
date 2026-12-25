import { ReactNode, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Link, useCanOpenTrips } from '../links';
import { TrendChart } from '../charts';
import { APPROVAL_OPTIONS, DateFilter, FilterMenu, FilterSelect, NO_RANGE, NumberedPager, PAYMENT_OPTIONS, Range } from '../filters';
import { Icon, Loading, Pill, Stat, dateTime, initials, naira, title, useLoad } from '../ui';
import { Adjustments, PaymentProblems, Payouts, PlatformAccounts } from './Finance';
import type { AdjustPrefill } from './Finance';
import { StakeholderPayouts } from './Catalog';

/** A date like "Oct 03, 2026" from a YYYY-MM-DD day. */
const dayText = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: '2-digit', year: 'numeric' });
const rangeQuery = (r: Range) => (r.from ? `&from=${r.from}` : '') + (r.to ? `&to=${r.to}` : '');

function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly (readonly [T, string, ReactNode?])[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="pilltabs" role="tablist">
      {tabs.map(([k, label, icon]) => <button key={k} role="tab" aria-selected={value === k} className={'pilltab' + (value === k ? ' on' : '')} onClick={() => onChange(k)}>{icon}{label}</button>)}
    </div>
  );
}

// ---------------------------------------------------------------- Revenue

interface RevSummary {
  tripKobo: number; paidKobo: number; successKobo: number; failedKobo: number; promoKobo: number; year: number; years: number[];
  months: { month: number; successKobo: number; failedKobo: number; successTrips: number; failedTrips: number }[];
}
interface RevDays { total: number; page: number; pageSize: number; items: { day: string; trips: number; successKobo: number; successTrips: number; failedKobo: number; failedTrips: number; promoKobo: number }[] }

/** Finances → Revenue: the trip revenue figures, and refunds and adjustments. ?tab=adjustments&trip=<id> opens a refund for that trip. */
export function Revenue() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'adjustments' ? 'adjustments' : 'revenue';
  const trip = params.get('trip');
  return (
    <>
      <div className="head"><div><h1>Revenue</h1><div className="sub">Trip revenue across the platform, and refunds and adjustments</div></div></div>
      <Tabs tabs={[['revenue', 'Trip revenue'], ['adjustments', 'Refunds and adjustments']] as const} value={tab} onChange={(t) => setParams(t === 'revenue' ? {} : { tab: t }, { replace: true })} />
      {tab === 'revenue' ? <TripRevenue /> : trip ? <RefundForTrip tripId={trip} /> : <Adjustments />}
    </>
  );
}

/** Loads the trip staff came from, then opens a refund for it with the rider and the trip filled in. */
function RefundForTrip({ tripId }: { tripId: string }) {
  const { data, error, reload } = useLoad<{ id: string; code: string; rider: { id: string } }>(`/admin/console/trips/${tripId}`);
  if (!data) return <Loading error={error} retry={reload} />;
  const prefill: AdjustPrefill = { userId: data.rider.id, rideId: data.id, who: `trip ${data.code}` };
  return <Adjustments prefill={prefill} />;
}

function TripRevenue() {
  const nav = useNavigate();
  const canTrips = useCanOpenTrips();
  const [year, setYear] = useState<number | null>(null);
  const [range, setRange] = useState<Range>(NO_RANGE);
  const [page, setPage] = useState(1);
  const sum = useLoad<RevSummary>(`/admin/console/revenue/summary${year ? `?year=${year}` : ''}`);
  const days = useLoad<RevDays>(`/admin/console/revenue/days?page=${page}${rangeQuery(range)}`);
  const d = sum.data;
  const open = (day: string, charge?: 'failed') => nav(`/trips/logs?from=${day}&to=${day}${charge ? `&charge=${charge}` : ''}`);
  return (
    <>
      {!d ? <Loading error={sum.error} retry={sum.reload} /> : (
        <>
          <div className="stats five">
            <Stat icon="wallet" label="Total amount trip" value={naira(d.tripKobo)} note="Fares of completed trips" />
            <Stat icon="card" label="Total amount paid" value={naira(d.paidKobo)} note="After promos" />
            <Stat icon="check" label="Total amount successful" value={naira(d.successKobo)} tone="green" note="Payment collected" />
            <Stat icon="x" label="Total amount failed" value={naira(d.failedKobo)} tone="red" note="Payment not collected" />
            <Stat icon="gift" label="Total promo amount" value={naira(d.promoKobo)} />
          </div>
          <div className="card" style={{ marginTop: 14 }}>
            <div className="cardhead"><div><h3>Monthly Trips</h3><div className="hint">Success vs failed · {d.year}</div></div>
              <select className="select" style={{ width: 110 }} aria-label="Year" value={d.year} onChange={(e) => setYear(Number(e.target.value))}>{d.years.map((y) => <option key={y} value={y}>{y}</option>)}</select></div>
            <TrendChart label={`Monthly trips ${d.year}`} whole={false} emptyStep={2_500_000} yFormat={(k) => (k >= 100_000_000 ? `₦${+(k / 100_000_000).toFixed(1)}M` : k >= 100_000 ? `₦${+(k / 100_000).toFixed(1)}k` : `₦${Math.round(k / 100)}`)} valueFormat={(k) => naira(k)}
              series={[
                { key: 'failed', label: 'Failed', color: '#e5484d', values: d.months.map((m) => m.failedKobo) },
                { key: 'success', label: 'Success', color: '#e0b04a', values: d.months.map((m) => m.successKobo) },
              ]} />
          </div>
        </>
      )}
      <div className="card" style={{ marginTop: 14, padding: 0 }}>
        <div className="cardhead" style={{ padding: '16px 18px 4px' }}><div><h3>Trip Revenue Breakdown</h3></div><DateFilter value={range} onChange={(r) => { setRange(r); setPage(1); }} /></div>
        {!days.data ? <Loading error={days.error} retry={days.reload} /> : (
          <>
            <table><thead><tr><th>Date</th><th>Total trips</th><th>Successful</th><th>Failed</th><th>Promo</th></tr></thead><tbody>
              {days.data.items.length === 0 && <tr><td colSpan={5} className="empty">No trips in this period.</td></tr>}
              {days.data.items.map((r) => (
                <tr key={r.day}>
                  <td>{canTrips ? <a href={`/trips/logs?from=${r.day}&to=${r.day}`} style={{ color: 'var(--accent)', fontWeight: 600 }} onClick={(e) => { e.preventDefault(); open(r.day); }}>{dayText(r.day)}</a> : dayText(r.day)}</td>
                  <td>{r.trips}</td>
                  <td style={{ color: 'var(--green, #3ecf8e)' }}>{naira(r.successKobo)} ({r.successTrips})</td>
                  <td>{canTrips ? <a href={`/trips/logs?from=${r.day}&to=${r.day}&charge=failed`} style={{ color: 'var(--red, #e5484d)', textDecoration: 'underline' }} onClick={(e) => { e.preventDefault(); open(r.day, 'failed'); }}>{naira(r.failedKobo)}</a> : naira(r.failedKobo)} ({r.failedTrips})</td>
                  <td>{naira(r.promoKobo)}</td>
                </tr>
              ))}
            </tbody></table>
            <NumberedPager page={page} pageSize={days.data.pageSize} total={days.data.total} onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- Wallet

interface WalletData {
  creditKobo: number; fundingKobo: number; bonusKobo: number; debitKobo: number; unusedKobo: number;
  total: number; page: number; pageSize: number;
  items: { id: string; at: string; userId: string; name: string; userType: 'customer' | 'driver'; type: 'credit' | 'debit'; amountKobo: number; description: string; status: string }[];
}

/** The money movements in riders' and drivers' wallets. [userId] narrows it to one person (their profile's Wallet tab). */
export function WalletTransactions({ userId }: { userId?: string }) {
  const [range, setRange] = useState<Range>(NO_RANGE);
  const [userType, setUserType] = useState('');
  const [type, setType] = useState('');
  const [draft, setDraft] = useState({ userType: '', type: '' });
  const [page, setPage] = useState(1);
  const qs = `page=${page}${userType ? `&userType=${userType}` : ''}${type ? `&type=${type}` : ''}${userId ? `&userId=${userId}` : ''}${rangeQuery(range)}`;
  const { data: d, error, reload } = useLoad<WalletData>(`/admin/console/wallet/transactions?${qs}`);
  if (!d) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="stats five">
        <Stat icon="trend" label="Total credit" value={naira(d.creditKobo)} />
        <Stat icon="bank2" label="Funding" value={naira(d.fundingKobo)} />
        <Stat icon="gift" label="Driver bonus" value={naira(d.bonusKobo)} />
        <Stat icon="trend" label="Total debit" value={naira(d.debitKobo)} />
        <Stat icon="wallet" label="Unused funds" value={naira(d.unusedKobo)} />
      </div>
      <div className="card" style={{ marginTop: 14, padding: 0 }}>
        <div className="cardhead" style={{ padding: '16px 18px 4px' }}><div><h3>Transaction History</h3></div>
          <div className="toolrow">
            {!userId && (
              <FilterMenu label="Filters" icon="filter" active={!!(userType || type)} onApply={() => { setUserType(draft.userType); setType(draft.type); setPage(1); }} onReset={() => { setDraft({ userType: '', type: '' }); setUserType(''); setType(''); setPage(1); }}>
                <FilterSelect id="wf-user" label="User type" value={draft.userType} onChange={(v) => setDraft({ ...draft, userType: v })} options={[['', 'User Type'], ['customer', 'Customer'], ['driver', 'Driver']]} />
                <FilterSelect id="wf-type" label="Transaction type" value={draft.type} onChange={(v) => setDraft({ ...draft, type: v })} options={[['', 'Transaction Type'], ['credit', 'Credit'], ['debit', 'Debit']]} />
              </FilterMenu>
            )}
            <DateFilter value={range} onChange={(r) => { setRange(r); setPage(1); }} />
          </div></div>
        <table><thead><tr><th>Date</th><th>User</th><th>Type</th><th>Amount</th><th>Description</th><th>Status</th></tr></thead><tbody>
          {d.items.length === 0 && <tr><td colSpan={6} className="empty">No transactions match.</td></tr>}
          {d.items.map((t) => (
            <tr key={t.id}>
              <td>{dateTime(t.at)}</td>
              <td><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><div className="avatar">{initials(t.name)}</div><div><Link to={`/people/${t.userId}`} style={{ fontWeight: 600 }}>{t.name}</Link><div className="note">{title(t.userType)}</div></div></div></td>
              <td><Pill tone={t.type === 'credit' ? 'green' : 'grey'}>{title(t.type)}</Pill></td>
              <td style={{ color: t.type === 'credit' ? 'var(--green, #3ecf8e)' : 'var(--red, #e5484d)', fontWeight: 600 }}>{t.type === 'credit' ? '+' : '-'}{naira(Math.abs(t.amountKobo))}</td>
              <td>{t.description}</td>
              <td><Pill tone="green">{t.status}</Pill></td>
            </tr>
          ))}
        </tbody></table>
        <NumberedPager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
      </div>
    </>
  );
}

export function Wallet() {
  const [tab, setTab] = useState<'transactions' | 'accounts'>('transactions');
  return (
    <>
      <div className="head"><div><h1>Wallet</h1><div className="sub">Credits, debits and balances across driver and customer wallets</div></div></div>
      <Tabs tabs={[['transactions', 'Transactions'], ['accounts', 'Platform accounts']] as const} value={tab} onChange={setTab} />
      {tab === 'transactions' ? <WalletTransactions /> : <PlatformAccounts />}
    </>
  );
}

// ---------------------------------------------------------------- Reconciliation

interface ReconData {
  total: number; page: number; pageSize: number; shareNames: string[];
  items: { day: string; trips: number; chargedKobo: number; serviceChargeKobo: number; taxKobo: number; shares: Record<string, number> }[];
}

function DailyReconciliation() {
  const [range, setRange] = useState<Range>(NO_RANGE);
  const [page, setPage] = useState(1);
  const { data: d, error, reload } = useLoad<ReconData>(`/admin/console/reconciliation/days?page=${page}${rangeQuery(range)}`);
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="cardhead" style={{ padding: '16px 18px 4px' }}><div><h3>Reconciliation Breakdown</h3><div className="hint">Total remitted from trips</div></div><DateFilter value={range} onChange={(r) => { setRange(r); setPage(1); }} /></div>
      {!d ? <Loading error={error} retry={reload} /> : (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl-group"><thead>
              <tr><th rowSpan={2}>Date</th><th colSpan={2} className="span">Reconciliation</th><th colSpan={d.shareNames.length + 2} className="span">Stakeholder distributions</th></tr>
              <tr><th>Total charged</th><th>Total trips</th>{d.shareNames.map((n) => <th key={n}>{n}</th>)}<th>Tax</th><th>Service charge</th></tr>
            </thead><tbody>
              {d.items.length === 0 && <tr><td colSpan={d.shareNames.length + 5} className="empty">No trips in this period.</td></tr>}
              {d.items.map((r) => (
                <tr key={r.day}>
                  <td><Link to={`/trips/logs?from=${r.day}&to=${r.day}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{dayText(r.day)}</Link></td>
                  <td>{naira(r.chargedKobo)}</td><td>{r.trips}</td>
                  {d.shareNames.map((n) => <td key={n}>{naira(r.shares[n] ?? 0, true)}</td>)}
                  <td>{naira(r.taxKobo, true)}</td><td>{naira(r.serviceChargeKobo, true)}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
          <NumberedPager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export function Reconciliation() {
  const [tab, setTab] = useState<'daily' | 'problems'>('daily');
  return (
    <>
      <div className="head"><div><h1>Reconciliation</h1><div className="sub">Daily reconciliation and stakeholder distributions</div></div></div>
      <Tabs tabs={[['daily', 'Daily'], ['problems', 'Payment problems']] as const} value={tab} onChange={setTab} />
      {tab === 'daily' ? <DailyReconciliation /> : <PaymentProblems />}
    </>
  );
}

// ---------------------------------------------------------------- Payout

interface PayoutTotals { totalKobo: number; totalCount: number; awaitingKobo: number; awaitingCount: number; approvedUnpaidKobo: number; approvedUnpaidCount: number; paidKobo: number; paidCount: number }
const count = (n: number) => `${n} payout${n === 1 ? '' : 's'}`;

export function Payout() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'drivers' ? 'drivers' : 'stakeholders';
  const [range, setRange] = useState<Range>(NO_RANGE);
  const [approval, setApproval] = useState('');
  const [payment, setPayment] = useState('');
  const [draft, setDraft] = useState({ approval: '', payment: '' });
  const totals = useLoad<PayoutTotals>(`/admin/console/payouts/summary?kind=${tab === 'drivers' ? 'driver' : 'stakeholder'}`);
  const t = totals.data;
  return (
    <>
      <div className="head"><div><h1>Payout</h1><div className="sub">Approve and track payouts to stakeholders and drivers</div></div></div>
      <Tabs tabs={[['stakeholders', 'Stakeholder Payouts', <Icon key="s" name="bank2" size={15} />], ['drivers', 'Driver Payouts', <Icon key="d" name="car" size={15} />]] as const} value={tab}
        onChange={(k) => setParams(k === 'drivers' ? { tab: 'drivers' } : {}, { replace: true })} />
      {!t ? <Loading error={totals.error} retry={totals.reload} /> : (
        <div className="stats">
          <Stat icon="wallet" label="Total payouts" value={naira(t.totalKobo)} note={count(t.totalCount)} />
          <Stat icon="clock" label="Awaiting approval" value={naira(t.awaitingKobo)} tone="amber" note={count(t.awaitingCount)} />
          <Stat icon="refresh" label="Approved, unpaid" value={naira(t.approvedUnpaidKobo)} tone="blue" />
          <Stat icon="check" label="Paid" value={naira(t.paidKobo)} tone="green" />
        </div>
      )}
      <div className="toolrow" style={{ margin: '14px 0 0' }}>
        <h3 style={{ marginRight: 'auto', fontSize: 15 }}>{tab === 'drivers' ? 'Driver Payouts' : 'Stakeholder Payouts'}</h3>
        <FilterMenu label="Filters" icon="filter" active={!!(approval || payment)} onApply={() => { setApproval(draft.approval); setPayment(draft.payment); }} onReset={() => { setDraft({ approval: '', payment: '' }); setApproval(''); setPayment(''); }}>
          <FilterSelect id="pf-approval" label="Approvals" value={draft.approval} onChange={(v) => setDraft({ ...draft, approval: v })} options={APPROVAL_OPTIONS} />
          <FilterSelect id="pf-payment" label="Payments" value={draft.payment} onChange={(v) => setDraft({ ...draft, payment: v })} options={PAYMENT_OPTIONS} />
        </FilterMenu>
        <DateFilter value={range} onChange={setRange} />
      </div>
      {tab === 'drivers' ? <Payouts view={{ approval, payment, range }} /> : <StakeholderPayouts view={{ approval, payment, range }} />}
    </>
  );
}
