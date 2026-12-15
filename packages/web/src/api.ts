import type { AccountDisableOutcome, AccountProvision, AppRole, EmployeeRow, Holiday, ParticularsInput, PayrollRow, RecordKind, RecordKinds, ScheduleData, ShipParticulars, StoredFile, WorkingDay } from '@nbw/shared'
import { validateSchedule } from '@nbw/shared'
export type { PayrollRow }

const MESSAGES: Record<string, string> = {
  version_conflict: 'Someone else changed this record while you were editing. Close it and open it again to see the latest version.',
  revision_changed: 'Someone else changed the same rows of the board.',
  admin_required: 'Only an administrator can change this.',
  principal_changed: 'Your sign-in changed in another tab. Reload the page.',
  origin_required: 'The request was refused because it did not come from this page.',
  attendance_outside_employment: 'Leave and overtime must be within the employment period.',
  approved_leave_overlap: 'There is already approved leave in this period.',
  approved_overtime_limit: 'Approved overtime cannot exceed one day per date.',
  calendar_changed: 'Someone else changed the holiday calendar. Reload the page to see the latest version.',
  employee_has_assignments: 'This person still has assignments on the board. Remove them there first.',
  file_too_large: 'The file is too large.',
  empty_file: 'The file is empty.',
  invalid_file_name: 'Choose a document, spreadsheet, text file or photo (PDF, Word, Excel, PowerPoint, TXT, CSV, JPG, PNG) with a valid file name.',
  invalid_template_name: 'Choose a .docx template with a valid file name.',
  file_not_found: 'The file no longer exists.',
  unknown_person: 'An assignment refers to someone who is no longer in the employee list.',
  invalid_schedule: 'The server rejected the board data as invalid.',
  body_too_large: 'The data is too large to save.',
  employee_not_found: 'This employee no longer exists.',
  ship_not_found: 'This ship no longer exists. It may have been deleted on the Ships page.',
  read_only: 'Your account can view this but not change it.',
  unknown_particular: 'The page is out of date. Reload it and try again.',
  invalid_particular: 'One of the values is too long (2,000 characters at most).',
  invalid_custom_particular: 'Every added item needs a name.',
  account_exists: 'This employee already has a sign-in account.',
  no_disable_request: 'There is no request about this sign-in account to retry.',
  provision_in_progress: 'A sign-in account is already being created for this employee. Wait a moment, then reload the page.',
  employee_not_active: 'Sign-in accounts are only created for active employees.',
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(
      MESSAGES[code ?? ''] ??
        (code?.startsWith('invalid_') ? `Please check the ${code.slice(8)} field.` : undefined) ??
        (status === 401 || status === 403
          ? 'Your session expired or access was denied.'
          : `Request failed (HTTP ${status}).`),
    )
  }
}

let principal = ''
/** Sent with every request so the server can refuse writes made after the account changed in another tab. */
export const setPrincipal = (id: string) => {
  principal = id
}

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (principal) headers.set('X-NBW-Principal', encodeURIComponent(principal))
  let response: Response
  try {
    response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...init, headers })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error('Network request failed. Check your connection.')
  }
  if (!response.ok) {
    let code: string | undefined
    try {
      const body = await response.json()
      if (typeof body?.code === 'string') code = body.code
    } catch {
      /* A proxy may answer with HTML. */
    }
    throw new ApiError(response.status, code)
  }
  return response
}

const json = (method: string, body: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json', ...extra },
  body: JSON.stringify(body),
})

export interface Session {
  user: { id: string; name: string; role: AppRole }
  logoutUrl: string
  canSeeSalary: boolean
  canEditParticulars: boolean
  /** Company email domains that get a sign-in account. */
  accountEmailDomains?: string[]
}

export type EmployeeRecords = Partial<{ [K in RecordKind]: RecordKinds[K][] }>

export interface AuditRow {
  id: number
  at: string
  userId: string
  userName: string
  role: string
  action: string
  entity: string
  entityId: string
  summary: string
  /** The entry keeps what the change replaced; load it with api.auditEntry. */
  hasDetails: boolean
}

export type AuditDetails = { changes: Array<{ field: string; before: string; after: string }> } | { snapshot: unknown }

export interface BoardRevision {
  data: ScheduleData
  tag: string
}

const readTag = (response: Response): string => {
  const raw = response.headers.get('ETag')
  const tag = raw?.startsWith('W/') ? raw.slice(2) : raw
  if (!tag || !/^"[^"]+"$/.test(tag)) throw new Error('The server did not send a usable board revision.')
  return tag
}

export type StoredFileWithUrl = StoredFile & { url?: string }

export interface CalendarRevision {
  holidays: Holiday[]
  workingDays: WorkingDay[]
  revision: number
}

const filenameOf = (response: Response, fallback: string) => {
  const header = response.headers.get('Content-Disposition') ?? ''
  const match = /filename\*=UTF-8''([^;]+)/i.exec(header)
  try {
    return match ? decodeURIComponent(match[1]) : fallback
  } catch {
    return fallback
  }
}

const upload = (body: Blob): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body })

export const api = {
  async session(signal?: AbortSignal): Promise<Session> {
    return (await request('/api/session', { signal })).json()
  },
  async employees(signal?: AbortSignal): Promise<EmployeeRow[]> {
    return ((await (await request('/api/employees', { signal })).json()) as { employees: EmployeeRow[] }).employees
  },
  async employee(id: string, signal?: AbortSignal): Promise<{ employee: EmployeeRow; records: EmployeeRecords }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}`, { signal })).json()
  },
  /** Creates the employee, then (on the server) the sign-in account; the account result carries a one-time password. */
  async createEmployee(employee: Partial<EmployeeRow>): Promise<{ employee: EmployeeRow; account: AccountProvision }> {
    return (await request('/api/employees', json('POST', { employee }))).json()
  },
  /** `account` is present when the status changed (resigned or re-employed) and the server told kjx-auth. */
  async updateEmployee(id: string, version: number, employee: Partial<EmployeeRow>): Promise<{ employee: EmployeeRow; account?: AccountDisableOutcome }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}`, json('PUT', { version, employee }))).json()
  },
  /** Creates a sign-in account for an employee who has none linked. */
  async createAccount(id: string): Promise<{ employee: EmployeeRow; account: AccountProvision }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}/account`, { method: 'POST' })).json()
  },
  /** Tries again to ask admins to disable (or no longer disable) the employee's sign-in account. */
  async retryDisableRequest(id: string): Promise<{ employee: EmployeeRow; account: AccountDisableOutcome }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}/account/disable-request`, { method: 'POST' })).json()
  },
  async replaceRecords<K extends RecordKind>(id: string, kind: K, version: number, records: RecordKinds[K][]): Promise<{ employee: EmployeeRow; records: EmployeeRecords }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}/records/${kind}`, json('PUT', { version, records }))).json()
  },
  /** `account`: what happened to the deleted employee's sign-in account (a request to admins to disable it). */
  async deleteEmployee(id: string, version: number): Promise<{ ok: true; account?: AccountDisableOutcome }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}?version=${version}`, { method: 'DELETE' })).json()
  },
  async hrRecords(signal?: AbortSignal): Promise<Record<string, EmployeeRecords>> {
    return ((await (await request('/api/hr/records', { signal })).json()) as { records: Record<string, EmployeeRecords> }).records
  },
  /** Admin only: salary and evaluations of every employee. */
  async hrAdminRecords(signal?: AbortSignal): Promise<Record<string, EmployeeRecords>> {
    return ((await (await request('/api/hr/admin-records', { signal })).json()) as { records: Record<string, EmployeeRecords> }).records
  },
  async calendar(signal?: AbortSignal): Promise<CalendarRevision> {
    return (await request('/api/hr/calendar', { signal })).json()
  },
  async saveCalendar(revision: number, holidays: Holiday[], workingDays: WorkingDay[]): Promise<CalendarRevision> {
    return (await request('/api/hr/calendar', json('PUT', { revision, holidays, workingDays }))).json()
  },
  /** Admin only: the monthly payroll, computed on the server. */
  async payroll(month: string, signal?: AbortSignal): Promise<PayrollRow[]> {
    return ((await (await request(`/api/payroll?month=${encodeURIComponent(month)}`, { signal })).json()) as { rows: PayrollRow[] }).rows
  },
  /** Admin only: the whole HR dataset (with salary and evaluations) as HR2-style JSON, readable by `import-hr2 --force`. */
  async hrExport(): Promise<{ blob: Blob; filename: string }> {
    const response = await request('/api/hr/export')
    return { blob: await response.blob(), filename: filenameOf(response, 'nbworkshop-hr.json') }
  },
  /** The employee's stored files, newest first. */
  async files(employeeId: string, signal?: AbortSignal): Promise<StoredFileWithUrl[]> {
    return ((await (await request(`/api/employees/${encodeURIComponent(employeeId)}/files`, { signal })).json()) as { files: StoredFileWithUrl[] }).files
  },
  async uploadFile(employeeId: string, file: File): Promise<StoredFileWithUrl> {
    const response = await request(`/api/employees/${encodeURIComponent(employeeId)}/files?name=${encodeURIComponent(file.name)}`, upload(file))
    return ((await response.json()) as { file: StoredFileWithUrl }).file
  },
  async deleteFile(employeeId: string, fileId: string): Promise<void> {
    await request(`/api/employees/${encodeURIComponent(employeeId)}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' })
  },
  /** Downloads a stored file (an employee file or a template) given its API path. */
  async download(path: string, fallbackName: string, signal?: AbortSignal): Promise<{ blob: Blob; filename: string }> {
    if (!/^\/api\/(employees\/[^/]+\/files|contract-templates)\/[^/?#]+$/.test(path)) throw new Error('This is not a file stored in NB Workbench.')
    const response = await request(path, { signal })
    return { blob: await response.blob(), filename: filenameOf(response, fallbackName) }
  },
  async templates(signal?: AbortSignal): Promise<StoredFile[]> {
    return ((await (await request('/api/contract-templates', { signal })).json()) as { templates: StoredFile[] }).templates
  },
  async uploadTemplate(file: File): Promise<StoredFile> {
    const response = await request(`/api/contract-templates?name=${encodeURIComponent(file.name)}`, upload(file))
    return ((await response.json()) as { template: StoredFile }).template
  },
  async deleteTemplate(id: string): Promise<void> {
    await request(`/api/contract-templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  async board(signal?: AbortSignal): Promise<BoardRevision> {
    const response = await request('/api/board', { signal })
    return { tag: readTag(response), data: validateSchedule(await response.json()) }
  },
  /** Saves the board; `base` (the board this tab started from) lets the server merge with saves made since. */
  async saveBoard(data: ScheduleData, tag: string, base: ScheduleData): Promise<BoardRevision & { merged: boolean }> {
    const response = await request('/api/board', json('PUT', { board: data, base }, { 'If-Match': tag }))
    return { tag: readTag(response), data: validateSchedule(await response.json()), merged: response.headers.get('X-NBW-Merged') === '1' }
  },
  /** Ship Name from each ship's particulars, keyed by ship id (ships without a name are absent). */
  async shipNames(signal?: AbortSignal): Promise<Record<string, string>> {
    return ((await (await request('/api/ship-names', { signal })).json()) as { names: Record<string, string> }).names
  },
  async particulars(shipId: string, signal?: AbortSignal): Promise<ShipParticulars> {
    return ((await (await request(`/api/ships/${encodeURIComponent(shipId)}/particulars`, { signal })).json()) as { particulars: ShipParticulars }).particulars
  },
  async saveParticulars(shipId: string, version: number, particulars: ParticularsInput): Promise<ShipParticulars> {
    const response = await request(`/api/ships/${encodeURIComponent(shipId)}/particulars`, json('PUT', { version, particulars }))
    return ((await response.json()) as { particulars: ShipParticulars }).particulars
  },
  async fleetParticulars(signal?: AbortSignal): Promise<ShipParticulars> {
    return ((await (await request('/api/fleet/particulars', { signal })).json()) as { particulars: ShipParticulars }).particulars
  },
  async saveFleetParticulars(version: number, particulars: ParticularsInput): Promise<ShipParticulars> {
    const response = await request('/api/fleet/particulars', json('PUT', { version, particulars }))
    return ((await response.json()) as { particulars: ShipParticulars }).particulars
  },
  async auditEntry(id: number, signal?: AbortSignal): Promise<AuditRow & { details: AuditDetails | null }> {
    return ((await (await request(`/api/audit/${id}`, { signal })).json()) as { entry: AuditRow & { details: AuditDetails | null } }).entry
  },
  async audit(params: { limit?: number; before?: number; entity?: string; entityId?: string } = {}, signal?: AbortSignal): Promise<AuditRow[]> {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value))
    return ((await (await request(`/api/audit?${query}`, { signal })).json()) as { entries: AuditRow[] }).entries
  },
}
