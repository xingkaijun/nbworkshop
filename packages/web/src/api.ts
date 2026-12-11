import type { AppRole, EmployeeRow, ParticularsInput, RecordKind, RecordKinds, ScheduleData, ShipParticulars } from '@nbw/shared'
import { validateSchedule } from '@nbw/shared'

const MESSAGES: Record<string, string> = {
  version_conflict: 'Someone else changed this record while you were editing. Close it and open it again to see the latest version.',
  revision_changed: 'Someone else saved the board after you opened it.',
  admin_required: 'Only an administrator can change this.',
  principal_changed: 'Your sign-in changed in another tab. Reload the page.',
  origin_required: 'The request was refused because it did not come from this page.',
  kind_not_editable_yet: 'This kind of record cannot be edited here yet.',
  unknown_person: 'An assignment refers to someone who is no longer in the employee list.',
  invalid_schedule: 'The server rejected the board data as invalid.',
  body_too_large: 'The data is too large to save.',
  employee_not_found: 'This employee no longer exists.',
  ship_not_found: 'This ship no longer exists. It may have been deleted on the Ships page.',
  read_only: 'Your account can view this but not change it.',
  unknown_particular: 'The page is out of date. Reload it and try again.',
  invalid_particular: 'One of the values is too long (2,000 characters at most).',
  invalid_custom_particular: 'Every added item needs a name.',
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
}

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
  async createEmployee(employee: Partial<EmployeeRow>): Promise<EmployeeRow> {
    return ((await (await request('/api/employees', json('POST', { employee }))).json()) as { employee: EmployeeRow }).employee
  },
  async updateEmployee(id: string, version: number, employee: Partial<EmployeeRow>): Promise<EmployeeRow> {
    return ((await (await request(`/api/employees/${encodeURIComponent(id)}`, json('PUT', { version, employee }))).json()) as { employee: EmployeeRow }).employee
  },
  async replaceRecords<K extends RecordKind>(id: string, kind: K, version: number, records: RecordKinds[K][]): Promise<{ employee: EmployeeRow; records: EmployeeRecords }> {
    return (await request(`/api/employees/${encodeURIComponent(id)}/records/${kind}`, json('PUT', { version, records }))).json()
  },
  async board(signal?: AbortSignal): Promise<BoardRevision> {
    const response = await request('/api/board', { signal })
    return { tag: readTag(response), data: validateSchedule(await response.json()) }
  },
  async saveBoard(data: ScheduleData, tag: string): Promise<BoardRevision> {
    const response = await request('/api/board', json('PUT', data, { 'If-Match': tag }))
    return { tag: readTag(response), data: validateSchedule(await response.json()) }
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
  async audit(params: { limit?: number; before?: number; entity?: string; entityId?: string } = {}, signal?: AbortSignal): Promise<AuditRow[]> {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value))
    return ((await (await request(`/api/audit?${query}`, { signal })).json()) as { entries: AuditRow[] }).entries
  },
}
