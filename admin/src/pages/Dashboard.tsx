import { useOutletContext } from 'react-router-dom';
import { Link } from '../links';
import type { Me } from '../Layout';
import { MONTHS, TrendChart, nairaAxis } from '../charts';
import { Icon, Loading, Stat, naira, useLoad } from '../ui';

interface Dash {
  users: { total: number; drivers: number; customers: number; activeDrivers: number; suspended: number };
  vehicles: { total: number; online: number };
  safety: { openAlerts: number; slowToAcknowledge: number };
  tripsByMonth: { month: number; total: number; completed: number; cancelled: number }[];
  revenueByMonth: { month: number; kobo: number }[];
  activity: { total: number; thisMonth: number; today: number; completedToday: number; cancelledToday: number; ongoing: number };
  newToday: { riders: number; drivers: number; sos: number };
  finance: { todayKobo: number; pendingPayoutKobo: number; pendingPayouts: number; awaitingApproval: number; awaitingApprovalKobo?: number; dailyTargetKobo?: number };
}

const monthly = <T extends { month: number }>(rows: T[], pick: (r: T) => number) => MONTHS.map((_, i) => { const r = rows.find((x) => x.month === i + 1); return r ? pick(r) : 0; });

/** How far today's revenue is toward the daily target, as a whole percent. No target (or a nonsense one) means there is nothing to measure against. */
export function targetProgress(revenueKobo: number, targetKobo: number | undefined): { percent: number; barPercent: number } | null {
  if (!targetKobo || !Number.isFinite(targetKobo) || targetKobo <= 0) return null;
  const percent = Math.max(0, Math.round((Math.max(0, revenueKobo) / targetKobo) * 100));
  return { percent, barPercent: Math.min(100, percent) }; // the bar stops at full; the number keeps counting past 100%
}

const GOLD = '#e2b93b';

export default function Dashboard() {
  const { data: d, error, reload } = useLoad<Dash>('/admin/console/dashboard', 30_000);
  const { me, today } = useOutletContext<{ me: Me | null; today: string }>();
  if (!d) return <Loading error={error} retry={reload} />;
  const alerts = d.safety.openAlerts;
  const progress = targetProgress(d.finance.todayKobo, d.finance.dailyTargetKobo);
  const awaiting = d.finance.awaitingApproval;
  const awaitingKobo = d.finance.awaitingApprovalKobo ?? d.finance.pendingPayoutKobo;

  return (
    <>
      <div className="head">
        <div><h1>Dashboard</h1><div className="sub">Welcome back, {me?.name ?? 'there'}. Here&apos;s what&apos;s happening today.</div></div>
        <div className="grow" /><div className="date">{today}</div>
      </div>

      <div className="stats">
        <Stat icon="users" label="Total users" value={d.users.total} note={`${d.users.drivers} drivers · ${d.users.customers} customers`} />
        <Stat icon="car" label="Total vehicles" value={d.vehicles.total} note={`${d.vehicles.online} online · ${d.vehicles.total - d.vehicles.online} offline`} />
        <Stat icon="user" label="Active drivers" value={d.users.activeDrivers} note={`${d.users.suspended} suspended`} />
      </div>

      <div className={'alert' + (alerts ? '' : ' clear')}>
        <div className={'tile' + (alerts ? ' red' : '')}><Icon name="shield" size={18} /></div>
        <div className="grow">
          <h3>Safety Center</h3>
          <div className="hint">{alerts} open SOS alert{alerts === 1 ? '' : 's'} · {d.safety.slowToAcknowledge} unacknowledged over 60 s</div>
        </div>
        <Link className={'btn ' + (alerts ? 'outline-red' : 'ghost')} to="/safety">Open Safety Center</Link>
      </div>

      <div className="dash-grid">
        <div className="card dash-card">
          <div className="dash-title"><h3>Monthly Trip Statistics</h3></div>
          <TrendChart
            label="Monthly trip statistics"
            series={[
              { key: 'cancelled', label: 'Canceled', color: 'var(--red)', values: monthly(d.tripsByMonth, (r) => r.cancelled) },
              { key: 'completed', label: 'Completed', color: GOLD, values: monthly(d.tripsByMonth, (r) => r.completed) },
              { key: 'total', label: 'Total Trips', color: 'var(--accent)', values: monthly(d.tripsByMonth, (r) => r.total) },
            ]}
          />
        </div>
        <div className="card dash-card">
          <div className="dash-title"><h3>Monthly Revenue</h3></div>
          <TrendChart
            label="Monthly revenue"
            whole={false} emptyStep={2_500_000}
            yFormat={nairaAxis} valueFormat={(n) => naira(n)}
            series={[{ key: 'revenue', label: 'Revenue', color: 'var(--accent)', values: monthly(d.revenueByMonth, (r) => r.kobo) }]}
          />
        </div>

        <div className="card dash-card flush">
          <div className="dash-head"><h3>Trip Activity</h3><Link to="/trips">View trips →</Link></div>
          <div className="dash-row three">
            <div><div className="note">Total Requests</div><div className="figure">{d.activity.total}</div></div>
            <div><div className="note">This Month</div><div className="figure">{d.activity.thisMonth}</div></div>
            <div><div className="note">Today</div><div className="figure">{d.activity.today}</div></div>
          </div>
          <div className="dash-row today">
            <div className="eyebrow">TODAY</div>
            <div className="three">
              <div><div className="note"><i className="dot green" />Completed</div><div className="figure sm">{d.activity.completedToday}</div></div>
              <div><div className="note"><i className="dot blue" />Ongoing</div><div className="figure sm">{d.activity.ongoing}</div></div>
              <div><div className="note"><i className="dot red" />Canceled</div><div className="figure sm">{d.activity.cancelledToday}</div></div>
            </div>
          </div>
        </div>

        <div className="card dash-card flush">
          <div className="dash-head"><h3>Finance Snapshot</h3></div>
          <div className="dash-row">
            <div className="rev-head"><Icon name="clock" size={18} /><span>Today&apos;s Revenue</span><span className="live">Live</span></div>
            <div className="figure">{naira(d.finance.todayKobo)}</div>
            {progress ? (
              <>
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.barPercent} aria-label="Today's revenue against the daily target"><i style={{ width: `${progress.barPercent}%` }} /></div>
                <div className="note">{progress.percent}% of {naira(d.finance.dailyTargetKobo)} expected today</div>
              </>
            ) : <div className="note">No daily revenue target is set.</div>}
          </div>
          <div className="dash-row">
            <div className="rev-head"><Icon name="wallet" size={18} /><span>Pending Payouts</span><Link className="push" to="/finances/payouts">Process →</Link></div>
            <div className="figure gold">{naira(awaitingKobo)}</div>
            <div className="note">{awaiting} driver payout{awaiting === 1 ? '' : 's'} awaiting approval</div>
          </div>
        </div>
      </div>
    </>
  );
}
