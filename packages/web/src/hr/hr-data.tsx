import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ADMIN_KINDS, MEMBER_KINDS, type EmployeeRow, type Holiday, type RecordKind, type WorkingDay } from '@nbw/shared'
import { api, ApiError, type EmployeeRecords } from '../api'
import { useSession } from '../auth-context'
import { useEmployees } from '../employees-context'
import type { Employee } from './types'

/** HR2 field name ↔ record kind on the server. */
export const KIND_FIELDS: Array<[RecordKind, keyof Employee]> = [
  ['contract', 'contracts'],
  ['leave', 'leaves'],
  ['overtime', 'overtime'],
  ['projectHistory', 'projectHistory'],
  ['remark', 'remarks'],
  ['salary', 'salaryHistory'],
  ['evaluation', 'evaluations'],
]

const CORE_KEYS = [
  'fullName', 'photoUrl', 'phone', 'email', 'personalEmail', 'birthday', 'address', 'doorCardNumber', 'idNumber', 'passport',
  'annualLeaveEntitlement', 'projectId', 'department', 'position', 'status', 'joiningDate', 'resignationDate', 'employmentBreaks', 'resumeUrl',
] as const

export const coreOf = (e: Partial<Employee>): Partial<EmployeeRow> => Object.fromEntries(CORE_KEYS.map((k) => [k, e[k]])) as Partial<EmployeeRow>

export const compose = (row: EmployeeRow, records: EmployeeRecords = {}): Employee => ({
  ...row,
  contracts: records.contract ?? [],
  leaves: records.leave ?? [],
  overtime: records.overtime ?? [],
  projectHistory: records.projectHistory ?? [],
  remarks: records.remark ?? [],
  salaryHistory: records.salary ?? [],
  evaluations: records.evaluation ?? [],
})

interface HrValue {
  employees: Employee[]
  holidays: Holiday[]
  workingDays: WorkingDay[]
  loading: boolean
  error: string
  saving: boolean
  /** Last save problem, shown above the page like HR2's storage message. */
  message: string
  clearMessage: () => void
  reload: () => void
  /** Saves what changed between the stored employee and `next` (profile, then each changed record list). */
  saveEmployee: (next: Employee) => Promise<Employee>
  createEmployee: (draft: Partial<Employee>) => Promise<Employee>
  deleteEmployee: (id: string) => Promise<void>
  saveCalendar: (holidays: Holiday[], workingDays: WorkingDay[]) => Promise<void>
}

/** The provider also carries `ensure`, which starts the lazy load; pages only see HrValue. */
const HrContext = createContext<(HrValue & { ensure: () => void }) | null>(null)

/** HR data for the pages ported from HR2. Loads on first use, then stays for the session. */
export function useHr(): HrValue {
  const value = useContext(HrContext)
  if (!value) throw new Error('useHr must be used inside HrProvider.')
  const { ensure } = value
  useEffect(() => ensure(), [ensure])
  return value
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.')

export function HrProvider({ children }: { children: ReactNode }) {
  const session = useSession()
  const isAdmin = session.user.role === 'admin'
  const { employees: rows, loading: rowsLoading, error: rowsError, put, reload: reloadRows } = useEmployees()
  const [records, setRecords] = useState<Record<string, EmployeeRecords>>({})
  const [calendar, setCalendar] = useState<{ holidays: Holiday[]; workingDays: WorkingDay[]; revision: number }>({ holidays: [], workingDays: [], revision: -1 })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState(0)
  const wanted = useRef(false)
  const [want, setWant] = useState(false)

  const ensure = useCallback(() => {
    if (wanted.current) return
    wanted.current = true
    setLoading(true)
    setWant(true)
  }, [])

  useEffect(() => {
    if (!want) return
    const ctrl = new AbortController()
    Promise.all([api.hrRecords(ctrl.signal), api.calendar(ctrl.signal), isAdmin ? api.hrAdminRecords(ctrl.signal) : Promise.resolve({})])
      .then(([member, cal, admin]) => {
        const merged: Record<string, EmployeeRecords> = {}
        for (const [id, r] of Object.entries(member)) merged[id] = { ...r, ...((admin as Record<string, EmployeeRecords>)[id] ?? {}) }
        setRecords(merged)
        setCalendar(cal)
        setError('')
        setLoading(false)
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return
        setError(e instanceof Error ? e.message : 'Could not load HR records.')
        setLoading(false)
      })
    return () => ctrl.abort()
  }, [want, attempt, isAdmin])

  const employees = useMemo(() => rows.map((row) => compose(row, records[row.id])), [rows, records])
  // Saves read the latest list through a ref, so a save started from an older render still diffs against the server copy.
  const byId = useRef(new Map<string, Employee>())
  useLayoutEffect(() => {
    byId.current = new Map(employees.map((e) => [e.id, e]))
  }, [employees])

  const reload = useCallback(() => {
    reloadRows()
    if (wanted.current) setLoading(true)
    setAttempt((n) => n + 1)
  }, [reloadRows])

  /** After a version conflict: fetch the latest copy of this employee so the page shows what is on the server. */
  const refreshOne = useCallback(
    async (id: string) => {
      try {
        const fresh = await api.employee(id)
        put(fresh.employee)
        setRecords((all) => ({ ...all, [id]: fresh.records }))
      } catch {
        /* The message about the conflict is already shown. */
      }
    },
    [put],
  )

  const run = useCallback(async <T,>(id: string | null, work: () => Promise<T>): Promise<T> => {
    setSaving(true)
    setMessage('')
    try {
      return await work()
    } catch (e) {
      setMessage(messageOf(e))
      if (id && e instanceof ApiError && e.status === 409) void refreshOne(id)
      throw e
    } finally {
      setSaving(false)
    }
  }, [refreshOne])

  const saveEmployee = useCallback(
    (next: Employee) =>
      run(next.id, async () => {
        const current = byId.current.get(next.id)
        if (!current) throw new Error('This employee no longer exists.')
        let row: EmployeeRow = current
        let latest: EmployeeRecords | undefined
        const core = coreOf(next)
        if (JSON.stringify(core) !== JSON.stringify(coreOf(current))) {
          row = await api.updateEmployee(next.id, row.version, core)
          put(row)
        }
        const kinds = KIND_FIELDS.filter(([kind]) => (MEMBER_KINDS as readonly string[]).includes(kind) || (isAdmin && (ADMIN_KINDS as readonly string[]).includes(kind)))
        for (const [kind, field] of kinds) {
          if (JSON.stringify(next[field]) === JSON.stringify(current[field])) continue
          const result = await api.replaceRecords(next.id, kind, row.version, next[field] as never)
          row = result.employee
          latest = result.records
          put(row)
          setRecords((all) => ({ ...all, [next.id]: { ...all[next.id], ...result.records } }))
        }
        return compose(row, latest ?? records[next.id])
      }),
    [run, put, isAdmin, records],
  )

  const createEmployee = useCallback(
    (draft: Partial<Employee>) =>
      run(null, async () => {
        const row = await api.createEmployee(coreOf(draft))
        put(row)
        const empty = Object.fromEntries(MEMBER_KINDS.map((k) => [k, []]))
        setRecords((all) => ({ ...all, [row.id]: empty }))
        return compose(row, empty)
      }),
    [run, put],
  )

  const deleteEmployee = useCallback(
    (id: string) =>
      run(id, async () => {
        const current = byId.current.get(id)
        if (!current) return
        await api.deleteEmployee(id, current.version)
        reloadRows()
        setRecords((all) => {
          const rest = { ...all }
          delete rest[id]
          return rest
        })
      }),
    [run, reloadRows],
  )

  const saveCalendar = useCallback(
    (holidays: Holiday[], workingDays: WorkingDay[]) =>
      run(null, async () => {
        try {
          setCalendar(await api.saveCalendar(calendar.revision, holidays, workingDays))
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) {
            setLoading(true)
            setAttempt((n) => n + 1)
          }
          throw e
        }
      }),
    [run, calendar.revision],
  )

  const value = useMemo(
    () => ({
      employees,
      holidays: calendar.holidays,
      workingDays: calendar.workingDays,
      loading: rowsLoading || loading,
      error: rowsError || error,
      saving,
      message,
      clearMessage: () => setMessage(''),
      reload,
      saveEmployee,
      createEmployee,
      deleteEmployee,
      saveCalendar,
      ensure,
    }),
    [employees, calendar, rowsLoading, loading, error, rowsError, saving, message, reload, saveEmployee, createEmployee, deleteEmployee, saveCalendar, ensure],
  )
  return <HrContext.Provider value={value}>{children}</HrContext.Provider>
}
