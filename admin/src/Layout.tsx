import { Fragment, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { get, logout, setViewOnly, signedIn } from './api';
import { NotificationBell, NotificationStack, SosIndicator, useNotifications } from './Notifications';
import { useConfirm } from './bits';
import { ChangePassword } from './ChangePassword';
import { Icon, IconName } from './ui';
import logoOnDark from './assets/logo-on-dark.png';
import logoOnLight from './assets/logo-on-light.png';

type Role = 'support' | 'finance' | 'admin' | 'business' | 'partner';
interface Child { label: string; icon: IconName; to?: string; roles?: Role[]; badge?: 'bonus'; noPartner?: boolean }
interface Item { label: string; icon: IconName; to?: string; children?: Child[]; roles?: Role[]; end?: boolean; badge?: 'reviews'; noPartner?: boolean }
/** A look-only partner sees every entry an admin sees (the server refuses anything that changes data), except those marked as too private to show. */
const shownTo = (e: { roles?: Role[]; noPartner?: boolean }, role?: string) => !e.roles || !role || (role === 'partner' ? e.roles.includes('admin') && !e.noPartner : e.roles.includes(role as Role));
const OPS: Role[] = ['support', 'admin'];
const MONEY: Role[] = ['finance', 'admin'];

// The full menu from the design. Entries without a page yet are shown but not clickable.
const NAV: { group: string; items: Item[] }[] = [
  { group: 'Overview', items: [{ label: 'Dashboard', icon: 'grid', to: '/', roles: OPS }, { label: 'Business overview', icon: 'grid', to: '/partner', roles: ['partner'] }] },
  {
    group: 'Fleet',
    items: [
      { label: 'Fleet', icon: 'car', to: '/fleet', end: true, roles: ['support', 'admin', 'business'] },
      { label: 'Businesses', icon: 'users', to: '/fleet/businesses', roles: OPS },
    ],
  },
  {
    group: 'Operations',
    items: [
      { label: 'Live operations', icon: 'map', to: '/live', roles: OPS },
      { label: 'Live trip GPS', icon: 'pin', to: '/gps-monitoring', roles: OPS },
      { label: 'Trip Reviews', icon: 'shield', to: '/trip-reviews', roles: OPS, badge: 'reviews' },
      { label: 'Safety Center', icon: 'shield', to: '/safety', roles: OPS },
      { label: 'Users', icon: 'users', roles: OPS, children: [{ label: 'Drivers', icon: 'steer', to: '/drivers' }, { label: 'Driver Performance', icon: 'trend', to: '/performance' }, { label: 'Customers', icon: 'users', to: '/customers' }] },
      { label: 'Vehicles', icon: 'car', to: '/vehicles', roles: OPS },
      { label: 'Trips', icon: 'route', to: '/trips', roles: OPS },
      { label: 'Support', icon: 'help', to: '/support', roles: OPS },
      { label: 'Trip Recordings', icon: 'shield', to: '/recordings', roles: ['admin'], noPartner: true },
    ],
  },
  {
    group: 'Finance',
    items: [
      {
        label: 'Finances', icon: 'wallet', roles: MONEY,
        children: [
          { label: 'Wallet', icon: 'wallet', to: '/finances/wallet' }, { label: 'Revenue', icon: 'trend', to: '/finances/revenue' }, { label: 'Reconciliation', icon: 'refresh', to: '/finances/reconciliation' },
          { label: 'Stakeholder payouts', icon: 'bank2', to: '/finances/stakeholders' }, { label: 'Driver payouts', icon: 'card', to: '/finances/payouts' }, { label: 'Driver debts', icon: 'wallet', to: '/finances/debts' }, { label: 'Vehicle plans', icon: 'car', to: '/finances/vehicle-plans' }, { label: 'Vehicle savings', icon: 'wallet', to: '/finances/vehicle-savings' },
          { label: 'Adjustments', icon: 'book', to: '/finances/adjustments' }, { label: 'Ledger', icon: 'layers', to: '/finances/ledger' },
        ],
      },
      { label: 'Promo', icon: 'tag', to: '/promo', roles: MONEY },
    ],
  },
  {
    group: 'Administration',
    items: [
      {
        label: 'Setup', icon: 'gear', roles: ['support', 'finance', 'admin'],
        children: [
          { label: 'Asset Type', icon: 'layers', to: '/setup/asset-types' }, { label: 'Trip Fees', icon: 'link', to: '/pricing', roles: OPS }, { label: 'Surge Areas', icon: 'map', to: '/setup/surge' }, { label: 'Revenue Setup', icon: 'pie', to: '/setup/revenue' },
          { label: 'Rider home content', icon: 'layers', to: '/setup/home-cards' }, { label: 'Bonus Rules', icon: 'gift', to: '/setup/bonus-rules', roles: ['finance', 'admin'] }, { label: 'Bonus Awards', icon: 'award', to: '/setup/bonus-awards', roles: ['finance', 'admin'], badge: 'bonus' }, { label: 'Cancellation Policy', icon: 'ban', to: '/setup/cancellation' }, { label: 'Operating Area', icon: 'map', to: '/setup/operating-area' }, { label: 'Vehicle Savings Share', icon: 'pie', to: '/setup/vehicle-savings' }, { label: 'Driver reminders', icon: 'clock', to: '/setup/reminders' },
        ],
      },
      { label: 'Team', icon: 'user', roles: ['admin'], children: [{ label: 'Members', icon: 'users', to: '/team' }, { label: 'Roles', icon: 'shield', to: '/team/roles' }] },
      { label: 'Referrals', icon: 'share', to: '/referrals', roles: ['finance', 'admin'] },
      { label: 'Activity Logs', icon: 'activity', to: '/activity', roles: ['admin'] },
    ],
  },
];

/** Breadcrumb trail for each page, like "Dashboard / Setup / Trip Fees". */
const CRUMBS: [string, string[]][] = [
  ['/gps-monitoring', ['Operations', 'Live trip GPS monitoring']], ['/trip-reviews', ['Operations', 'Trip Reviews']],
  ['/live', ['Operations', 'Live operations']], ['/finances/revenue', ['Finances', 'Revenue']], ['/finances/ledger', ['Finances', 'Ledger']], ['/safety', ['Operations', 'Safety Center']], ['/customers', ['Users', 'Customers']],
  ['/setup/bonus-rules', ['Setup', 'Bonus Rules']], ['/setup/bonus-awards', ['Setup', 'Bonus Awards']], ['/referrals', ['Referrals']], ['/trips', ['Trips']], ['/recordings', ['Operations', 'Trip Recordings']], ['/pricing', ['Setup', 'Trip Fees']], ['/setup/surge', ['Setup', 'Surge Areas']], ['/setup/asset-types', ['Setup', 'Asset Type']], ['/setup/revenue', ['Setup', 'Revenue Setup']], ['/setup/cancellation', ['Setup', 'Cancellation Policy']], ['/setup/reminders', ['Setup', 'Driver reminders']], ['/setup/operating-area', ['Setup', 'Operating Area']], ['/setup/home-cards', ['Setup', 'Rider home content']],
  ['/finances/stakeholders', ['Finances', 'Stakeholder payouts']], ['/promo', ['Promo']], ['/support', ['Support']], ['/performance', ['Users', 'Driver Performance']], ['/drivers', ['Users', 'Drivers']], ['/onboarding', ['Users', 'Drivers', 'Onboarding']],
  ['/people', ['Users', 'Profile']], ['/vehicles', ['Vehicles']], ['/finances/wallet', ['Finances', 'Wallet']], ['/finances/payouts', ['Finances', 'Driver payouts']], ['/finances/debts', ['Finances', 'Driver debts']], ['/finances/vehicle-plans', ['Finances', 'Vehicle plans']], ['/finances/vehicle-savings', ['Finances', 'Vehicle savings']], ['/setup/vehicle-savings', ['Setup', 'Vehicle Savings Share']], ['/fleet/businesses', ['Fleet', 'Businesses']], ['/fleet', ['Fleet']],
  ['/finances/adjustments', ['Finances', 'Adjustments']], ['/finances/reconciliation', ['Finances', 'Reconciliation']], ['/activity', ['Activity Logs']], ['/team/roles', ['Team', 'Roles']], ['/team', ['Team', 'Members']],
];
export interface Me { name: string; role: string; email?: string; mustChangePassword?: boolean }

const roleLabel = (r?: string) => (r === 'admin' ? 'Admin' : r ? r.charAt(0).toUpperCase() + r.slice(1) : 'Staff');

function Soon({ icon, label, sub, collapsed }: { icon: IconName; label: string; sub?: boolean; collapsed?: boolean }) {
  return (
    <div className={'nav soon' + (sub ? ' sub' : '')} title={collapsed ? `${label} (coming soon)` : 'Coming soon'} aria-disabled="true">
      <Icon name={icon} size={sub ? 16 : 19} /><span>{label}</span>
    </div>
  );
}

export default function Layout({ toggleTheme }: { toggleTheme: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  // the alert feed carries safety details, so it starts only once we know who is signed in, and never for a look-only partner
  const notices = useNotifications(signedIn() && !!me && me.role !== 'partner');
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('side') === '1'; } catch { return false; } });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState(false);
  const [changing, setChanging] = useState(false);
  const confirm = useConfirm();
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => { get('/me').then(setMe).catch(() => undefined); }, []);
  useEffect(() => { setViewOnly(me?.role === 'partner'); return () => setViewOnly(false); }, [me?.role]);
  // awards waiting for approval, shown beside "Bonus Awards" in the menu (only those who can approve ask)
  const [pendingBonus, setPendingBonus] = useState(0);
  // trips that need staff (a quiet phone, a stopped car, a driver stuck at the destination, a held fare), beside Trip Reviews in the menu
  const [openReviews, setOpenReviews] = useState(0);
  useEffect(() => {
    if (me?.role !== 'support' && me?.role !== 'admin') return;
    const load = () => get('/admin/trip-reviews/count').then((s) => setOpenReviews(s?.open ?? 0)).catch(() => undefined);
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [me?.role, loc.pathname]);
  useEffect(() => {
    if (me?.role !== 'finance' && me?.role !== 'admin') return;
    const load = () => get('/admin/bonus/summary').then((s) => setPendingBonus(s?.pendingCount ?? 0)).catch(() => undefined);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [me?.role, loc.pathname]);
  const [, newMinute] = useState(0);
  useEffect(() => { const t = setInterval(() => newMinute((n) => n + 1), 60_000); return () => clearInterval(t); }, []); // the date in the header moves on at midnight
  // Finance staff have no dashboard: send them to the money overview.
  useEffect(() => { if (me?.role === 'finance' && loc.pathname === '/') nav('/finances/wallet', { replace: true }); if (me?.role === 'business' && loc.pathname === '/') nav('/fleet', { replace: true }); }, [me, loc.pathname, nav]);
  useEffect(() => { try { localStorage.setItem('side', collapsed ? '1' : '0'); } catch { /* not saved */ } }, [collapsed]);
  const trail = loc.pathname === '/' ? [] : (CRUMBS.find(([p]) => loc.pathname.startsWith(p))?.[1] ?? []);
  const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos', day: '2-digit', month: 'short', year: 'numeric' });
  const initials = (me?.name ?? 'S').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="shell">
      <aside className={'side' + (collapsed ? ' collapsed' : '')}>
        <div className="brand">
          <span className="logo" role="img" aria-label="9jaRide Pro">
            <img className="on-dark" src={logoOnDark} alt="" />
            <img className="on-light" src={logoOnLight} alt="" />
          </span>
          <span className="role">{me?.role === 'admin' ? 'SuperAdmin' : roleLabel(me?.role)}</span>
        </div>
        <nav className="menu">
          {NAV.map((g) => ({ ...g, items: g.items.filter((i) => shownTo(i, me?.role)) })).filter((g) => g.items.length > 0).map((g) => (
            <Fragment key={g.group}>
              <div className="nav-group">{g.group}</div>
              {g.items.map((i) => {
                if (i.children) {
                  const live = i.children.some((c) => c.to && loc.pathname.startsWith(c.to));
                  const expanded = open[i.label] ?? live;
                  return (
                    <div key={i.label}>
                      <button className={'nav' + (live ? ' on' : '')} onClick={() => (collapsed ? setCollapsed(false) : setOpen({ ...open, [i.label]: !expanded }))} aria-expanded={expanded} title={collapsed ? i.label : undefined}>
                        <Icon name={i.icon} size={19} /><span>{i.label}</span>
                        <span className="chev"><Icon name={expanded ? 'chevU' : 'chevD'} size={14} /></span>
                      </button>
                      {expanded && !collapsed && (
                        <div className="sub-nav">
                          {i.children.filter((c) => shownTo(c, me?.role)).map((c) => c.to
                            ? <NavLink key={c.label} to={c.to} className={({ isActive }) => 'nav sub' + (isActive ? ' on' : '')}><Icon name={c.icon} size={16} /><span>{c.label}</span>{c.badge === 'bonus' && pendingBonus > 0 && <span className="nav-count" aria-label={`${pendingBonus} waiting`}>{pendingBonus}</span>}</NavLink>
                            : <Soon key={c.label} icon={c.icon} label={c.label} sub />)}
                        </div>
                      )}
                    </div>
                  );
                }
                return i.to
                  ? <NavLink key={i.label} to={i.to} end={i.to === '/' || i.end} title={collapsed ? i.label : undefined} className={({ isActive }) => 'nav' + (isActive ? ' on' : '')}><Icon name={i.icon} size={19} /><span>{i.label}</span>{i.badge === 'reviews' && openReviews > 0 && <span className="nav-count" aria-label={`${openReviews} waiting`}>{openReviews}</span>}</NavLink>
                  : <Soon key={i.label} icon={i.icon} label={i.label} collapsed={collapsed} />;
              })}
            </Fragment>
          ))}
        </nav>
        <button className="collapse" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <Icon name={collapsed ? 'chevR' : 'chevL'} size={16} /><span>Collapse</span>
        </button>
      </aside>
      <div className="main">
        <header className="top">
          <nav className="crumbs" aria-label="Breadcrumb">
            <span className={trail.length ? '' : 'last'}>Dashboard</span>
            {trail.map((t, n) => <Fragment key={t}><span className="sep">/</span><span className={n === trail.length - 1 ? 'last' : ''}>{t}</span></Fragment>)}
          </nav>
          <div className="grow" />
          {(me?.role === 'support' || me?.role === 'admin') && <SosIndicator api={notices} />}
          <NotificationBell api={notices} />
          <button className="icon-btn" onClick={toggleTheme} aria-label="Switch light or dark"><Icon name="sun" /></button>
          <span className="vr" />
          <button className="user" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}>
            <span className="avatar">{initials}</span>
            <span className="who">{me?.name ?? 'Staff'}<span>{me ? me.role === 'admin' ? 'superadmin' : me.role : ''}</span></span>
            <Icon name="chevD" size={14} />
          </button>
          {menu && (
            <div className="menu-pop" role="menu" onMouseLeave={() => setMenu(false)}>
              <button role="menuitem" onClick={() => { setMenu(false); setChanging(true); }}><Icon name="shield" size={16} /> Change password</button>
              <button role="menuitem" onClick={() => { setMenu(false); confirm.ask({ title: 'Sign out?', text: 'You will need your email and password to get back in.', confirm: 'Yes, sign out' }, async () => { await logout(); nav('/login'); }); }}><Icon name="out" size={16} /> Sign out</button>
            </div>
          )}
        </header>
        {/* Someone invited with a one-time password must choose their own before anything else. The server refuses every other request until they do, so the page is held
            back until then: opened behind the dialog it would load into an error that stays on screen after the password is changed. */}
        <main className="page">{me?.role === 'partner' && !me.mustChangePassword && <div className="banner">View only: you can see everything an administrator sees, but you cannot change anything.</div>}{me?.mustChangePassword ? null : <Outlet context={{ me, today }} />}</main>
        <NotificationStack api={notices} />
      </div>
      {confirm.node}
      {me && (changing || me.mustChangePassword) && me.email && <ChangePassword email={me.email} forced={me.mustChangePassword && !changing} onClose={() => setChanging(false)} onDone={() => { setChanging(false); get('/me').then(setMe); }} />}
    </div>
  );
}
