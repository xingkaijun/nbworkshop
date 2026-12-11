import { Activity, ClipboardList, LogOut, Ship, ShieldCheck, Users } from 'lucide-react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useApp } from '../board/state/AppContext'
import { clearSnapshots } from '../board/utils/snapshots'
import { useSession } from '../auth-context'

const NAV = [
  { to: '/board', label: 'Board', icon: ClipboardList },
  { to: '/ships', label: 'Ships', icon: Ship },
  { to: '/directory', label: 'Directory', icon: Users },
  { to: '/activity', label: 'Activity', icon: Activity },
]

/** Green glass banner with the PG logo and the main navigation, like nbins; the page sits below it. */
export function Layout() {
  const session = useSession()
  const { save } = useApp()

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
        <Link className="nbw-brand" to="/board" aria-label="NB Workshop home">
          <span className="nbw-logo"><img src="/pg-logo.jpg" alt="PG" /></span>
          <span className="nbw-brand-text">
            <span className="nbw-brand-title">NB<span>Workshop</span></span>
            <span className="nbw-brand-sub">Newbuilding site teams</span>
          </span>
        </Link>
        <nav className="nbw-nav" aria-label="Main navigation">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'is-active' : '')}>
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
      <footer className="nbw-footer"><span>PG Shipmanagement · NB Workshop {__APP_VERSION__}</span><em>newbuilding site team planning</em></footer>
    </div>
  )
}
