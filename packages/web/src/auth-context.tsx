import { createContext, useContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, setPrincipal, type Session } from './api'

const AuthContext = createContext<Session | null>(null)

export const useSession = (): Session => {
  const session = useContext(AuthContext)
  if (!session) throw new Error('useSession must be used inside AuthGate.')
  return session
}

/** Recheck an admin tab before exposing cached HR data after a switch of account or role. */
export const AuthGate = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<{ session?: Session; error?: string }>({})
  const [access, setAccess] = useState<'open' | 'checking' | 'retry'>('open')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    api
      .session(ctrl.signal)
      .then((session) => {
        if (ctrl.signal.aborted) return
        setPrincipal(session.user.id)
        setState({ session })
      })
      .catch((error) => {
        if (!ctrl.signal.aborted) setState({ error: error instanceof Error ? error.message : 'Could not load your session.' })
      })
    return () => ctrl.abort()
  }, [])
  const session = state.session
  const check = useCallback(async () => {
    if (session?.user.role !== 'admin') return
    pending.current?.abort()
    setAccess('checking')
    if (document.hidden) return
    const ctrl = new AbortController()
    pending.current = ctrl
    try {
      const next = await api.session(ctrl.signal)
      if (ctrl.signal.aborted) return
      if (next.user.id !== session.user.id || next.user.role !== 'admin' || !next.canSeeSalary) {
        setState({ error: 'Your access changed. Reload the page to continue.' })
        return
      }
      setAccess('open')
    } catch (error) {
      if (ctrl.signal.aborted) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setState({ error: error.message })
      } else {
        // Keep unsaved work covered until the connection recovers and access is verified.
        setAccess('retry')
      }
    }
  }, [session])
  useEffect(() => {
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      pending.current?.abort()
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [check])
  if (state.error) {
    return (
      <div className="nbw-center" role="alert">
        <h1>Can’t open NB Workbench</h1>
        <p>{state.error}</p>
        <button className="button primary" type="button" onClick={() => location.reload()}>Try again</button>
      </div>
    )
  }
  if (!state.session) return <div className="nbw-center" role="status">Checking your access…</div>
  return (
    <AuthContext.Provider value={state.session}>
      {access !== 'open' && <div className="nbw-center" role="status">
        {access === 'retry' ? <button className="button" onClick={check}>Retry access check</button> : 'Checking your access…'}
      </div>}
      <div hidden={access !== 'open'}>{children}</div>
    </AuthContext.Provider>
  )
}
