import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { EmployeeRow } from '@nbw/shared'
import { api } from './api'

interface EmployeesValue {
  employees: EmployeeRow[]
  loading: boolean
  error: string
  reload: () => void
  /** Puts a saved employee (created or updated) into the list without another round trip. */
  put: (employee: EmployeeRow) => void
}

const EmployeesContext = createContext<EmployeesValue | null>(null)

export const useEmployees = (): EmployeesValue => {
  const value = useContext(EmployeesContext)
  if (!value) throw new Error('useEmployees must be used inside EmployeesProvider.')
  return value
}

export const EmployeesProvider = ({ children }: { children: ReactNode }) => {
  const [employees, setEmployees] = useState<EmployeeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    api
      .employees(ctrl.signal)
      .then((list) => {
        setEmployees(list)
        setError('')
        setLoading(false)
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return
        setError(e instanceof Error ? e.message : 'Could not load employees.')
        setLoading(false)
      })
    return () => ctrl.abort()
  }, [attempt])

  const reload = useCallback(() => {
    setLoading(true)
    setAttempt((n) => n + 1)
  }, [])
  const put = useCallback((employee: EmployeeRow) => {
    setEmployees((list) => {
      const rest = list.filter((e) => e.id !== employee.id)
      return [...rest, employee].sort((a, b) => a.fullName.localeCompare(b.fullName))
    })
  }, [])

  const value = useMemo(() => ({ employees, loading, error, reload, put }), [employees, loading, error, reload, put])
  return <EmployeesContext.Provider value={value}>{children}</EmployeesContext.Provider>
}
