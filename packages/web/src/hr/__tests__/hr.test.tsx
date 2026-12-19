import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import PizZip from 'pizzip'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmployeeRow } from '@nbw/shared'

const { mockSession, mockApi, mockEmployees } = vi.hoisted(() => ({
  mockSession: { user: { id: 'u1', name: 'Tester', role: 'admin' as 'admin' | 'member' }, logoutUrl: '/logout', canSeeSalary: true, canEditParticulars: true },
  mockApi: {
    employee: vi.fn(),
    createEmployee: vi.fn(),
    updateEmployee: vi.fn(),
    createAccount: vi.fn(),
    retryDisableRequest: vi.fn(),
    replaceRecords: vi.fn(),
    hrRecords: vi.fn(),
    hrAdminRecords: vi.fn(),
    calendar: vi.fn(),
    saveCalendar: vi.fn(),
    deleteEmployee: vi.fn(),
    payroll: vi.fn(),
    files: vi.fn(() => Promise.resolve([])),
  },
  mockEmployees: { list: [] as EmployeeRow[], put: vi.fn(), reload: vi.fn() },
}))

vi.mock('../../auth-context', () => ({ useSession: () => mockSession }))
vi.mock('../../employees-context', () => ({
  useEmployees: () => ({ employees: mockEmployees.list, loading: false, error: '', reload: mockEmployees.reload, put: mockEmployees.put }),
}))
vi.mock('../../api', async () => {
  const actual = await vi.importActual<typeof import('../../api')>('../../api')
  return { ...actual, api: mockApi }
})

import { AttendanceView } from '../components/AttendanceView'
import { EmployeeDetail } from '../components/EmployeeDetail'
import { EmployeeFiles, type EmployeeFileService } from '../components/EmployeeFiles'
import { PayrollView } from '../components/PayrollView'
import { HrProvider, useHr } from '../hr-data'
import { Role, type Employee } from '../types'
import { readBuffer, renderContract } from '../utils/contractDocx'

const row = (overrides: Partial<EmployeeRow> = {}): EmployeeRow => ({
  employeeNumber: 'EMP-001',
  id: 'e1', version: 1, updatedAt: '2026-06-01T08:00:00.000Z', updatedBy: 'u1', fullName: 'Zhang San', department: 'Hull', position: 'Supervisor',
  status: 'Active', annualLeaveEntitlement: 12, projectId: 'H1024', joiningDate: '2024-01-01', resignationDate: '', phone: '138', email: 'zs@example.com',
  personalEmail: '', birthday: '1990-01-01', address: '', doorCardNumber: '', idNumber: 'ID12345678', passport: 'P1234567', photoUrl: '', resumeUrl: '',
  employmentBreaks: [], account: { userId: '', username: '', disableStatus: '' }, ...overrides,
})
const employee = (overrides: Partial<Employee> = {}): Employee => ({
  ...row(), contracts: [], leaves: [], overtime: [], projectHistory: [], remarks: [], salaryHistory: [], evaluations: [], ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockSession.user.role = 'admin'
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('employee drawer (HR2 EmployeeDetail)', () => {
  it('shows salary and performance tabs to admins only', () => {
    const props = { employee: employee({ salaryHistory: [{ id: 's', effectiveDate: '2020-01-01', amount: 12345, currency: 'RMB', changeReason: '' }] }), onClose: vi.fn(), onUpdate: vi.fn() }
    const { rerender } = render(<EmployeeDetail {...props} role={Role.ADMIN} />)
    expect(screen.getByRole('button', { name: /Salary/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Performance/ })).toBeInTheDocument()
    expect(screen.getByText('RMB 12,345')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Salary/ }))
    rerender(<EmployeeDetail {...props} role={Role.OPERATOR} />)
    expect(screen.queryByText(/12,345/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Salary/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Performance/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Delete record/)).not.toBeInTheDocument() // no onDelete for members
  })

  it('validates the profile, saves through onUpdate and keeps the form open when the save fails', async () => {
    vi.spyOn(window, 'alert').mockImplementation(() => undefined)
    const onUpdate = vi.fn().mockResolvedValue(false)
    render(<EmployeeDetail employee={employee()} role={Role.OPERATOR} onClose={vi.fn()} onUpdate={onUpdate} />)
    fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }))
    fireEvent.change(screen.getByLabelText('Annual Leave Entitlement (Days)'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    expect(window.alert).toHaveBeenCalledWith('Enter a non-negative annual leave entitlement.')
    expect(onUpdate).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Annual Leave Entitlement (Days)'), { target: { value: '15' } })
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Zhang San Jr' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Zhang San Jr', annualLeaveEntitlement: 15 })))
    expect(screen.getByLabelText('Full Name')).toHaveValue('Zhang San Jr') // refused by the server: edits stay
  })

  it('asks before discarding profile edits on close', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const onClose = vi.fn()
    render(<EmployeeDetail employee={employee()} role={Role.OPERATOR} onClose={onClose} onUpdate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }))
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '999' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close employee detail' }))
    expect(confirm).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('adds leave within employment and refuses overlapping approved leave', async () => {
    vi.spyOn(window, 'alert').mockImplementation(() => undefined)
    const onUpdate = vi.fn().mockResolvedValue(true)
    const existing = { id: 'l1', type: 'Annual' as const, startDate: '2026-03-02', endDate: '2026-03-03', days: 2, status: 'Approved' as const }
    render(<EmployeeDetail employee={employee({ leaves: [existing] })} role={Role.OPERATOR} onClose={vi.fn()} onUpdate={onUpdate} />)
    fireEvent.click(screen.getByRole('button', { name: /Attendance/ }))
    fireEvent.click(screen.getByRole('button', { name: /Apply Leave/ }))
    const dialog = screen.getByRole('dialog', { name: 'Request Leave' })
    fireEvent.change(within(dialog).getByLabelText('Start Date'), { target: { value: '2026-03-03' } })
    fireEvent.change(within(dialog).getByLabelText('End Date'), { target: { value: '2026-03-04' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }))
    expect(window.alert).toHaveBeenCalledWith('There is already approved leave in this period.')
    fireEvent.change(within(dialog).getByLabelText('Start Date'), { target: { value: '2026-03-10' } })
    fireEvent.change(within(dialog).getByLabelText('End Date'), { target: { value: '2026-03-11' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalled())
    expect(onUpdate.mock.calls[0][0].leaves).toHaveLength(2)
    expect(onUpdate.mock.calls[0][0].leaves[1]).toMatchObject({ type: 'Annual', startDate: '2026-03-10', endDate: '2026-03-11', days: 2, status: 'Approved' })
  })
})

describe('attendance sheet (HR2 AttendanceView)', () => {
  it('sets a whole day or a half day from a cell and exports the month as CSV', async () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    const holidays = [{ id: 'h', startDate: '2026-06-19', endDate: '2026-06-19', name: 'Dragon Boat' }]
    const halfSick = { id: 's1', type: 'Sick' as const, startDate: '2026-06-02', endDate: '2026-06-02', days: 0.5, status: 'Approved' as const, half: 'PM' as const }
    const { rerender } = render(<AttendanceView employees={[employee()]} holidays={holidays} workingDays={[]} onUpdate={onUpdate} />)
    fireEvent.change(screen.getByLabelText('Pick month'), { target: { value: '2026-06' } })
    fireEvent.click(screen.getByRole('button', { name: 'Zhang San, 2026-06-01: present. Change attendance' }))
    let menu = screen.getByRole('dialog', { name: 'Attendance for Zhang San · 2026-06-01' })
    fireEvent.click(within(menu).getByRole('button', { name: /Annual leave/ }))
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ leaves: [{ id: expect.any(String), type: 'Annual', startDate: '2026-06-01', endDate: '2026-06-01', days: 1, status: 'Approved' }] }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // An afternoon of sick leave shows as a half day; the morning can get its own leave.
    rerender(<AttendanceView employees={[employee({ leaves: [halfSick] })]} holidays={holidays} workingDays={[]} onUpdate={onUpdate} />)
    const cell = screen.getByRole('button', { name: 'Zhang San, 2026-06-02: morning present, afternoon sick leave. Change attendance' })
    expect(cell).toHaveTextContent('½SL')
    fireEvent.click(cell)
    menu = screen.getByRole('dialog', { name: 'Attendance for Zhang San · 2026-06-02' })
    expect(within(menu).getByRole('button', { name: 'Morning' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(menu).getByRole('button', { name: /Casual leave/ }))
    expect(onUpdate.mock.lastCall![0].leaves).toEqual([expect.objectContaining({ type: 'Casual', startDate: '2026-06-02', endDate: '2026-06-02', days: 0.5, half: 'AM' }), halfSick])

    let csv = ''
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      const reader = new FileReader()
      reader.onload = () => (csv = String(reader.result))
      reader.readAsText(blob as Blob)
      return 'blob:x'
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }))
    await waitFor(() => expect(csv).toContain('Employee,1 (M)'))
    const line = csv.split('\n')[1]
    expect(line.startsWith('"Zhang San",x,')).toBe(true)
    expect(line).toContain(',H,') // 19 June holiday
    expect(line).toContain(',x,½SL,x,')
    expect(line.endsWith(',20.5,0,0,0.5,100%,0')).toBe(true) // 22 working days minus the holiday; half a day of sick leave; no overtime
  })

  it('filters the register by name', () => {
    const people = [employee(), employee({ id: 'e2', fullName: 'Li Si' })]
    render(<AttendanceView employees={people} holidays={[]} workingDays={[]} onUpdate={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Pick month'), { target: { value: '2026-06' } })
    const board = () => document.querySelector('.att-board')!
    expect(board()).toHaveTextContent('Zhang San')
    fireEvent.change(screen.getByLabelText('Filter by name'), { target: { value: ' li ' } })
    expect(board()).toHaveTextContent('Li Si')
    expect(board()).not.toHaveTextContent('Zhang San')
    fireEvent.change(screen.getByLabelText('Filter by name'), { target: { value: 'nobody' } })
    expect(board()).toHaveTextContent('No one named “nobody” on the roster for this month.')
  })

  it('sets half or whole day overtime on weekends and holidays', () => {
    const onUpdate = vi.fn().mockResolvedValue(true)
    const holidays = [{ id: 'h', startDate: '2026-06-19', endDate: '2026-06-19', name: 'Dragon Boat' }]
    const { rerender } = render(<AttendanceView employees={[employee()]} holidays={holidays} workingDays={[]} onUpdate={onUpdate} />)
    fireEvent.change(screen.getByLabelText('Pick month'), { target: { value: '2026-06' } })
    fireEvent.click(screen.getByRole('button', { name: 'Zhang San, 2026-06-06: weekend, no overtime. Set overtime' }))
    let menu = screen.getByRole('dialog', { name: 'Attendance for Zhang San · 2026-06-06' })
    expect(within(menu).queryByRole('button', { name: /Annual leave/ })).not.toBeInTheDocument()
    fireEvent.click(within(menu).getByRole('button', { name: /Half day overtime/ }))
    expect(onUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ overtime: [{ id: expect.any(String), date: '2026-06-06', days: 0.5, reason: '', status: 'Approved' }] }))

    // The holiday menu names the holiday; a whole day keeps the existing record's id and reason.
    const half = { id: 'o1', date: '2026-06-19', days: 0.5, reason: 'Sea trial', status: 'Approved' as const }
    rerender(<AttendanceView employees={[employee({ overtime: [half] })]} holidays={holidays} workingDays={[]} onUpdate={onUpdate} />)
    const cell = screen.getByRole('button', { name: 'Zhang San, 2026-06-19: holiday, 0.5 day overtime. Set overtime' })
    expect(cell).toHaveTextContent('½OT')
    fireEvent.click(cell)
    menu = screen.getByRole('dialog', { name: 'Attendance for Zhang San · 2026-06-19' })
    expect(menu).toHaveTextContent('Holiday: Dragon Boat')
    expect(within(menu).getByRole('button', { name: /Half day overtime/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(menu).getByRole('button', { name: /Whole day overtime/ }))
    expect(onUpdate.mock.lastCall![0].overtime).toEqual([{ ...half, days: 1 }])

    fireEvent.click(cell)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /No overtime/ }))
    expect(onUpdate.mock.lastCall![0].overtime).toEqual([])
  })
})

describe('payroll sheet (HR2 PayrollView, figures from the server)', () => {
  it('loads the month from the loader and totals by currency', async () => {
    const payroll = { requiredWorkingDays: 22, potentialWorkingDays: 22, actualPaidDays: 22, missingDays: 0, monthlySalary: 2175, currency: 'CNY', partial: false, netCents: 217500, deductionCents: 0, netPay: 2175, deduction: 0, review: '' }
    const load = vi.fn().mockResolvedValue([{ employeeId: 'e1', fullName: 'Zhang San', projectId: 'H1024', joiningDate: '2024-01-01', status: 'Active', payroll }])
    render(<PayrollView load={load} />)
    expect(await screen.findAllByText('Zhang San')).toHaveLength(2) // screen table and print table
    expect(load).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/), expect.any(AbortSignal))
    expect(screen.getAllByText('Total payable')).toHaveLength(2)
    expect(screen.getAllByText('2,175.00').length).toBeGreaterThan(0)
  })
})

describe('HR data provider', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <HrProvider>{children}</HrProvider>
  it('loads records, and saves only what changed, keeping the version in step', async () => {
    mockEmployees.list = [row()]
    mockApi.hrRecords.mockResolvedValue({ e1: { contract: [], leave: [], overtime: [], projectHistory: [], remark: [] } })
    mockApi.hrAdminRecords.mockResolvedValue({ e1: { salary: [], evaluation: [] } })
    mockApi.calendar.mockResolvedValue({ holidays: [], workingDays: [], revision: 0 })
    mockApi.updateEmployee.mockResolvedValue({ employee: row({ version: 2, phone: '1' }) })
    mockApi.replaceRecords.mockResolvedValue({ employee: row({ version: 3, phone: '1' }), records: { remark: [{ id: 'r', date: '2026-01-01', content: 'x', updatedAt: '' }] } })
    const { result } = renderHook(() => useHr(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(mockApi.hrAdminRecords).toHaveBeenCalled()
    const current = result.current.employees[0]
    await act(async () => {
      await result.current.saveEmployee({ ...current, phone: '1', remarks: [{ id: 'r', date: '2026-01-01', content: 'x', updatedAt: '' }] })
    })
    expect(mockApi.updateEmployee).toHaveBeenCalledWith('e1', 1, expect.objectContaining({ phone: '1' }))
    expect(mockApi.replaceRecords).toHaveBeenCalledTimes(1)
    expect(mockApi.replaceRecords).toHaveBeenCalledWith('e1', 'remark', 2, expect.any(Array))
  })
  it('never asks a member session for salary records', async () => {
    mockSession.user.role = 'member'
    mockEmployees.list = [row()]
    mockApi.hrRecords.mockResolvedValue({})
    mockApi.calendar.mockResolvedValue({ holidays: [], workingDays: [], revision: 0 })
    const { result } = renderHook(() => useHr(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(mockApi.hrAdminRecords).not.toHaveBeenCalled()
  })
})

describe('contract output (HR2 contractGenerator)', () => {
  const docx = (text: string) => {
    const zip = new PizZip()
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`)
    return new File([zip.generate({ type: 'uint8array' }) as Uint8Array<ArrayBuffer>], 'contract-local.docx')
  }
  const data = { employee: { fullName: 'Li Si' }, startDate: '2026-01-01', endDate: '2026-12-31', position: 'Supervisor', department: 'Hull', salary: 12000, currency: 'RMB', allowance: 500, project: 'VLEC' }
  it('fills the placeholders of a Word template', async () => {
    const out = await renderContract(docx('{name} {position} {totalSalary} {currency} {holiday}'), data)
    const xml = new PizZip(await readBuffer(out)).file('word/document.xml')!.asText()
    expect(xml).toContain('Li Si Supervisor 12,500 RMB 12')
  })
  it('refuses unknown placeholders and non-docx templates', async () => {
    await expect(renderContract(docx('{nope}'), data)).rejects.toThrow(/nope|template/i)
    await expect(renderContract(new File(['x'], 'a.pdf'), data)).rejects.toThrow(/docx/)
  })
})

describe('people directory (HR2 cards + drawer)', () => {
  it('shows people as cards with contract and leave, and opens the drawer from the card', async () => {
    const { MemoryRouter, Route, Routes } = await import('react-router-dom')
    const { default: DirectoryPage } = await import('../pages/DirectoryPage')
    mockSession.user.role = 'member'
    mockEmployees.list = [row(), row({ id: 'e2', fullName: 'Li Si', status: 'Resigned', resignationDate: '2025-01-31' })]
    mockApi.hrRecords.mockResolvedValue({
      e1: { contract: [{ id: 'c', startDate: '2024-01-01', endDate: '2099-12-31', type: 'Local', documentUrl: '' }], leave: [], overtime: [], projectHistory: [], remark: [] },
      e2: { contract: [], leave: [], overtime: [], projectHistory: [], remark: [] },
    })
    mockApi.calendar.mockResolvedValue({ holidays: [], workingDays: [], revision: 0 })
    render(
      <HrProvider>
        <MemoryRouter initialEntries={['/directory']}>
          <Routes>
            <Route path="/directory" element={<DirectoryPage view="active" />} />
            <Route path="/directory/:id" element={<DirectoryPage view="active" />} />
          </Routes>
        </MemoryRouter>
      </HrProvider>,
    )
    const card = (await screen.findByRole('heading', { name: 'Zhang San' })).closest('article')!
    expect(within(card).getByText('2099-12-31')).toBeInTheDocument()
    expect(within(card).getByText('12 days')).toBeInTheDocument()
    expect(screen.queryByText('Li Si')).not.toBeInTheDocument() // alumni live on /alumni
    fireEvent.click(card)
    expect(await screen.findByText('Employee dossier')).toBeInTheDocument()
    expect(screen.queryByText(/Delete record/)).not.toBeInTheDocument()
    expect(mockApi.hrAdminRecords).not.toHaveBeenCalled()
  })
})

describe('sign-in accounts', () => {
  const renderDirectory = async (path = '/directory') => {
    const { MemoryRouter, Route, Routes } = await import('react-router-dom')
    const { default: DirectoryPage } = await import('../pages/DirectoryPage')
    mockApi.hrRecords.mockResolvedValue({ e1: { contract: [], leave: [], overtime: [], projectHistory: [], remark: [] } })
    mockApi.calendar.mockResolvedValue({ holidays: [], workingDays: [], revision: 0 })
    return render(
      <HrProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/directory" element={<DirectoryPage view="active" />} />
            <Route path="/directory/:id" element={<DirectoryPage view="active" />} />
            <Route path="/alumni" element={<DirectoryPage view="resigned" />} />
            <Route path="/alumni/:id" element={<DirectoryPage view="resigned" />} />
          </Routes>
        </MemoryRouter>
      </HrProvider>,
    )
  }

  it('shows the temporary password once after Create Profile, for a member too', async () => {
    mockSession.user.role = 'member'
    mockEmployees.list = [row()]
    const created = row({ id: 'e9', fullName: 'John Doe', email: 'john.doe@pgnewbuilding.com', account: { userId: 'u9', username: 'john.doe', disableStatus: '' } })
    mockApi.createEmployee.mockImplementation(async () => {
      mockEmployees.list = [row(), created]
      return { employee: created, account: { status: 'created', username: 'john.doe', tempPassword: 'Temp-Pass-123', roles: { nbins: 'inspector' }, replayed: false, linkSaved: true } }
    })
    const view = await renderDirectory()
    fireEvent.click(await screen.findByRole('button', { name: /Add employee/ }))
    fireEvent.change(screen.getByLabelText('Full Name *'), { target: { value: 'John Doe' } })
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'john.doe' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Profile' }))
    const dialog = await screen.findByRole('dialog', { name: 'Account created for John Doe' })
    expect(within(dialog).getByTestId('temp-password')).toHaveTextContent('Temp-Pass-123')
    expect(within(dialog).getByText(/Shown only once\. Tell the new colleague in person/)).toBeInTheDocument()
    expect(within(dialog).getByText(/NBINS inspector access/)).toBeInTheDocument()
    expect(within(dialog).getAllByRole('button', { name: /^Copy/ })).toHaveLength(1)
    expect(within(dialog).getByRole('button', { name: 'Copy account details' })).toBeInTheDocument()
    expect(mockApi.createEmployee).toHaveBeenCalledWith(expect.objectContaining({ email: 'john.doe@pgnewbuilding.com' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('Temp-Pass-123')).not.toBeInTheDocument()
    view.unmount()
  })

  it('shows a notice when no account was made, and creates it from the drawer', async () => {
    mockSession.user.role = 'member'
    mockEmployees.list = [row({ email: 'zs@pgnewbuilding.com' })]
    mockApi.createAccount.mockResolvedValue({ employee: row({ email: 'zs@pgnewbuilding.com' }), account: { status: 'failed', error: 'username_taken' } })
    await renderDirectory('/directory/e1')
    expect(await screen.findByText('No sign-in account linked.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Create sign-in account/ }))
    await waitFor(() => expect(mockApi.createAccount).toHaveBeenCalledWith('e1'))
    expect(await screen.findByText(/no sign-in account was created for Zhang San\. The username zs is already taken/)).toBeInTheDocument()
  })

  it('tells the member that admins were asked to disable the account after a resignation, with Retry on failure', async () => {
    mockSession.user.role = 'member'
    const linked = { userId: 'u1', username: 'zs', disableStatus: '' as const }
    mockEmployees.list = [row({ account: linked })]
    const resigned = row({ version: 2, status: 'Resigned', resignationDate: '2026-06-30', account: { ...linked, disableStatus: 'failed' } })
    mockApi.updateEmployee.mockResolvedValue({ employee: resigned, account: { action: 'disable', status: 'failed', username: 'zs', error: 'unavailable' } })
    mockApi.retryDisableRequest.mockResolvedValue({ employee: { ...resigned, account: { ...linked, disableStatus: 'requested' } }, account: { action: 'disable', status: 'requested', username: 'zs' } })
    vi.spyOn(window, 'alert').mockImplementation(() => undefined)
    const wrapper = ({ children }: { children: ReactNode }) => <HrProvider>{children}</HrProvider>
    const { result } = renderHook(() => useHr(), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.saveEmployee({ ...result.current.employees[0], status: 'Resigned', resignationDate: '2026-06-30' })
    })
    expect(result.current.accountNotice).toMatchObject({ kind: 'disable', result: { status: 'failed' } })
    const { AccountNoticeBanner } = await import('../components/AccountPanel')
    const onRetry = vi.fn()
    const { rerender } = render(<AccountNoticeBanner notice={result.current.accountNotice!} busy={false} onRetry={onRetry} onDismiss={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent("Could not ask admins to disable zs's sign-in account.")
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalled()
    await act(async () => {
      await result.current.retryDisableRequest('e1')
    })
    rerender(<AccountNoticeBanner notice={result.current.accountNotice!} busy={false} onRetry={onRetry} onDismiss={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent("Admins were asked to disable zs's sign-in account.")
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })
})

describe('sign-in account lifecycle', () => {
  const renderDirectory = async (path = '/directory') => {
    const { MemoryRouter, Route, Routes } = await import('react-router-dom')
    const { default: DirectoryPage } = await import('../pages/DirectoryPage')
    mockApi.hrRecords.mockResolvedValue({ e1: { contract: [], leave: [], overtime: [], projectHistory: [], remark: [] } })
    mockApi.calendar.mockResolvedValue({ holidays: [], workingDays: [], revision: 0 })
    return render(
      <HrProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/directory" element={<DirectoryPage view="active" />} />
            <Route path="/directory/:id" element={<DirectoryPage view="active" />} />
            <Route path="/alumni" element={<DirectoryPage view="resigned" />} />
            <Route path="/alumni/:id" element={<DirectoryPage view="resigned" />} />
          </Routes>
        </MemoryRouter>
      </HrProvider>,
    )
  }
  const banner = async (notice: Parameters<typeof import('../components/AccountPanel').AccountNoticeBanner>[0]['notice'], domains?: string[]) => {
    const { AccountNoticeBanner } = await import('../components/AccountPanel')
    return render(<AccountNoticeBanner notice={notice} busy={false} domains={domains} onRetry={vi.fn()} onDismiss={vi.fn()} />)
  }
  const base = { employeeId: 'e1', fullName: 'Zhang San', email: 'zs@pgnewbuilding.com' }

  it('sends Create Profile once on a double click, and not again while the request is in flight', async () => {
    mockSession.user.role = 'member'
    mockEmployees.list = [row()]
    let finish!: (value: unknown) => void
    mockApi.createEmployee.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await renderDirectory()
    fireEvent.click(await screen.findByRole('button', { name: /Add employee/ }))
    fireEvent.change(screen.getByLabelText('Full Name *'), { target: { value: 'John Doe' } })
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'john.doe' } })
    const button = screen.getByRole('button', { name: 'Create Profile' })
    fireEvent.click(button)
    fireEvent.click(button)
    // While the request runs the form cannot be sent again (the dialog is hidden until it settles).
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Create Profile' })).not.toBeInTheDocument())
    expect(mockApi.createEmployee).toHaveBeenCalledTimes(1)
    const created = row({ id: 'e9', fullName: 'John Doe' })
    await act(async () => finish({ employee: created, account: { status: 'disabled' } }))
  })

  it('sends Create sign-in account once on a double click, and warns when the link was not saved', async () => {
    mockSession.user.role = 'member'
    mockEmployees.list = [row({ email: 'zs@pgnewbuilding.com' })]
    let finish!: (value: unknown) => void
    mockApi.createAccount.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    await renderDirectory('/directory/e1')
    const button = await screen.findByRole('button', { name: /Create sign-in account/ })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    expect(mockApi.createAccount).toHaveBeenCalledTimes(1)
    await act(async () =>
      finish({ employee: row(), account: { status: 'created', username: 'zs', tempPassword: 'Temp-9', roles: {}, replayed: true, linkSaved: false } }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Account created for Zhang San' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/Retry to save the link/)
  })

  it('does not offer an account for a resigned employee', async () => {
    mockEmployees.list = [row({ status: 'Resigned', resignationDate: '2026-01-31' })]
    await renderDirectory('/alumni/e1')
    expect(await screen.findByText('No sign-in account linked.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Create sign-in account/ })).not.toBeInTheDocument()
  })

  it('explains each outcome in plain words', async () => {
    let view = await banner({ ...base, kind: 'disable', result: { action: 'disable', status: 'not_linked' } })
    expect(screen.getByRole('alert')).toHaveTextContent('No linked sign-in account. Ask an admin to check Auth manually.')
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    view.unmount()
    view = await banner({ ...base, kind: 'disable', result: { action: 'withdraw', status: 'account_disabled', username: 'zs', withdrawn: true } })
    expect(screen.getByRole('alert')).toHaveTextContent("This person's sign-in account is disabled in Auth. Ask an admin to re-enable it.")
    view.unmount()
    view = await banner({ ...base, kind: 'disable', result: { action: 'delete', status: 'failed', username: 'zs', error: 'unavailable' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Disable zs in Auth manually.')
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    view.unmount()
    view = await banner({ ...base, kind: 'provision', result: { status: 'linked_existing', username: 'zs', accountDisabled: true, linkSaved: true } })
    expect(screen.getByRole('alert')).toHaveTextContent(/now linked; no new password was issued\. The account is disabled in Auth/)
    view.unmount()
    view = await banner({ ...base, kind: 'provision', result: { status: 'failed', error: 'email_domain_not_allowed' } }, ['pgnewbuilding.com', 'pg-sg.com'])
    expect(screen.getByRole('alert')).toHaveTextContent('only created for company emails (@pgnewbuilding.com, @pg-sg.com)')
    view.unmount()
  })

  it('tells the admin what happened to the account of a deleted employee', async () => {
    mockEmployees.list = [row({ account: { userId: 'u1', username: 'zs', disableStatus: '' } })]
    mockApi.deleteEmployee.mockResolvedValue({ ok: true, account: { action: 'delete', status: 'failed', username: 'zs', error: 'rate_limited' } })
    const wrapper = ({ children }: { children: ReactNode }) => <HrProvider>{children}</HrProvider>
    const { result } = renderHook(() => useHr(), { wrapper })
    await waitFor(() => expect(result.current.employees).toHaveLength(1))
    await act(async () => {
      await result.current.deleteEmployee('e1')
    })
    expect(result.current.accountNotice).toMatchObject({ kind: 'disable', fullName: 'Zhang San', result: { action: 'delete', status: 'failed', username: 'zs' } })
    mockApi.deleteEmployee.mockResolvedValue({ ok: true, account: { action: 'delete', status: 'not_linked' } })
    act(() => result.current.showAccountNotice(null))
    await act(async () => {
      await result.current.deleteEmployee('e1')
    })
    expect(result.current.accountNotice).toBeNull()
  })
})

describe('employee files (stored on the server)', () => {
  afterEach(cleanup)
  const stored = (id: string, name: string) => ({ id, kind: 'resume' as const, employeeId: 'e1', name, contentType: 'application/pdf', size: 2048, createdAt: '2026-12-01T08:00:00.000Z', createdBy: 'u1', url: `/api/employees/e1/files/${id}` })

  it('lists the files straight away, uploads, downloads and deletes', async () => {
    let files = [stored('cv-1', 'Li Si CV.pdf')]
    const service: EmployeeFileService = {
      list: vi.fn(async () => files),
      upload: vi.fn(async (_id: string, file: File) => { files = [stored('cv-2', file.name), ...files] }),
      remove: vi.fn(async (_id: string, fileId: string) => { files = files.filter((f) => f.id !== fileId) }),
      download: vi.fn(async () => undefined),
    }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<EmployeeFiles employeeId="e1" service={service} canEdit />)
    expect(await screen.findByRole('button', { name: 'Li Si CV.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2 KB · 2026-12-01')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Choose files to upload'), { target: { files: [new File(['x'], 'Certificate.png', { type: 'image/png' })] } })
    expect(await screen.findByRole('button', { name: 'Certificate.png' })).toBeInTheDocument()
    expect(service.upload).toHaveBeenCalledWith('e1', expect.any(File))

    fireEvent.click(screen.getByRole('button', { name: 'Download Li Si CV.pdf' }))
    expect(service.download).toHaveBeenCalledWith(expect.objectContaining({ id: 'cv-1' }))

    fireEvent.click(screen.getByRole('button', { name: 'Delete Li Si CV.pdf' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Li Si CV.pdf' })).not.toBeInTheDocument())
    expect(service.remove).toHaveBeenCalledWith('e1', 'cv-1')
  })

  it('is read-only without edit rights and shows a link kept from HR2', async () => {
    const service: EmployeeFileService = { list: vi.fn(async () => []), upload: vi.fn(), remove: vi.fn(), download: vi.fn() }
    render(<EmployeeFiles employeeId="e1" service={service} canEdit={false} legacyLink="https://dav.example.test/hr/cv2-2-e1-0f8fad5b-d9cb-469f-a165-70867728950e-Old%20CV.pdf" />)
    expect(await screen.findByRole('link', { name: 'Old CV.pdf' })).toHaveAttribute('href', 'https://dav.example.test/hr/cv2-2-e1-0f8fad5b-d9cb-469f-a165-70867728950e-Old%20CV.pdf')
    expect(screen.queryByRole('button', { name: /Upload files/ })).not.toBeInTheDocument()
    expect(screen.queryByText('No files yet.')).not.toBeInTheDocument()
  })
})
