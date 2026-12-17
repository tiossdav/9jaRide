import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCanOpenPeople } from '../links';
import { download } from '../api';
import { LicenceChips, Pager, SearchBox, Segmented, useAction, useCanExport } from '../bits';
import type { LicenceCheck } from '../bits';
import { RatingsTab } from './Insights';
import { arrangementLabel, dateTime, formatPlate, initials, Loading, Pill, Stat, title, useLoad } from '../ui';
import { useRideTypes } from '../rideTypes';

interface DriverList {
  counts: { total: number; active: number; suspended: number; pendingApplications: number };
  total: number; page: number; pageSize: number;
  items: { id: string; name: string; phone: string; email: string | null; emailVerified: boolean; status: string; stage: string; joinedAt: string; trips: number; rating: number | null; arrangement: string | null; vehicle: { plate: string; make: string; colour: string; category: string } | null }[];
}
interface Application { id: string; driverId: string; driverName: string; phone: string; status: string; arrangement: string; vehicle: { category: string; make: string | null; colour: string | null; plate: string | null }; submittedAt: string; reviewNote: string | null; licenceCheck?: LicenceCheck | null }

/** The stages of a driver account: still filling in the application, sent it (waiting for review), approved but never online, active (has been online), suspended. */
const STATUS = [['', 'All'], ['onboarding', 'Onboarding'], ['submitted', 'Waiting for review'], ['approved', 'Approved'], ['active', 'Active'], ['suspended', 'Suspended']] as const;
type DriverStatus = (typeof STATUS)[number][0];
const STAGE_LABEL: Record<string, string> = { onboarding: 'Onboarding', submitted: 'Waiting for review', approved: 'Approved', active: 'Active', suspended: 'Suspended', rejected: 'Rejected' };
const APP_STATUS = [['SUBMITTED', 'Waiting for review'], ['CHANGES_REQUESTED', 'Changes requested'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']] as const;
const APP_ORDER = [['oldest', 'Oldest first'], ['newest', 'Newest first']] as const;
/** The server lists this many at a time (see the queue in backend admin/driver-applications.service.ts). */
const APP_PAGE = 200;

function Overview({ filter, setSearch, status, setStatus }: { filter: URLSearchParams; setSearch: (s: string) => void; status: DriverStatus; setStatus: (s: DriverStatus) => void }) {
  const { paused } = useRideTypes();
  const nav = useNavigate();
  const canOpen = useCanOpenPeople();
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), ...Object.fromEntries(filter) });
  const { data: d, error, reload } = useLoad<DriverList>(`/admin/console/drivers?${qs}`);
  if (!d) return <Loading error={error} retry={reload} />;
  return (
    <>
      <div className="stats">
        <Stat icon="user" label="Total drivers" value={d.counts.total} />
        <Stat icon="check" label="Active" value={d.counts.active} />
        <Stat icon="x" label="Suspended" value={d.counts.suspended} tone={d.counts.suspended ? 'red' : undefined} />
        <Stat icon="clock" label="Awaiting review" value={d.counts.pendingApplications} tone={d.counts.pendingApplications ? 'amber' : undefined} />
      </div>
      <div style={{ display: 'flex', gap: 12, margin: '14px 0', flexWrap: 'wrap', alignItems: 'center' }}>
        <SearchBox placeholder="Search name, phone, email or plate" onSearch={(s) => { setSearch(s); setPage(1); }} />
        <Segmented options={STATUS} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      </div>
      <div className="card" style={{ padding: 0 }}>
        {d.items.length === 0 ? <div className="empty">No drivers match.</div> : (
          <table><thead><tr><th>Driver</th><th>Phone</th><th>Email</th><th>Vehicle</th><th>Arrangement</th><th className="num">Trips</th><th className="num">Rating</th><th>Joined</th><th>Status</th></tr></thead><tbody>
            {d.items.map((r) => (
              <tr key={r.id} className={canOpen ? 'link' : undefined} onClick={canOpen ? () => nav(`/people/${r.id}`) : undefined}>
                <td><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><div className="avatar">{initials(r.name)}</div>{r.name}</div></td>
                <td>{r.phone}</td>
                <td>{r.email ? <><span className="clip" title={r.email}>{r.email}</span>{!r.emailVerified && <div className="note">Not verified yet</div>}</> : <span className="note">-</span>}</td>
                <td>{r.vehicle ? <>{formatPlate(r.vehicle.plate)}<div className="note">{r.vehicle.colour} {r.vehicle.make}{!paused && <> · {title(r.vehicle.category)}</>}</div></> : <span className="note">No vehicle</span>}</td>
                <td>{arrangementLabel(r.arrangement)}</td>
                <td className="num">{r.trips}</td><td className="num">{r.rating ?? '-'}</td><td>{dateTime(r.joinedAt)}</td>
                <td>{r.stage === 'suspended' || r.stage === 'rejected' ? <span className="chip red">{STAGE_LABEL[r.stage]}</span> : r.stage === 'active' ? <span className="chip">Active</span> : <span className="chip amber">{STAGE_LABEL[r.stage] ?? r.stage}</span>}</td>
              </tr>
            ))}
          </tbody></table>
        )}
        <Pager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
      </div>
    </>
  );
}

function Onboarding() {
  const { paused } = useRideTypes();
  const nav = useNavigate();
  const canOpen = useCanOpenPeople();
  const [status, setStatus] = useState<string>('SUBMITTED');
  const [order, setOrder] = useState<(typeof APP_ORDER)[number][0]>('oldest');
  const { data, error, reload } = useLoad<Application[]>(`/admin/driver-applications?status=${status}&order=${order}`);
  return (
    <>
      <div style={{ margin: '0 0 14px', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <Segmented options={APP_STATUS} value={status as 'SUBMITTED'} onChange={setStatus} />
        <Segmented options={APP_ORDER} value={order} onChange={setOrder} />
      </div>
      {!data ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {data.length === 0 ? <div className="empty">No applications here.</div> : (
            <table><thead><tr><th>Applicant</th><th>Phone</th><th>Vehicle</th><th>Licence check</th><th>Submitted</th><th>Status</th></tr></thead><tbody>
              {data.map((a) => (
                <tr key={a.id} className={canOpen ? 'link' : undefined} onClick={canOpen ? () => nav(`/onboarding/${a.id}`) : undefined}>
                  <td><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><div className="avatar">{initials(a.driverName)}</div>{a.driverName}</div></td>
                  <td>{a.phone}</td><td>{formatPlate(a.vehicle.plate)}<div className="note">{a.vehicle.colour} {a.vehicle.make}{!paused && <> · {title(a.vehicle.category)}</>}</div></td>
                  <td>{a.licenceCheck ? <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}><LicenceChips c={a.licenceCheck} /></span> : <span className="note">-</span>}</td>
                  <td>{dateTime(a.submittedAt)}</td>
                  <td><Pill tone={a.status === 'APPROVED' ? 'green' : a.status === 'REJECTED' ? 'red' : 'amber'}>{title(a.status)}</Pill></td>
                </tr>
              ))}
            </tbody></table>
          )}
          {data.length >= APP_PAGE && <div className="note" style={{ padding: '10px 14px' }}>Showing the {order === 'oldest' ? 'oldest' : 'newest'} {APP_PAGE}. There are more: switch the order above to see the other end.</div>}
        </div>
      )}
    </>
  );
}

export default function Drivers() {
  const [tab, setTab] = useState<'overview' | 'onboarding' | 'ratings'>('overview');
  // held here so the Export CSV button, at the top right of the page, exports exactly the list the filters on show
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<DriverStatus>('');
  const exp = useAction();
  const canExport = useCanExport();
  const filter = new URLSearchParams({ ...(search ? { search } : {}), ...(status ? { status } : {}) });
  return (
    <>
      <div className="head"><div><h1>Drivers</h1><div className="sub">Manage all driver accounts and onboarding</div></div><div className="grow" />
        {tab === 'overview' && <>
          {exp.error && <span className="error">{exp.error}</span>}
          {canExport && (<button className="btn ghost" disabled={exp.busy} onClick={() => exp.run(() => download(`/admin/console/drivers.csv${filter.size ? `?${filter}` : ''}`, 'drivers.csv'))}>{exp.busy ? 'Preparing…' : 'Export CSV'}</button>)}
        </>}
      </div>
      <div className="pilltabs">
        <button className={'pilltab' + (tab === 'overview' ? ' on' : '')} onClick={() => setTab('overview')}>Overview</button>
        <button className={'pilltab' + (tab === 'onboarding' ? ' on' : '')} onClick={() => setTab('onboarding')}>Onboarding</button>
        <button className={'pilltab' + (tab === 'ratings' ? ' on' : '')} onClick={() => setTab('ratings')}>Ratings</button>
      </div>
      {tab === 'overview' ? <Overview filter={filter} setSearch={setSearch} status={status} setStatus={setStatus} /> : tab === 'onboarding' ? <Onboarding /> : <RatingsTab />}
    </>
  );
}
