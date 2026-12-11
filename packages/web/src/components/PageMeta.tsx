import { useSession } from '../auth-context'

/** The "Role" and "Today" values shown at the right of every page hero (HR2's hero meta). */
export function useHeroMeta() {
  const session = useSession()
  return {
    role: session.user.role === 'admin' ? 'Admin' : 'Member · editor',
    today: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
  }
}

/** Role and date block for the page heading of the non-HR pages, styled like HR2's `.hr-meta`. */
export function PageMeta() {
  const { role, today } = useHeroMeta()
  return (
    <div className="page-heading-meta">
      <div><span>Role</span><strong>{role}</strong></div>
      <div><span>Today</span><strong>{today}</strong></div>
    </div>
  )
}
