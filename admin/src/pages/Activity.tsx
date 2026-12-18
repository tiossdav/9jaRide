import { useState } from 'react';
import { download } from '../api';
import { Pager, SearchBox, useAction, useCanExport } from '../bits';
import { describeAction } from '../activityLabels';
import { Loading, dateTime, initials, useLoad } from '../ui';

interface Log { total: number; page: number; pageSize: number; items: { id: number; method: string; path: string; status: number | null; ip: string | null; at: string; staff: string | null; email: string | null; role: string | null }[] }

export default function Activity() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const exp = useAction();
  const canExport = useCanExport();
  const { data: d, error, reload } = useLoad<Log>(`/admin/console/activity?page=${page}${search ? `&search=${encodeURIComponent(search)}` : ''}`);
  return (
    <>
      <div className="head"><div><h1>Activity Logs</h1><div className="sub">Everything staff change, newest first. This record cannot be edited or deleted.</div></div><div className="grow" />{canExport && <button className="btn ghost" disabled={exp.busy} onClick={() => exp.run(() => download('/admin/console/activity.csv', 'activity.csv'))}>{exp.busy ? 'Preparing…' : 'Export CSV'}</button>}</div>
      {exp.error && <div className="banner error" role="alert">{exp.error}</div>}
      <div style={{ marginBottom: 14 }}><SearchBox placeholder="Search by person or action" onSearch={(s) => { setSearch(s); setPage(1); }} /></div>
      {!d ? <Loading error={error} retry={reload} /> : (
        <div className="card" style={{ padding: 0 }}>
          {d.items.length === 0 ? <div className="empty">No activity yet.</div> : (
            <table><thead><tr><th>When</th><th>Staff</th><th>Action</th><th>Result</th><th>From</th></tr></thead><tbody>
              {d.items.map((l) => (
                <tr key={l.id}>
                  <td>{dateTime(l.at)}</td>
                  <td><div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><div className="avatar">{initials(l.staff)}</div><div>{l.staff ?? 'Unknown'}<div className="note">{l.email}</div></div></div></td>
                  <td title={`${l.method} ${l.path.replace(/\?.*$/, '')}`}>{describeAction(l.method, l.path)}</td>
                  <td>{l.status != null && l.status < 400 ? <span className="chip">Done</span> : <span className="chip red">Refused {l.status ?? ''}</span>}</td>
                  <td className="note">{l.ip ?? '-'}</td>
                </tr>
              ))}
            </tbody></table>
          )}
          <Pager page={page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
        </div>
      )}
    </>
  );
}
