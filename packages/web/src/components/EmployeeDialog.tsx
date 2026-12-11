import { X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  DEPARTMENTS,
  EMPLOYEE_STATUSES,
  POSITIONS,
  type ContractRecord,
  type EmployeeRow,
  type EvaluationRecord,
  type LeaveRecord,
  type OvertimeRecord,
  type ProjectHistoryRecord,
  type RecordKind,
  type RecordKinds,
  type RemarkRecord,
  type SalaryRecord,
} from '@nbw/shared'
import { api, type EmployeeRecords } from '../api'
import { useSession } from '../auth-context'
import { useEmployees } from '../employees-context'
import { todayIso } from '../board/utils/date'
import { createId } from '../board/utils/id'
import { RecordList, type Column } from './RecordList'

type Tab = 'profile' | 'attendance' | 'projects' | 'remarks' | 'salary' | 'evaluations'

const BLANK: Partial<EmployeeRow> = {
  fullName: '',
  department: DEPARTMENTS[0],
  position: 'Supervisor',
  status: 'Active',
  annualLeaveEntitlement: 12,
  projectId: '',
  joiningDate: '',
  resignationDate: '',
  phone: '',
  email: '',
  personalEmail: '',
  birthday: '',
  address: '',
  doorCardNumber: '',
  idNumber: '',
  passport: '',
  photoUrl: '',
  resumeUrl: '',
  employmentBreaks: [],
}

const PROFILE_KEYS = Object.keys(BLANK) as Array<keyof EmployeeRow>

// 比较两个字段值是否一致，使用 Object.is 正确处理 NaN 比较
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b)
  return false
}

const sameProfile = (a: Partial<EmployeeRow>, b: Partial<EmployeeRow>): boolean =>
  PROFILE_KEYS.every((key) => sameValue(a[key], b[key]))

interface Props {
  /** Employee id, or null to create a new employee. */
  employeeId: string | null
  onClose: () => void
}

/** One employee: profile, read-only attendance, project history, remarks, and (admin only) salary and evaluations. */
export function EmployeeDialog({ employeeId, onClose }: Props) {
  const session = useSession()
  const { put } = useEmployees()
  const isAdmin = session.user.role === 'admin'
  const [tab, setTab] = useState<Tab>('profile')
  const [employee, setEmployee] = useState<EmployeeRow | null>(null)
  const [records, setRecords] = useState<EmployeeRecords>({})
  const [form, setForm] = useState<Partial<EmployeeRow>>(BLANK)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(employeeId !== null)
  const [recordsDirty, setRecordsDirty] = useState(false)

  useEffect(() => {
    if (employeeId === null) return
    const ctrl = new AbortController()
    api
      .employee(employeeId, ctrl.signal)
      .then(({ employee: e, records: r }) => {
        setEmployee(e)
        setRecords(r)
        setForm(e)
        setLoading(false)
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return
        setLoadError(e instanceof Error ? e.message : 'Could not load this employee.')
        setLoading(false)
      })
    return () => ctrl.abort()
  }, [employeeId])

  const profileDirty = !loading && !loadError && !sameProfile(form, employee ?? BLANK)

  const requestClose = useCallback(() => {
    // 关闭弹窗前检查个人资料与当前子记录页签是否存在未保存修改
    if ((profileDirty || recordsDirty) && !window.confirm('Discard unsaved changes?')) return
    onClose()
  }, [profileDirty, recordsDirty, onClose])

  const switchTab = (nextTab: Tab) => {
    if (nextTab === tab) return
    if (profileDirty || recordsDirty) {
      if (!window.confirm('Discard unsaved changes?')) return
      // 用户确认放弃修改后，重置对应页签的未保存状态
      if (profileDirty) {
        setForm(employee ?? BLANK)
        setFormError('')
      }
      if (recordsDirty) setRecordsDirty(false)
    }
    setTab(nextTab)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && requestClose()
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const set = <K extends keyof EmployeeRow>(key: K, value: EmployeeRow[K]) => setForm((f) => ({ ...f, [key]: value }))

  const saveProfile = async () => {
    // 提交前阻止非有限数值或越界的年假天数，防止 JSON 序列化为 null 后被服务端回退为默认值
    if (
      typeof form.annualLeaveEntitlement !== 'number' ||
      !Number.isFinite(form.annualLeaveEntitlement) ||
      form.annualLeaveEntitlement < 0 ||
      form.annualLeaveEntitlement > 366
    ) {
      setFormError('Please enter annual leave entitlement (0–366).')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const saved = employee ? await api.updateEmployee(employee.id, employee.version, form) : await api.createEmployee(form)
      put(saved)
      if (!employee) return onClose()
      setEmployee(saved)
      setForm(saved)
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  /** Saves one kind of record. The employee's version moves on with every save, so keep it in step. */
  const saveRecords = useCallback(
    <K extends RecordKind>(kind: K) =>
      async (list: RecordKinds[K][]) => {
        if (!employee) return
        const result = await api.replaceRecords(employee.id, kind, employee.version, list)
        // 保存子记录时不覆盖 form，避免丢失 Profile 页签尚未保存的修改
        setEmployee(result.employee)
        setRecords(result.records)
        setRecordsDirty(false)
        put(result.employee)
      },
    [employee, put],
  )

  const tabs: Array<[Tab, string]> = [
    ['profile', 'Profile'],
    ...(employee
      ? ([
          ['attendance', 'Attendance'],
          ['projects', 'Project history'],
          ['remarks', 'Remarks'],
          ...(isAdmin ? ([['salary', 'Salary'], ['evaluations', 'Evaluations']] as Array<[Tab, string]>) : []),
        ] as Array<[Tab, string]>)
      : []),
  ]

  const text = (key: keyof EmployeeRow, label: string, type = 'text', span = false) => (
    <label className={span ? 'field field-span-2' : 'field'}>
      <span>{label}</span>
      <input type={type} value={String(form[key] ?? '')} onChange={(e) => set(key, e.target.value as never)} />
    </label>
  )

  const trimmedResumeUrl = String(form.resumeUrl ?? '').trim()
  // 仅允许 http/https 协议的简历链接渲染为可点击外链，防止 javascript: 等危险协议
  const safeResumeHref = /^https?:\/\//i.test(trimmedResumeUrl) ? trimmedResumeUrl : ''

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
      <section className="modal-panel employee-dialog" role="dialog" aria-modal="true" aria-labelledby="employee-dialog-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">{employee ? `${employee.department} · ${employee.position}` : 'Directory'}</span>
            <h2 id="employee-dialog-title">{employee ? employee.fullName : 'New employee'}</h2>
          </div>
          <button className="icon-button" type="button" onClick={requestClose} aria-label="Close"><X size={18} /></button>
        </header>

        {tabs.length > 1 && (
          <nav className="nbw-tabs" aria-label="Employee sections">
            {tabs.map(([id, label]) => (
              <button key={id} type="button" className={tab === id ? 'is-active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => switchTab(id)}>{label}</button>
            ))}
          </nav>
        )}

        <div className="modal-body">
          {loading && <p role="status">Loading…</p>}
          {loadError && <div className="form-error" role="alert">{loadError}</div>}
          {!loading && !loadError && tab === 'profile' && (
            <div className="form-grid">
              {text('fullName', 'Full name', 'text', true)}
              <label className="field">
                <span>Department</span>
                <select value={form.department ?? ''} onChange={(e) => set('department', e.target.value)}>
                  {[...new Set([...(form.department ? [form.department] : []), ...DEPARTMENTS])].map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Position</span>
                <select value={form.position ?? ''} onChange={(e) => set('position', e.target.value)}>
                  {[...new Set([...(form.position ? [form.position] : []), ...POSITIONS])].map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
              <label className="field">
                <span>Status</span>
                <select value={form.status ?? 'Active'} onChange={(e) => set('status', e.target.value as EmployeeRow['status'])}>
                  {EMPLOYEE_STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              {text('projectId', 'Project')}
              {text('joiningDate', 'Joining date', 'date')}
              {text('resignationDate', 'Resignation date', 'date')}
              {text('phone', 'Phone')}
              {text('email', 'Work email', 'email')}
              {text('personalEmail', 'Personal email', 'email')}
              {text('birthday', 'Birthday', 'date')}
              {text('address', 'Address', 'text', true)}
              {text('doorCardNumber', 'Door card no.')}
              {text('passport', 'Passport')}
              {text('idNumber', 'ID number')}
              <label className="field">
                <span>Annual leave (days)</span>
                <input
                  type="number"
                  min={0}
                  max={366}
                  value={typeof form.annualLeaveEntitlement === 'number' && Number.isNaN(form.annualLeaveEntitlement) ? '' : (form.annualLeaveEntitlement ?? 12)}
                  onChange={(e) => set('annualLeaveEntitlement', e.target.value === '' ? NaN : e.target.valueAsNumber)}
                />
              </label>
              {text('photoUrl', 'Photo URL', 'url', true)}
              <label className="field field-span-2">
                <span>Résumé URL</span>
                <div className="field-row" style={{ alignItems: 'center' }}>
                  <input type="url" value={String(form.resumeUrl ?? '')} onChange={(e) => set('resumeUrl', e.target.value)} />
                  {safeResumeHref && (
                    <a href={safeResumeHref} target="_blank" rel="noopener noreferrer" className="mini-action-button">Open</a>
                  )}
                </div>
              </label>
              {(form.employmentBreaks?.length ?? 0) > 0 && (
                <p className="field field-span-2 snapshot-intro">
                  Employment breaks: {form.employmentBreaks?.map((b) => `${b.lastDay} → ${b.returnDate}`).join('; ')} (kept as is; edited with the attendance module).
                </p>
              )}
              {formError && <div className="form-error field-span-2" role="alert">{formError}</div>}
            </div>
          )}

          {employee && tab === 'attendance' && (
            <div className="record-sections">
              <h3>Contracts</h3>
              <RecordList<ContractRecord>
                readOnly
                columns={COLUMNS.contract}
                records={(records.contract ?? []) as ContractRecord[]}
                make={() => ({ id: '', startDate: '', endDate: '', type: '', documentUrl: '' })}
                emptyText="No contracts on file."
                note="Contracts, leave and overtime are shown here. Editing arrives with the attendance and contract modules."
              />
              <h3>Leave</h3>
              <RecordList<LeaveRecord> readOnly columns={COLUMNS.leave} records={(records.leave ?? []) as LeaveRecord[]} make={() => ({ id: '', type: 'Annual', startDate: '', endDate: '', days: 0, status: 'Pending' })} emptyText="No leave recorded." />
              <h3>Overtime</h3>
              <RecordList<OvertimeRecord> readOnly columns={COLUMNS.overtime} records={(records.overtime ?? []) as OvertimeRecord[]} make={() => ({ id: '', date: '', days: 0.5, reason: '', status: 'Pending' })} emptyText="No overtime recorded." />
            </div>
          )}

          {employee && tab === 'projects' && (
            <RecordList<ProjectHistoryRecord>
              columns={COLUMNS.projectHistory}
              records={(records.projectHistory ?? []) as ProjectHistoryRecord[]}
              make={() => ({ id: createId('ph'), projectId: '', startDate: todayIso(), endDate: '', notes: '' })}
              onSave={saveRecords('projectHistory')}
              onDirtyChange={setRecordsDirty}
              emptyText="No project history yet. An empty end date means the current project."
            />
          )}

          {employee && tab === 'remarks' && (
            <RecordList<RemarkRecord>
              columns={COLUMNS.remark}
              records={(records.remark ?? []) as RemarkRecord[]}
              make={() => ({ id: createId('rm'), date: todayIso(), content: '', updatedAt: '' })}
              onSave={saveRecords('remark')}
              onDirtyChange={setRecordsDirty}
              emptyText="No remarks."
            />
          )}

          {employee && isAdmin && tab === 'salary' && (
            <RecordList<SalaryRecord>
              columns={COLUMNS.salary}
              records={(records.salary ?? []) as SalaryRecord[]}
              make={() => ({ id: createId('sal'), effectiveDate: todayIso(), amount: NaN, currency: 'USD', changeReason: '' })}
              onSave={saveRecords('salary')}
              onDirtyChange={setRecordsDirty}
              emptyText="No salary records."
              note="Only administrators can see this tab. The change log records that salary changed, never the amount."
            />
          )}

          {employee && isAdmin && tab === 'evaluations' && (
            <RecordList<EvaluationRecord>
              columns={COLUMNS.evaluation}
              records={(records.evaluation ?? []) as EvaluationRecord[]}
              make={() => ({ id: createId('ev'), year: new Date().getFullYear(), score: NaN, comments: '', evaluator: session.user.name })}
              onSave={saveRecords('evaluation')}
              onDirtyChange={setRecordsDirty}
              emptyText="No evaluations."
              note="Only administrators can see this tab."
            />
          )}
        </div>

        {tab === 'profile' && !loading && !loadError && (
          <footer className="modal-footer">
            <span className="modal-footer-hint">{employee ? `Last changed ${employee.updatedAt.slice(0, 16).replace('T', ' ')}` : 'The employee gets an id when saved.'}</span>
            <div className="modal-actions">
              <button className="button ghost" type="button" onClick={requestClose}>Close</button>
              <button className="button primary" type="button" onClick={() => void saveProfile()} disabled={saving}>{saving ? 'Saving…' : employee ? 'Save changes' : 'Add employee'}</button>
            </div>
          </footer>
        )}
      </section>
    </div>
  )
}

const COLUMNS = {
  contract: [
    { key: 'type', label: 'Type', type: 'text' },
    { key: 'startDate', label: 'Start', type: 'date' },
    { key: 'endDate', label: 'End', type: 'date' },
  ] as Column<ContractRecord>[],
  leave: [
    { key: 'type', label: 'Type', type: 'text' },
    { key: 'startDate', label: 'From', type: 'date' },
    { key: 'endDate', label: 'To', type: 'date' },
    { key: 'days', label: 'Days', type: 'number' },
    { key: 'status', label: 'Status', type: 'text' },
  ] as Column<LeaveRecord>[],
  overtime: [
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'days', label: 'Days', type: 'number' },
    { key: 'reason', label: 'Reason', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
  ] as Column<OvertimeRecord>[],
  projectHistory: [
    { key: 'projectId', label: 'Project', type: 'text', width: '22%' },
    { key: 'startDate', label: 'From', type: 'date' },
    { key: 'endDate', label: 'To', type: 'date' },
    { key: 'notes', label: 'Notes', type: 'text', width: '30%' },
  ] as Column<ProjectHistoryRecord>[],
  remark: [
    { key: 'date', label: 'Date', type: 'date', width: '18%' },
    { key: 'content', label: 'Remark', type: 'textarea' },
  ] as Column<RemarkRecord>[],
  salary: [
    { key: 'effectiveDate', label: 'Effective', type: 'date' },
    { key: 'amount', label: 'Amount', type: 'number', step: 0.01 },
    { key: 'currency', label: 'Currency', type: 'text', width: '12%' },
    { key: 'changeReason', label: 'Reason', type: 'text', width: '30%' },
  ] as Column<SalaryRecord>[],
  evaluation: [
    { key: 'year', label: 'Year', type: 'number', width: '12%' },
    { key: 'score', label: 'Score', type: 'number', width: '12%' },
    { key: 'evaluator', label: 'Evaluator', type: 'text' },
    { key: 'comments', label: 'Comments', type: 'textarea', width: '34%' },
  ] as Column<EvaluationRecord>[],
}
