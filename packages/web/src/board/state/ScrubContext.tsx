import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type { ISODate } from '../types'

// Red reference line date: null means it sits on "today"; after dragging it holds the dragged-to date.
interface ScrubState {
  scrubDate: ISODate | null
  setScrubDate: (date: ISODate) => void
  resetScrub: () => void
}

const ScrubContext = createContext<ScrubState | null>(null)

export const ScrubProvider = ({ children }: { children: ReactNode }) => {
  const [scrubDate, setScrubDate] = useState<ISODate | null>(null)
  const set = useCallback((date: ISODate) => setScrubDate(date), [])
  const reset = useCallback(() => setScrubDate(null), [])
  const value = useMemo(() => ({ scrubDate, setScrubDate: set, resetScrub: reset }), [scrubDate, set, reset])
  return <ScrubContext.Provider value={value}>{children}</ScrubContext.Provider>
}

export const useScrub = (): ScrubState => {
  const context = useContext(ScrubContext)
  if (!context) throw new Error('useScrub must be used within ScrubProvider.')
  return context
}
