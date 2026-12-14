import { useEffect, useId, useRef, useState } from 'react'
import { Activity, CalendarCheck, CalendarCog, CalendarDays, ChevronDown, ClipboardList, DollarSign, FileText, LogOut, Ship, Users } from 'lucide-react'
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
  const [accountOpen, setAccountOpen] = useState(false)
  const accountRef = useRef<HTMLDivElement>(null)
  const accountButtonRef = useRef<HTMLButtonElement>(null)
  const accountMenuId = useId()

  // Close the account menu on a click outside, on Escape and on navigation.
  useEffect(() => {
    if (!accountOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAccountOpen(false)
      accountButtonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [accountOpen])
  useEffect(() => setAccountOpen(false), [pathname])

  const name = session.user.name
  const role = session.user.role === 'admin' ? 'Admin' : 'Member'

  const logout = () => {
    setAccountOpen(false)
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
            <span className="nbw-brand-sub">Technical Intelligence System</span>
          </span>
        </Link>
        <nav className="nbw-nav" aria-label="Main navigation">
          {NAV.filter((item) => !item.adminOnly || session.user.role === 'admin').map(({ to, label, icon: Icon, also }) => (
            <NavLink key={to} to={to} title={label} className={({ isActive }) => (isActive || also?.some((p) => pathname.startsWith(p)) ? 'is-active' : '')}>
              <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="nbw-tools">
          <div
            ref={accountRef}
            className="nbw-account"
            onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setAccountOpen(false) }}
          >
            <button
              ref={accountButtonRef}
              type="button"
              className="nbw-account-chip"
              aria-label={`Account: ${name} · ${role}`}
              aria-controls={accountMenuId}
              aria-expanded={accountOpen}
              title={`${name} · ${role}`}
              onClick={() => setAccountOpen((open) => !open)}
            >
              <span className="nbw-avatar" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>
              <span className="nbw-account-name">{name}</span>
              <ChevronDown size={14} strokeWidth={2.4} aria-hidden="true" />
            </button>
            <div id={accountMenuId} className="nbw-account-menu" hidden={!accountOpen}>
              <div className="nbw-account-menu-head">
                <strong>{name}</strong>
                <span>{role}</span>
              </div>
              <button type="button" className="nbw-account-menu-item" onClick={logout}>
                <LogOut size={15} strokeWidth={2.2} aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      </header>
      <main className="nbw-main"><Outlet /></main>
      <footer className="nbw-footer"><span>PG Shipmanagement · NB Workbench {__APP_VERSION__}</span><em>newbuilding site team planning</em></footer>
    </div>
  )
}
