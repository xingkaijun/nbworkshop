import { Activity, CalendarCheck, CalendarCog, CalendarDays, ClipboardList, DollarSign, FileText, LogOut, Ship, ShieldCheck, Users } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { useApp } from '../board/state/AppContext'
import { clearSnapshots } from '../board/utils/snapshots'
import { useSession } from '../auth-context'

const NAV = [
  { to: '/board', label: 'Board', icon: ClipboardList },
  { to: '/ships', label: 'Ships', icon: Ship },
  // HR pages, ported from HR2. Alumni are reached from Directory.
  { to: '/directory', label: 'Directory', icon: Users, also: ['/alumni'] },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/hr-calendar', label: 'Holidays', icon: CalendarCog },
  { to: '/yearly', label: 'Yearly', icon: CalendarDays },
  { to: '/contracts', label: 'Contracts', icon: FileText, adminOnly: true },
  { to: '/payroll', label: 'Payroll', icon: DollarSign, adminOnly: true },
  { to: '/activity', label: 'Activity', icon: Activity },
]

/** Green glass banner with the PG logo and the main navigation, like nbins; the page sits below it. */
export function Layout() {
  const session = useSession()
  const { save } = useApp()
  const { pathname } = useLocation()

  const logout = () => {
    const unsaved = save.state === 'pending' || save.state === 'saving' || save.state === 'conflict' || save.state === 'error'
    if (!window.confirm(unsaved ? 'Some board changes are not saved yet. Sign out anyway?' : 'Sign out?')) return
    const target = new URL(session.logoutUrl, location.origin)
    if (target.protocol !== 'https:' && target.origin !== location.origin) return
    // 确认退出并校验地址安全后，先清除本地看板快照再跳转登出页
    clearSnapshots()
    window.location.assign(target.href)
  }

  return (
    <div className="shell">
      <header className="nbw-banner">
        <Link className="nbw-brand" to="/board" aria-label="NB Workbench home">
          <span className="nbw-logo"><img src="/pg-logo.jpg" alt="PG" /></span>
          <span className="nbw-brand-text">
            <span className="nbw-brand-title">NB<span>Workbench</span></span>
            <span className="nbw-brand-sub">Newbuilding site teams</span>
          </span>
        </Link>
        <nav className="nbw-nav" aria-label="Main navigation">
          {NAV.filter((item) => !item.adminOnly || session.user.role === 'admin').map(({ to, label, icon: Icon, also }) => (
            <NavLink key={to} to={to} title={label} aria-label={label} className={({ isActive }) => (isActive || also?.some((p) => pathname.startsWith(p)) ? 'is-active' : '')}>
              <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="nbw-tools">
          <span className="nbw-chip" title={session.user.name}>
            <ShieldCheck size={14} aria-hidden="true" />
            <span>{session.user.name} · {session.user.role === 'admin' ? 'Admin' : 'Member'}</span>
          </span>
          <button type="button" className="nbw-chip" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={14} /></button>
        </div>
      </header>
      <main className="nbw-main"><Outlet /></main>
      <footer className="nbw-footer"><span>PG Shipmanagement · NB Workbench {__APP_VERSION__}</span><em>newbuilding site team planning</em></footer>
    </div>
  )
}
