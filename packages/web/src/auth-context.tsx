import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, setPrincipal, type Session } from './api'

const AuthContext = createContext<Session | null>(null)

export const useSession = (): Session => {
  const session = useContext(AuthContext)
  if (!session) throw new Error('useSession must be used inside AuthGate.')
  return session
}

/** Loads the signed-in user once; nginx has already checked the sign-in, this tells the page who it is and what role they have. */
export const AuthGate = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<{ session?: Session; error?: string }>({})
  useEffect(() => {
    const ctrl = new AbortController()
    api
      .session(ctrl.signal)
      .then((session) => {
        setPrincipal(session.user.id)
        setState({ session })
      })
      .catch((error) => {
        if (!ctrl.signal.aborted) setState({ error: error instanceof Error ? error.message : 'Could not load your session.' })
      })
    return () => ctrl.abort()
  }, [])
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
  return <AuthContext.Provider value={state.session}>{children}</AuthContext.Provider>
}
