import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SearchBox, Segmented } from '../bits';
import { Loading, Pill, Stat, naira, useLoad } from '../ui';

type Status = 'good' | 'watch' | 'poor' | 'unknown';
interface Row {
  driver: { id: string; name: string; phone: string }; area: string;
  revenue: { kobo: number; trips: number; hoursOnTrips: number; perHourKobo: number; peerMedianPerHourKobo: number | null; peers: number; vsPeers: number | null };
  completion: { completed: number; accepted: number; rate: number | null };
  cancellation: { cancelled: number; rate: number | null };
  rating: { average: number | null; count: number };
  safety: { critical: boolean; reasons: string[] };
  measures: { revenue: Status; completion: Status; cancellation: Status; rating: Status; safety: Status };
  overall: Status;
}

const TONE: Record<Status, 'green' | 'amber' | 'red' | 'grey'> = { good: 'green', watch: 'amber', poor: 'red', unknown: 'grey' };
const WORD: Record<Status, string> = { good: 'Good', watch: 'Watch', poor: 'Needs attention', unknown: 'Not enough yet' };
const PERIODS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']] as const;
const pct = (v: number | null) => (v == null ? '-' : `${v}%`);

/** How drivers are doing, one word each (the worst of what is known) with the measures beside it. A safety issue is shown on its own and never averaged away. */
export default function Performance() {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('week');
  const [search, setSearch] = useState('');
  const [onlySafety, setOnlySafety] = useState(false);
  const { data, error, reload } = useLoad<Row[]>(`/admin/performance?period=${period}${search ? `&search=${encodeURIComponent(search)}` : ''}`);
  if (!data) return <Loading error={error} retry={reload} />;
  const shown = onlySafety ? data.filter((d) => d.safety.critical) : data;
  const critical = data.filter((d) => d.safety.critical).length;
  const attention = data.filter((d) => d.overall === 'poor').length;
  return (
    <>
      <div className="head"><div><h1>Driver Performance</h1><div className="sub">Revenue against drivers in the same area working similar hours, trips completed, the rolling rating, cancellations, and safety. Completion and cancellation look back a week at least, since one day says too little.</div></div></div>
      <div className="stats">
        <Stat icon="users" label="Drivers with trips" value={data.length} />
        <Stat icon="warn" label="Need attention" value={attention} tone={attention ? 'amber' : undefined} />
        <Stat icon="shield" label="Safety issues" value={critical} tone={critical ? 'red' : undefined} note="Shown apart, never averaged" />
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '14px 0' }}>
        <Segmented options={PERIODS} value={period} onChange={setPeriod} />
        <SearchBox placeholder="Driver name or phone" onSearch={setSearch} />
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={onlySafety} onChange={(e) => setOnlySafety(e.target.checked)} /> Only safety issues</label>
      </div>
      <div className="card" style={{ padding: 0 }}>
        {shown.length === 0 ? <div className="empty">{onlySafety ? 'No safety issues.' : 'No driver has trips in this period.'}</div> : (
          <table><thead><tr><th>Driver</th><th>Overall</th><th>Revenue</th><th>Against peers</th><th>Completion</th><th>Cancelled</th><th>Rating</th><th>Safety</th></tr></thead><tbody>
            {shown.map((d) => (
              <tr key={d.driver.id}>
                <td><Link to={`/people/${d.driver.id}`} style={{ color: 'var(--accent)', fontWeight: 600 }}>{d.driver.name}</Link><div className="note">{d.driver.phone} · area {d.area}</div></td>
                <td><Pill tone={TONE[d.overall]}>{WORD[d.overall]}</Pill></td>
                <td>{naira(d.revenue.kobo)}<div className="note">{d.revenue.trips} trips · {d.revenue.hoursOnTrips} h on trips</div></td>
                <td>{d.revenue.vsPeers == null ? <span className="note">Too few peers ({d.revenue.peers})</span> : <><Pill tone={TONE[d.measures.revenue]}>{Math.round(d.revenue.vsPeers * 100)}% of peers</Pill><div className="note">{naira(d.revenue.perHourKobo)}/h vs {naira(d.revenue.peerMedianPerHourKobo)}/h</div></>}</td>
                <td><Pill tone={TONE[d.measures.completion]}>{pct(d.completion.rate)}</Pill><div className="note">{d.completion.completed} of {d.completion.accepted}</div></td>
                <td><Pill tone={TONE[d.measures.cancellation]}>{pct(d.cancellation.rate)}</Pill><div className="note">{d.cancellation.cancelled} by the driver</div></td>
                <td><Pill tone={TONE[d.measures.rating]}>{d.rating.average == null ? '-' : d.rating.average.toFixed(2)}</Pill><div className="note">{d.rating.count} rating{d.rating.count === 1 ? '' : 's'}{d.rating.count < 10 ? ' (few)' : ''}</div></td>
                <td>{d.safety.critical ? <Pill tone="red">Safety issue</Pill> : <Pill tone={TONE[d.measures.safety]}>{d.measures.safety === 'good' ? 'Clear' : WORD[d.measures.safety]}</Pill>}{d.safety.reasons.map((r) => <div key={r} className="note">{r}</div>)}</td>
              </tr>
            ))}
          </tbody></table>
        )}
      </div>
    </>
  );
}
