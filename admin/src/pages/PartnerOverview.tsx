import { MONTHS } from '../charts';
import { Bars, Loading, Stat, naira, title, useLoad } from '../ui';

interface Dash {
  users: { total: number; drivers: number; customers: number; activeDrivers: number; suspended: number };
  vehicles: { total: number; online: number };
  tripsByMonth: { month: number; total: number; completed: number; cancelled: number }[];
  revenueByMonth: { month: number; kobo: number }[];
  activity: { total: number; thisMonth: number; today: number; completedToday: number; cancelledToday: number; ongoing: number };
  newToday: { riders: number; drivers: number };
  finance: { todayKobo: number; pendingPayoutKobo: number; pendingPayouts: number };
}
interface Overview { total: number; completed: number; cancelled: number; inProgress: number; scheduledAhead: number; revenueLast7Days: { day: string; kobo: number }[] }
interface Revenue {
  days: number; faresKobo: number; commissionKobo: number; taxKobo: number; trips: number;
  byCategory: { category: string; trips: number; faresKobo: number }[]; byMethod: { method: string; trips: number; faresKobo: number }[];
}
interface Finance { commissionKobo: number; taxKobo: number; payouts: { pending: number; pendingKobo: number; paidKobo: number; failed: number } }

/**
 * What a business partner sees: totals only, nothing that names a person, and nothing that can be changed. Every number comes from a read-only route
 * the server opens to partners (and records each look at); a partner's account is refused anywhere else, whatever this page does.
 */
export default function PartnerOverview() {
  const dash = useLoad<Dash>('/admin/console/dashboard', 60_000);
  const trips = useLoad<Overview>('/admin/console/trips/overview', 60_000);
  const revenue = useLoad<Revenue>('/admin/console/revenue?days=30', 60_000);
  const money = useLoad<Finance>('/admin/console/finance', 60_000);
  const d = dash.data; const t = trips.data; const r = revenue.data; const f = money.data;
  if (!d || !t || !r || !f) return <Loading error={dash.error ?? trips.error ?? revenue.error ?? money.error} retry={() => { dash.reload(); trips.reload(); revenue.reload(); money.reload(); }} />;
  const monthly = MONTHS.map((m, i) => ({ label: m, value: d.revenueByMonth.find((x) => x.month === i + 1)?.kobo ?? 0 })).filter((x) => x.value > 0);

  return (
    <>
      <div className="head"><div><h1>Business overview</h1><div className="sub">A look-only summary of the business. It shows totals, never names, phone numbers or documents, and nothing on this page can be changed.</div></div></div>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <Stat icon="users" label="Customers" value={d.users.customers.toLocaleString()} note={`${d.newToday.riders} new today`} />
        <Stat icon="users" label="Drivers" value={d.users.drivers.toLocaleString()} note={`${d.users.activeDrivers} active, ${d.newToday.drivers} new today`} />
        <Stat icon="car" label="Vehicles" value={d.vehicles.total.toLocaleString()} note={`${d.vehicles.online} online now`} />
        <Stat icon="route" label="Trips today" value={d.activity.completedToday.toLocaleString()} note={`${d.activity.ongoing} on the road, ${d.activity.cancelledToday} cancelled`} />
      </div>
      <div className="grid g4" style={{ marginBottom: 14 }}>
        <Stat icon="wallet" label="Fares today" value={naira(d.finance.todayKobo)} />
        <Stat icon="wallet" label={`Fares, last ${r.days} days`} value={naira(r.faresKobo)} note={`${r.trips.toLocaleString()} trips`} />
        <Stat icon="trend" label={`Commission, last ${r.days} days`} value={naira(r.commissionKobo)} note={`tax ${naira(r.taxKobo)}`} />
        <Stat icon="wallet" label="Payouts" value={naira(f.payouts.paidKobo)} note={`paid; ${naira(f.payouts.pendingKobo)} waiting, ${f.payouts.failed} failed`} />
      </div>
      <div className="grid g2" style={{ marginBottom: 14 }}>
        <div className="card"><div className="cardhead"><div><h3>Trips</h3><div className="hint">All time</div></div></div>
          <Bars items={[{ label: 'Completed', value: t.completed }, { label: 'Cancelled', value: t.cancelled }, { label: 'In progress', value: t.inProgress }, { label: 'Scheduled', value: t.scheduledAhead }]} /></div>
        <div className="card"><div className="cardhead"><div><h3>Fares, last 7 days</h3><div className="hint">Completed trips</div></div></div>
          <Bars items={t.revenueLast7Days.map((x) => ({ label: x.day.slice(5), value: x.kobo }))} format={(n) => naira(n)} /></div>
      </div>
      <div className="grid g2" style={{ marginBottom: 14 }}>
        <div className="card"><div className="cardhead"><div><h3>By ride type</h3><div className="hint">Fares, last {r.days} days</div></div></div>
          <Bars items={r.byCategory.map((x) => ({ label: `${title(x.category)} (${x.trips})`, value: x.faresKobo }))} format={(n) => naira(n)} /></div>
        <div className="card"><div className="cardhead"><div><h3>By payment method</h3><div className="hint">Fares, last {r.days} days</div></div></div>
          <Bars items={r.byMethod.map((x) => ({ label: `${title(x.method)} (${x.trips})`, value: x.faresKobo }))} format={(n) => naira(n)} /></div>
      </div>
      <div className="card"><div className="cardhead"><div><h3>Fares by month, this year</h3></div></div>
        {monthly.length ? <Bars items={monthly} format={(n) => naira(n)} /> : <div className="note">No completed trips yet this year.</div>}</div>
    </>
  );
}
