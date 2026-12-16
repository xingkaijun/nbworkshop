import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ADMIN_KINDS, MEMBER_KINDS, type AccountDisableOutcome, type AccountProvision, type EmployeeRow, type Holiday, type RecordKind, type WorkingDay } from '@nbw/shared'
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

/**
 * What happened to a sign-in account after a save, shown above the page until dismissed. Never holds a temporary
 * password: that is shown once by the page that created the account, and kept nowhere else.
 */
export type AccountNotice =
  | { employeeId: string; fullName: string; email: string; kind: 'provision'; result: Exclude<AccountProvision, { status: 'created' }> }
  | { employeeId: string; fullName: string; email: string; kind: 'disable'; result: AccountDisableOutcome }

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
  /** Creates the employee; the server then tries to create the sign-in account (see `account`). */
  createEmployee: (draft: Partial<Employee>) => Promise<{ employee: Employee; account: AccountProvision }>
  /** Creates a sign-in account for an employee without one. */
  createAccount: (id: string) => Promise<AccountProvision>
  /** Tries again to ask admins to disable (or no longer disable) the employee's sign-in account. */
  retryDisableRequest: (id: string) => Promise<AccountDisableOutcome>
  accountNotice: AccountNotice | null
  showAccountNotice: (notice: AccountNotice | null) => void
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
  const [accountNotice, setAccountNotice] = useState<AccountNotice | null>(null)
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
        let row = current as EmployeeRow
        let latest: EmployeeRecords | undefined
        const core = coreOf(next)
        if (JSON.stringify(core) !== JSON.stringify(coreOf(current))) {
          const result = await api.updateEmployee(next.id, row.version, core)
          row = result.employee
          put(row)
          // Resigned or re-employed: say what happened to the sign-in account (nothing to say when the feature is off
          // and the person came back).
          const account = result.account
          if (account && !(account.status === 'disabled' && account.action === 'withdraw'))
            setAccountNotice({ employeeId: row.id, fullName: row.fullName, email: row.email, kind: 'disable', result: account })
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
        const { employee: row, account } = await api.createEmployee(coreOf(draft))
        put(row)
        const empty = Object.fromEntries(MEMBER_KINDS.map((k) => [k, []]))
        setRecords((all) => ({ ...all, [row.id]: empty }))
        // Nothing to say about an employee created as Resigned: they do not get an account.
        if (account.status !== 'created' && account.status !== 'skipped')
          setAccountNotice({ employeeId: row.id, fullName: row.fullName, email: row.email, kind: 'provision', result: account })
        return { employee: compose(row, empty), account }
      }),
    [run, put],
  )

  const createAccount = useCallback(
    (id: string) =>
      run(id, async () => {
        const { employee: row, account } = await api.createAccount(id)
        put(row)
        setAccountNotice(account.status === 'created' ? null : { employeeId: row.id, fullName: row.fullName, email: row.email, kind: 'provision', result: account })
        return account
      }),
    [run, put],
  )

  const retryDisableRequest = useCallback(
    (id: string) =>
      run(id, async () => {
        const { employee: row, account } = await api.retryDisableRequest(id)
        put(row)
        setAccountNotice({ employeeId: row.id, fullName: row.fullName, email: row.email, kind: 'disable', result: account })
        return account
      }),
    [run, put],
  )

  const deleteEmployee = useCallback(
    (id: string) =>
      run(id, async () => {
        const current = byId.current.get(id)
        if (!current) return
        const { account } = await api.deleteEmployee(id, current.version)
        // A linked account: say whether admins were asked to disable it (and what to do by hand when not).
        if (account && account.status !== 'not_linked')
          setAccountNotice({ employeeId: id, fullName: current.fullName, email: current.email, kind: 'disable', result: account })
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
      createAccount,
      retryDisableRequest,
      accountNotice,
      showAccountNotice: setAccountNotice,
      deleteEmployee,
      saveCalendar,
      ensure,
    }),
    [employees, calendar, rowsLoading, loading, error, rowsError, saving, message, reload, saveEmployee, createEmployee, createAccount, retryDisableRequest, accountNotice, deleteEmployee, saveCalendar, ensure],
  )
  return <HrContext.Provider value={value}>{children}</HrContext.Provider>
}
