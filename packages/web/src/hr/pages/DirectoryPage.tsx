// The people directory, ported from HR2 App.tsx (overview KPIs, project tiles, people cards or table, the employee
// dossier drawer and the new-employee form). HR2's "active" and "resigned" (Alumni) views are /directory and /alumni;
// /directory/:id and /alumni/:id open an employee's drawer, so a link opens the same person.
import React, { useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertCircle, ArrowRight, Download, FolderOpen, LayoutGrid, List, Plus, Printer, Search, UserMinus, Users, X } from 'lucide-react'
import { annualLeaveBalance, reactivateEmployee, toLocalDateString as toLocalDate } from '@nbw/shared'
import { useSession } from '../../auth-context'
import { AccountNoticeBanner, AccountSection, TempPasswordDialog } from '../components/AccountPanel'
import { EmployeeDetail } from '../components/EmployeeDetail'
import { employeeFileService } from '../components/EmployeeFiles'
import { HrPage, SaveBanner } from '../components/HrPage'
import { useHr } from '../hr-data'
import { DEPARTMENT_OPTIONS, EmployeeStatus, POSITION_OPTIONS, Role, type Employee } from '../types'
import { downloadBlob } from '../utils/download'

const EMPTY_DRAFT: Partial<Employee> = {
  department: 'Hull',
  position: 'Supervisor',
  status: EmployeeStatus.ACTIVE,
  annualLeaveEntitlement: 12,
}
const latestContract = (employee: Employee) =>
  employee.contracts.reduce<Employee['contracts'][number] | undefined>((last, current) => (!last || current.endDate > last.endDate ? current : last), undefined)
const lastEvaluation = (employee: Employee) => (employee.evaluations.length ? [...employee.evaluations].sort((a, b) => b.year - a.year)[0] : undefined)
const localPhoto = (url: string) => {
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\') || /[\r\n\t]/.test(url)) return undefined
  const parsed = new URL(url, location.href)
  return parsed.origin === location.origin ? parsed.href : undefined
}
const initials = (name: string) => name.trim().split(/\s+/).map((part) => Array.from(part)[0]).slice(0, 2).join('')

export default function DirectoryPage({ view }: { view: 'active' | 'resigned' }) {
  const currentView = view
  const session = useSession()
  const isAdmin = session.user.role === 'admin'
  const currentUserRole = isAdmin ? Role.ADMIN : Role.OPERATOR
  const hr = useHr()
  const { employees, holidays, workingDays } = hr
  const canEdit = !hr.saving
  const { id } = useParams()
  const navigate = useNavigate()
  const base = currentView === 'active' ? '/directory' : '/alumni'
  const selectedEmployee = id ? employees.find((e) => e.id === id) ?? null : null
  const setSelectedEmployee = (e: Employee | null) => navigate(e ? `${e.status === EmployeeStatus.RESIGNED ? '/alumni' : '/directory'}/${encodeURIComponent(e.id)}` : base)
  const [searchQuery, setSearchQuery] = useState('')
  const [department, setDepartment] = useState('all')
  const [directoryMode, setDirectoryMode] = useState<'cards' | 'table'>('cards')
  const [showAddEmployeeModal, setShowAddEmployeeModal] = useState(false)
  const [newEmployee, setNewEmployee] = useState<Partial<Employee>>(EMPTY_DRAFT)
  const [, setDetailDirty] = useState(false)
  // A just-created account: the temporary password lives here until the dialog is closed, and nowhere else.
  const [createdAccount, setCreatedAccount] = useState<{ fullName: string; username: string; tempPassword: string; linkSaved: boolean } | null>(null)
  // Set synchronously on click, so a double click cannot send a second request before the page re-renders.
  const inFlight = useRef(false)
  const once = <T,>(work: () => Promise<T>): Promise<T> | undefined => {
    if (inFlight.current) return undefined
    inFlight.current = true
    return work().finally(() => {
      inFlight.current = false
    })
  }
  const toLocalDateString = toLocalDate
  const addFormDirty = showAddEmployeeModal && JSON.stringify(newEmployee) !== JSON.stringify(EMPTY_DRAFT)
  const departments = useMemo(() => [...new Set([...DEPARTMENT_OPTIONS, ...employees.map((e) => e.department)])].sort(), [employees])

  const projectStats = useMemo(() => {
    const stats: Record<string, number> = Object.create(null)
    employees.forEach((e) => {
      if (e.status === EmployeeStatus.ACTIVE) {
        const proj = e.projectId || 'Unassigned'
        stats[proj] = (stats[proj] || 0) + 1
      }
    })
    return stats
  }, [employees])

  const alerts = useMemo(() => {
    const today = toLocalDate()
    const year = Number(today.slice(0, 4))
    const dayDiff = (first: string, last: string) => (Date.parse(last) - Date.parse(first)) / 86400000
    const upcomingBirthdays: Employee[] = []
    const expiringContracts: Employee[] = []
    const expiredContracts: Employee[] = []
    employees.forEach((emp) => {
      if (emp.status !== EmployeeStatus.ACTIVE) return
      if (emp.birthday) {
        const suffix = emp.birthday.slice(4)
        const occurrence = (targetYear: number) =>
          suffix === '-02-29' && new Date(Date.UTC(targetYear, 1, 29)).getUTCMonth() !== 1 ? `${targetYear}-02-28` : `${targetYear}${suffix}`
        let next = occurrence(year)
        if (next < today) next = occurrence(year + 1)
        if (dayDiff(today, next) <= 30) upcomingBirthdays.push(emp)
      }
      const latest = latestContract(emp)
      if (latest) {
        const remaining = dayDiff(today, latest.endDate)
        if (remaining < 0) expiredContracts.push(emp)
        else if (remaining <= 60) expiringContracts.push(emp)
      }
    })
    return { upcomingBirthdays, expiringContracts, expiredContracts }
  }, [employees])

  const leaveYear = new Date().getFullYear()
  const leaveBalances = useMemo(
    () => new Map(employees.map((emp) => [emp.id, annualLeaveBalance(emp, leaveYear, holidays, workingDays)] as const)),
    [employees, holidays, workingDays, leaveYear],
  )
  const getLeaveBalance = (emp: Employee) => leaveBalances.get(emp.id) ?? emp.annualLeaveEntitlement ?? 12

  const filteredEmployees = employees.filter((emp) => {
    const q = searchQuery.trim().toLowerCase()
    const matchesSearch =
      emp.fullName.toLowerCase().includes(q) ||
      (emp.employeeNumber || emp.id).toLowerCase().includes(q) ||
      emp.position.toLowerCase().includes(q) ||
      emp.department.toLowerCase().includes(q) ||
      emp.projectId.toLowerCase().includes(q)
    if (department !== 'all' && emp.department !== department) return false
    if (currentView === 'active') return emp.status === EmployeeStatus.ACTIVE && matchesSearch
    if (currentView === 'resigned') return emp.status === EmployeeStatus.RESIGNED && matchesSearch
    return false
  })

  const save = (next: Employee) => hr.saveEmployee(next).then(() => true, () => false)

  const handleExportCSV = () => {
    const headers = ['ID', 'Full Name', 'Department', 'Position', 'Email', 'Phone', 'Project', 'Status', 'Birth Date', 'Employee Number']
    const rows = filteredEmployees.map((emp) => [emp.id, emp.fullName, emp.department, emp.position, emp.email, emp.phone, emp.projectId, emp.status, emp.birthday, emp.employeeNumber || emp.id])
    const cell = (raw: string) => {
      const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw
      return '"' + safe.replaceAll('"', '""') + '"'
    }
    const csv = '\uFEFF' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `employees_export_${toLocalDateString()}.csv`)
  }

  const resetAddEmployee = () => {
    setShowAddEmployeeModal(false)
    setNewEmployee(EMPTY_DRAFT)
  }
  const closeAddEmployee = () => {
    if (!addFormDirty || window.confirm('Discard the unsubmitted employee form?')) resetAddEmployee()
  }

  const handleAddNewEmployee = () => {
    if (!canEdit || inFlight.current) return
    const fullName = newEmployee.fullName?.trim() || ''
    let emailToSave = newEmployee.email?.trim() || ''
    if (emailToSave && !emailToSave.includes('@')) emailToSave += '@pgnewbuilding.com'
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailToSave)) {
      alert('Enter a name and a valid email address.')
      return
    }
    void once(() =>
      hr.createEmployee({
        ...newEmployee,
        fullName,
        email: emailToSave,
        photoUrl: '',
        projectId: newEmployee.projectId || 'Unassigned',
        joiningDate: newEmployee.joiningDate || toLocalDateString(),
      }),
    )?.then(({ employee: created, account }) => {
      setSearchQuery('')
      resetAddEmployee()
      setSelectedEmployee(created)
      if (account.status === 'created')
        setCreatedAccount({ fullName: created.fullName, username: account.username, tempPassword: account.tempPassword, linkSaved: account.linkSaved })
    }, () => undefined)
  }

  const handleCreateAccount = (employee: Employee) => {
    void once(() => hr.createAccount(employee.id))?.then((account) => {
      if (account.status === 'created')
        setCreatedAccount({ fullName: employee.fullName, username: account.username, tempPassword: account.tempPassword, linkSaved: account.linkSaved })
    }, () => undefined)
  }
  const handleRetryDisable = (empId: string) => void hr.retryDisableRequest(empId).catch(() => undefined)
  const notice = hr.accountNotice

  const handleResignEmployee = (empId: string, resignationDate: string = toLocalDateString()) => {
    const existing = employees.find((e) => e.id === empId)
    if (!existing) return
    void hr.saveEmployee({ ...existing, status: EmployeeStatus.RESIGNED, resignationDate }).then(() => {
      navigate('/alumni') // HR2 switches to the Resigned view so the result is visible
      alert('Employee marked as Resigned.')
    }, () => undefined)
  }

  const handleReactivateEmployee = (empId: string, returnDate?: string) => {
    const existing = employees.find((e) => e.id === empId)
    if (!existing) throw Error('Employee no longer exists.')
    const updated = reactivateEmployee(existing, returnDate)
    void hr.saveEmployee(updated).then(() => navigate('/directory'), () => undefined)
  }

  const handleDeleteEmployee = (empId: string) => {
    void hr.deleteEmployee(empId).then(() => navigate(base), () => undefined)
  }


  return (
    <HrPage
      view={currentView}
      banner={
        <>
          <SaveBanner saving={hr.saving} message={hr.message} onDismiss={hr.clearMessage} />
          {notice && (
            <AccountNoticeBanner notice={notice} busy={hr.saving} domains={session.accountEmailDomains} onRetry={() => handleRetryDisable(notice.employeeId)} onDismiss={() => hr.showAccountNotice(null)} />
          )}
        </>
      }
    >
      {hr.error && (
        <p role="alert" className="alertBanner danger">{hr.error} <button type="button" className="textAction" onClick={hr.reload}>Retry</button></p>
      )}
      {hr.loading && employees.length === 0 && <p role="status" className="p-6">Loading…</p>}
      {/* OVERVIEW (Directory only) */}
      {currentView === 'active' && (
        <div className="print-hidden">
          <div className="hr-kpis">
            <div
              className="hr-card hr-lift hr-rise hr-kpi"
              style={{ ['--i' as string]: 0, ['--tone' as string]: 'var(--hr-accent)' } as React.CSSProperties}
            >
              <div className="hr-kpi-top">
                <span className="hr-kpi-label">Active staff</span>
                <span className="hr-kpi-dot" />
              </div>
              <div className="hr-kpi-value">
                {employees.filter((e) => e.status === EmployeeStatus.ACTIVE).length}
                <small>people</small>
              </div>
              <span className="hr-kpi-empty">across {Object.keys(projectStats).length} projects</span>
            </div>
            {[
              {
                label: 'Birthdays',
                tone: 'var(--hr-plum)',
                list: alerts.upcomingBirthdays,
                empty: 'No birthdays coming up.',
                fmt: (e: Employee) =>
                  `${e.fullName.split(' ')[0]} · ${new Date(e.birthday + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`,
              },
              {
                label: 'Expiring · 60 days',
                tone: 'var(--hr-warn)',
                list: alerts.expiringContracts,
                empty: 'No contracts expiring soon.',
                fmt: (e: Employee) => e.fullName,
              },
              {
                label: 'Expired contracts',
                tone: 'var(--hr-bad)',
                list: alerts.expiredContracts,
                empty: 'Nothing expired.',
                fmt: (e: Employee) => e.fullName,
              },
            ]
              .map((k, i) => (
                <div
                  key={k.label}
                  className="hr-card hr-lift hr-rise hr-kpi"
                  style={{ ['--i' as string]: i + 1, ['--tone' as string]: k.tone } as React.CSSProperties}
                >
                  <div className="hr-kpi-top">
                    <span className="hr-kpi-label">{k.label}</span>
                    <span className="hr-kpi-dot" />
                  </div>
                  <div className="hr-kpi-value">{k.list.length}</div>
                  {k.list.length > 0 ? (
                    <ul className="hr-kpi-list">
                      {k.list.slice(0, 4).map((e) => (
                        <li key={e.id} onClick={() => setSelectedEmployee(e)}>
                          {k.fmt(e)}
                        </li>
                      ))}
                      {k.list.length > 4 && <li>+{k.list.length - 4}</li>}
                    </ul>
                  ) : (
                    <span className="hr-kpi-empty">{k.empty}</span>
                  )}
                </div>
              ))}
          </div>

          <div className="hr-section-head">
            <h3>Projects</h3>
            <span>Tap to filter</span>
          </div>
          <div className="hr-projects">
            <button
              type="button"
              className="hr-card is-interactive hr-rise hr-project"
              aria-pressed={searchQuery === ''}
              onClick={() => setSearchQuery('')}
            >
              <span className="hr-corner tl" />
              <span className="hr-corner tr" />
              <span className="hr-corner bl" />
              <span className="hr-corner br" />
              <span className="hr-scale" />
              <span className="hr-project-code">ALL PROJECTS</span>
              <div className="hr-project-row">
                <span className="hr-project-count">
                  {employees.filter((e) => e.status === EmployeeStatus.ACTIVE).length}
                </span>
                <span className="hr-project-label">active</span>
              </div>
              <div className="hr-bar">
                <i style={{ width: '100%' }} />
              </div>
            </button>
            {Object.entries(projectStats).map(([projName, count], i) => (
              <button
                type="button"
                key={projName}
                className="hr-card is-interactive hr-rise hr-project"
                style={{ ['--i' as string]: i + 1 } as React.CSSProperties}
                aria-pressed={searchQuery === projName}
                onClick={() => setSearchQuery(searchQuery === projName ? '' : projName)}
              >
                <span className="hr-corner tl" />
                <span className="hr-corner tr" />
                <span className="hr-corner bl" />
                <span className="hr-corner br" />
                <span className="hr-scale" />
                <span className="hr-project-code">{projName}</span>
                <div className="hr-project-row">
                  <span className="hr-project-count">{count}</span>
                  <span className="hr-project-label">on site</span>
                </div>
                <div className="hr-bar">
                  <i
                    style={{
                      width: `${Math.max(6, (Number(count) / Math.max(1, employees.filter((e) => e.status === EmployeeStatus.ACTIVE).length)) * 100)}%`,
                    }}
                  />
                </div>
              </button>
            ))}
          </div>

          <div className="hr-section-head">
            <h3>People</h3>
            <span>{filteredEmployees.length} shown</span>
          </div>
        </div>
      )}

      {/* VIEW: PEOPLE (Active & Resigned) — cards or table */}
        <div>
          <div className="hr-toolbar print-hidden">
            <label className="hr-search">
              <Search />
              <input
                type="text"
                placeholder="Search name, employee number, position, department, project…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <div className="hr-actions">
              <div className="hr-seg" role="group" aria-label="View mode">
                <button
                  type="button"
                  aria-pressed={directoryMode === 'cards'}
                  onClick={() => setDirectoryMode('cards')}
                  title="Cards"
                >
                  <LayoutGrid />
                </button>
                <button
                  type="button"
                  aria-pressed={directoryMode === 'table'}
                  onClick={() => setDirectoryMode('table')}
                  title="Table"
                >
                  <List />
                </button>
              </div>
              <button onClick={handleExportCSV} className="hr-btn ghost">
                <Download /> Export
              </button>
              <button onClick={() => window.print()} className="hr-btn ghost">
                <Printer /> Print
              </button>
              <select aria-label="Department" className="nbins-select hr-dept" style={{ width: "auto", minHeight: 40, height: 40, borderRadius: 999, padding: "0 14px" }} value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="all">All departments</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <button type="button" className="hr-btn ghost" onClick={() => navigate(currentView === 'active' ? '/alumni' : '/directory')}>
                {currentView === 'active' ? <><UserMinus /> Alumni</> : <><Users /> Active staff</>}
              </button>
              {currentView === 'active' && canEdit && (
                <button onClick={() => setShowAddEmployeeModal(true)} className="hr-btn">
                  <Plus /> Add employee
                </button>
              )}
            </div>
          </div>

          {directoryMode === 'cards' ? (
            <div className="hr-people">
              {filteredEmployees.map((emp, i) => {
                const lastContract = latestContract(emp);
                const leave = getLeaveBalance(emp);
                const today = toLocalDate();
                const contractTone = !lastContract
                  ? 'warn'
                  : lastContract.endDate < today
                    ? 'bad'
                    : alerts.expiringContracts.some((x) => x.id === emp.id)
                      ? 'warn'
                      : 'ok';
                return (
                  <article
                    key={emp.id}
                    className="hr-card is-interactive hr-rise hr-person"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setSelectedEmployee(emp);
                    }}
                    style={{ ['--i' as string]: Math.min(i, 10) + 4 } as React.CSSProperties}
                    onClick={() => setSelectedEmployee(emp)}
                  >
                    <span className="hr-corner tl" />
                    <span className="hr-corner tr" />
                    <span className="hr-corner bl" />
                    <span className="hr-corner br" />
                    <span className="hr-scale" />
                    <div className="hr-person-head">
                      <span className="hr-avatar is-initials">
                        {initials(emp.fullName)}
                        {localPhoto(emp.photoUrl) && (
                          <img
                            src={localPhoto(emp.photoUrl)}
                            alt=""
                            onError={(e) => {
                              e.currentTarget.remove();
                            }}
                          />
                        )}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <h4 className="hr-person-name">{emp.fullName}</h4>
                        <p className="hr-person-role">{emp.position}</p>
                      </div>
                      <span className="hr-person-id">{emp.employeeNumber || emp.id}</span>
                    </div>
                    <div className="hr-tags">
                      <span className="hr-tag info">
                        <FolderOpen />
                        {emp.projectId}
                      </span>
                      <span className="hr-tag">{emp.department}</span>
                    </div>
                    <div className="hr-person-grid">
                      <div className="hr-field">
                        <span>{currentView === 'resigned' ? 'Resigned' : 'Contract end'}</span>
                        <strong>
                          {currentView === 'resigned' ? (
                            emp.resignationDate || '—'
                          ) : lastContract ? (
                            <span className={`hr-tag ${contractTone}`} style={{ height: 20 }}>
                              {lastContract.endDate}
                            </span>
                          ) : (
                            <span className="hr-tag warn" style={{ height: 20 }}>
                              No contract
                            </span>
                          )}
                        </strong>
                      </div>
                      <div className="hr-field">
                        <span>Leave balance · {leaveYear}</span>
                        <strong style={{ color: leave < 3 ? 'var(--hr-bad)' : 'var(--hr-ink)' }}>{leave} days</strong>
                      </div>
                    </div>
                    <div className="hr-person-foot">
                      <span className="hr-label">Open dossier</span>
                      <span className="hr-arrow">
                        <ArrowRight />
                      </span>
                    </div>
                  </article>
                );
              })}
              {filteredEmployees.length === 0 && (
                <div className="hr-card hr-empty">
                  <strong>No one matches.</strong>
                  <span>Try another name, project or department.</span>
                </div>
              )}
            </div>
          ) : (
            <div className="hr-card hr-tablecard print:shadow-none print:border-0">
              <div className="tableWrap custom-scrollbar">
                <table className="w-full text-left modern-table">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th className="p-4 pl-6 w-36">Employee No.</th>
                      <th className="p-4">Employee</th>
                      <th className="p-4">Project</th>
                      <th className="p-4">Role</th>
                      <th className="p-4">Department</th>
                      <th className="p-4">
                        {currentView === 'resigned' ? 'Resignation Date' : 'Contract End'}
                      </th>
                      <th className="p-4">Leave Bal.</th>
                      {currentUserRole === Role.ADMIN && <th className="p-4">Last Evaluation</th>}
                      <th className="p-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEmployees.map((emp) => (
                      <tr
                        key={emp.id}
                        onClick={() => setSelectedEmployee(emp)}
                        className="cursor-pointer transition-colors group"
                      >
                        <td className="p-4">
                          <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full ml-2">
                            {emp.employeeNumber || emp.id}
                          </span>
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <span className="hr-avatar is-initials">
                              {initials(emp.fullName)}
                              {localPhoto(emp.photoUrl) && (
                                <img
                                  src={localPhoto(emp.photoUrl)}
                                  alt=""
                                  onError={(e) => {
                                    e.currentTarget.hidden = true;
                                  }}
                                />
                              )}
                            </span>
                            <div>
                              <div className="font-medium text-slate-800">{emp.fullName}</div>
                              <div className="text-xs text-slate-500">{emp.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-2 text-sm text-slate-700 font-medium">
                            <FolderOpen className="w-4 h-4 text-teal-600" />
                            {emp.projectId}
                          </div>
                        </td>
                        <td className="p-4">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200">
                            {emp.position}
                          </span>
                        </td>
                        <td className="p-4 text-sm text-slate-600 font-medium">{emp.department}</td>
                        <td className="p-4 text-sm text-slate-600">
                          {currentView === 'resigned' ? (
                            <span className="text-orange-600 font-medium">{emp.resignationDate || '-'}</span>
                          ) : (
                            latestContract(emp)?.endDate || 'No contract'
                          )}
                        </td>
                        <td className="p-4 text-sm font-bold">
                          <span className={`${getLeaveBalance(emp) < 3 ? 'text-red-600' : 'text-teal-600'}`}>
                            {getLeaveBalance(emp)} Days
                          </span>
                        </td>
                        {currentUserRole === Role.ADMIN && (
                          <td className="p-4 text-sm text-slate-600">
                            {emp.evaluations.length > 0 ? (
                              <div className="flex items-center gap-1">
                                <span
                                  className={`w-2 h-2 rounded-full ${lastEvaluation(emp)!.score > 80 ? 'bg-green-500' : 'bg-yellow-500'}`}
                                ></span>
                                {lastEvaluation(emp)!.score} ({lastEvaluation(emp)!.year})
                              </div>
                            ) : (
                              '-'
                            )}
                          </td>
                        )}
                        <td className="p-4 text-right">
                          <button className="text-teal-600 hover:text-teal-800 text-xs font-semibold px-4 py-1.5 border border-teal-500/30 rounded-full hover:bg-teal-50 transition-colors">
                            View
                          </button>
                        </td>
                      </tr>
                    ))}
                    {filteredEmployees.length === 0 && (
                      <tr>
                        <td colSpan={currentUserRole === Role.ADMIN ? 8 : 7} className="p-12 text-center">
                          <div className="emptyState">
                            <AlertCircle className="w-8 h-8" />
                            <p>No employees found matching your filters.</p>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

      {/* DETAIL DRAWER */}
      {selectedEmployee && (
        <EmployeeDetail
          key={selectedEmployee.id + ':' + currentUserRole}
          employee={selectedEmployee}
          role={currentUserRole}
          onClose={() => setSelectedEmployee(null)}
          onUpdate={save}
          onDelete={isAdmin ? () => handleDeleteEmployee(selectedEmployee.id) : undefined}
          files={employeeFileService}
          onResign={handleResignEmployee}
          onReactivate={handleReactivateEmployee}
          leaveBalance={getLeaveBalance(selectedEmployee)}
          onDirtyChange={setDetailDirty}
          lastChanged={selectedEmployee.updatedAt.slice(0, 16).replace('T', ' ')}
          account={
            <AccountSection
              account={selectedEmployee.account}
              active={selectedEmployee.status === EmployeeStatus.ACTIVE}
              readOnly={false}
              busy={hr.saving}
              onCreate={() => handleCreateAccount(selectedEmployee)}
              onRetry={() => handleRetryDisable(selectedEmployee.id)}
            />
          }
        />
      )}
      {createdAccount && <TempPasswordDialog {...createdAccount} onClose={() => setCreatedAccount(null)} />}
      {id && !selectedEmployee && !hr.loading && (
        <p role="alert" className="alertBanner warning">This employee no longer exists. <button type="button" className="textAction" onClick={() => navigate(base)}>Back</button></p>
      )}

      {/* ADD EMPLOYEE MODAL */}
      {showAddEmployeeModal && canEdit && (
        <div className="modalOverlay">
          <div
            className="modalCard"
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-employee-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) closeAddEmployee();
            }}
          >
            <div className="modalHeader">
              <div>
                <p className="eyebrow" style={{ color: 'var(--nb-accent-strong)' }}>
                  EMPLOYEE PROFILE
                </p>
                <h2 id="new-employee-title">New Employee Registration</h2>
              </div>
              <button onClick={closeAddEmployee} className="iconGhost" aria-label="Close new employee form">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="modalFields">
              <div className="modalGrid">
                <div className="full">
                  <label className="fieldLabel" htmlFor="new-employee-name">
                    Full Name *
                  </label>
                  <input
                    id="new-employee-name"
                    autoFocus
                    type="text"
                    className="nbins-input"
                    placeholder="John Doe"
                    value={newEmployee.fullName || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, fullName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel" htmlFor="new-employee-email">
                    Email *
                  </label>
                  <input
                    id="new-employee-email"
                    type="email"
                    className="nbins-input"
                    placeholder="john@pacificgas.com"
                    value={newEmployee.email || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, email: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">Phone</label>
                  <input
                    type="text"
                    className="nbins-input"
                    placeholder="+123456789"
                    value={newEmployee.phone || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, phone: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">Department</label>
                  <select
                    className="nbins-select"
                    value={newEmployee.department}
                    onChange={(e) => setNewEmployee({ ...newEmployee, department: e.target.value })}
                  >
                    {DEPARTMENT_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="fieldLabel">Position</label>
                  <select
                    className="nbins-select"
                    value={newEmployee.position}
                    onChange={(e) => setNewEmployee({ ...newEmployee, position: e.target.value })}
                  >
                    {POSITION_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="fieldLabel">Project</label>
                  <input
                    type="text"
                    className="nbins-input"
                    placeholder="H1024"
                    value={newEmployee.projectId || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, projectId: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">Date of Birth</label>
                  <input
                    type="date"
                    className="nbins-input"
                    value={newEmployee.birthday || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, birthday: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">Joining Date</label>
                  <input
                    type="date"
                    className="nbins-input"
                    value={newEmployee.joiningDate || toLocalDateString()}
                    onChange={(e) => setNewEmployee({ ...newEmployee, joiningDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">National ID Number</label>
                  <input
                    type="text"
                    className="nbins-input"
                    placeholder="ID Card Number"
                    value={newEmployee.idNumber || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, idNumber: e.target.value })}
                  />
                </div>
                <div>
                  <label className="fieldLabel">Passport Number</label>
                  <input
                    type="text"
                    className="nbins-input"
                    placeholder="Passport Number"
                    value={newEmployee.passport || ''}
                    onChange={(e) => setNewEmployee({ ...newEmployee, passport: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="modalActions">
              <button onClick={closeAddEmployee} className="nbins-button secondary">
                Cancel
              </button>
              <button onClick={handleAddNewEmployee} className="nbins-button" disabled={hr.saving} aria-busy={hr.saving}>
                Create Profile
              </button>
            </div>
          </div>
        </div>
      )}

    </HrPage>
  )
}
