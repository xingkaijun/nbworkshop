import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmployeeRow, ShipParticulars } from '@nbw/shared'

// 使用 vi.hoisted 提前初始化 mock 对象，确保 vi.mock 工厂提升后可安全访问
const { mockPut, mockClearSnapshots, mockSession, mockState, mockApi } = vi.hoisted(() => ({
  mockPut: vi.fn(),
  mockClearSnapshots: vi.fn(),
  mockSession: {
    user: { id: 'u1', name: 'Tester', role: 'admin' as const },
    logoutUrl: '/logout',
    canSeeSalary: true,
    canEditParticulars: true,
  },
  mockState: {
    app: {
      data: {
        version: 3,
        projects: [{ id: 'p1', name: 'Series A', color: '#0f766e', order: 0, active: true }],
        ships: [
          { id: 's1', projectId: 'p1', hullNumber: 'H9101', startDate: '2026-01-01', dockInDate: '2026-03-01', dockOutDate: '2026-05-01', deliveryDate: '2026-08-01', order: 0 },
          { id: 's2', projectId: 'p1', hullNumber: 'H9102', startDate: '2026-02-01', dockInDate: '2026-04-01', dockOutDate: '2026-06-01', deliveryDate: '2026-09-01', order: 1 },
        ],
        assignments: [],
      },
      save: { state: 'saved', message: '' },
      canUndo: false,
      undo: vi.fn(),
      reload: vi.fn(),
      saveNow: vi.fn(),
      resolveConflict: vi.fn(),
      deleteProject: vi.fn(),
      deleteShip: vi.fn(),
      upsertProject: vi.fn(),
      upsertShip: vi.fn(),
      replaceShips: vi.fn(),
    } as any,
  },
  mockApi: {
    employee: vi.fn(),
    createEmployee: vi.fn(),
    updateEmployee: vi.fn(),
    replaceRecords: vi.fn(),
    particulars: vi.fn(),
    fleetParticulars: vi.fn(),
    saveParticulars: vi.fn(),
    saveFleetParticulars: vi.fn(),
    audit: vi.fn(),
  },
}))

vi.mock('../auth-context', () => ({
  useSession: () => mockSession,
}))

vi.mock('../employees-context', () => ({
  useEmployees: () => ({ employees: [], loading: false, error: '', reload: vi.fn(), put: mockPut }),
}))

vi.mock('../board/state/AppContext', () => ({
  useApp: () => mockState.app,
}))

vi.mock('../board/utils/snapshots', () => ({
  clearSnapshots: (...args: unknown[]) => mockClearSnapshots(...args),
}))

vi.mock('../api', () => ({
  api: mockApi,
}))

import { EmployeeDialog } from '../components/EmployeeDialog'
import { Layout } from '../components/Layout'
import ActivityPage from '../pages/ActivityPage'
import ShipParticularsPage from '../pages/ShipParticularsPage'
import ShipsPage from '../pages/ShipsPage'

const baseEmployee = (overrides: Partial<EmployeeRow> = {}): EmployeeRow => ({
  id: 'e1',
  version: 1,
  updatedAt: '2026-06-01T08:00:00.000Z',
  updatedBy: 'u1',
  fullName: 'Zhang San',
  department: 'Hull',
  position: 'Supervisor',
  status: 'Active',
  annualLeaveEntitlement: 12,
  projectId: 'p1',
  joiningDate: '2024-01-01',
  resignationDate: '',
  phone: '13800000000',
  email: 'zs@example.com',
  personalEmail: '',
  birthday: '1990-01-01',
  address: '',
  doorCardNumber: '',
  idNumber: '',
  passport: '',
  photoUrl: '',
  resumeUrl: '',
  employmentBreaks: [],
  ...overrides,
})

const makeSheet = (shipId: string, shipName: string, version = 1): ShipParticulars => ({
  shipId,
  version,
  fields: {
    shipName: { value: shipName, updatedAt: '2026-06-01T08:00:00.000Z', updatedBy: 'u1', updatedByName: 'Tester' },
  },
  custom: [],
})

describe('forms & pages fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.app = {
      ...mockState.app,
      save: { state: 'saved', message: '' },
    }
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('validates empty annual leave entitlement and blocks submit', async () => {
    const onClose = vi.fn()
    render(<EmployeeDialog employeeId={null} onClose={onClose} />)

    const leaveInput = screen.getByLabelText('Annual leave (days)') as HTMLInputElement
    fireEvent.change(leaveInput, { target: { value: '' } })
    expect(leaveInput.value).toBe('')

    fireEvent.click(screen.getByRole('button', { name: 'Add employee' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Please enter annual leave entitlement (0–366).')
    expect(mockApi.createEmployee).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('filters resumeUrl protocol and only renders Open link for http/https', () => {
    render(<EmployeeDialog employeeId={null} onClose={vi.fn()} />)
    const resumeInput = screen.getByLabelText('Résumé URL')

    fireEvent.change(resumeInput, { target: { value: 'javascript:alert(1)' } })
    expect(screen.queryByRole('link', { name: 'Open' })).not.toBeInTheDocument()

    fireEvent.change(resumeInput, { target: { value: '  https://example.com/cv.pdf  ' } })
    const link = screen.getByRole('link', { name: 'Open' })
    expect(link).toHaveAttribute('href', 'https://example.com/cv.pdf')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('preserves unsaved profile edits when saving child records and confirms before discarding on tab switch or close', async () => {
    const emp = baseEmployee()
    mockApi.employee.mockResolvedValue({ employee: emp, records: { projectHistory: [] } })
    const updatedEmp = baseEmployee({ version: 2, updatedAt: '2026-06-02T09:00:00.000Z' })
    mockApi.replaceRecords.mockResolvedValue({
      employee: updatedEmp,
      records: { projectHistory: [{ id: 'ph1', projectId: 'VLEC', startDate: '2026-06-01', endDate: '', notes: '' }] },
    })

    const confirmSpy = vi.spyOn(window, 'confirm')
    const onClose = vi.fn()
    render(<EmployeeDialog employeeId="e1" onClose={onClose} />)

    const nameInput = (await screen.findByLabelText('Full name')) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: 'Zhang San Edited' } })

    // 有未保存资料改动时切页签，用户取消则留在 Profile
    confirmSpy.mockReturnValueOnce(false)
    fireEvent.click(screen.getByRole('button', { name: 'Project history' }))
    expect(confirmSpy).toHaveBeenCalledWith('Discard unsaved changes?')
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Zhang San Edited')

    // 确认放弃后切到 Project history 并重置 Profile 改动
    confirmSpy.mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'Project history' }))
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()

    // 新增未保存子记录后尝试按 Escape 关闭应弹出提醒
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    confirmSpy.mockReturnValueOnce(false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(confirmSpy).toHaveBeenLastCalledWith('Discard unsaved changes?')
    expect(onClose).not.toHaveBeenCalled()

    // 保存子记录后等待 Save 按钮恢复禁用（表示保存完成且脏状态已清除）
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockApi.replaceRecords).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled())

    fireEvent.click(screen.getByRole('button', { name: 'Profile' }))
    expect(confirmSpy).toHaveBeenCalledTimes(3)
    expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Zhang San')
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Unsaved Draft' } })

    // 确认关闭
    confirmSpy.mockReturnValueOnce(true)
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    expect(confirmSpy).toHaveBeenCalledTimes(4)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('clears previous ship sheet and draft immediately when switching ship routes', async () => {
    let resolveS2!: (v: ShipParticulars) => void
    mockApi.particulars.mockImplementation((id: string) => {
      if (id === 's1') return Promise.resolve(makeSheet('s1', 'MV Alpha'))
      return new Promise<ShipParticulars>((resolve) => {
        resolveS2 = resolve
      })
    })
    mockApi.fleetParticulars.mockResolvedValue({ shipId: '*fleet*', version: 1, fields: {}, custom: [] })

    const router = createMemoryRouter(
      [{ path: '/ships/:shipId', element: <ShipParticularsPage /> }],
      { initialEntries: ['/ships/s1'] },
    )
    render(<RouterProvider router={router} />)

    expect((await screen.findAllByText('MV Alpha')).length).toBeGreaterThan(0)

    // 切换到另一艘船 s2，在 s2 数据返回前不应残留 s1 的船名
    await act(async () => {
      await router.navigate('/ships/s2')
    })
    expect(screen.queryByText('MV Alpha')).not.toBeInTheDocument()
    expect(screen.getByText('Loading the sheet…')).toBeInTheDocument()

    resolveS2(makeSheet('s2', 'MV Beta'))
    expect((await screen.findAllByText('MV Beta')).length).toBeGreaterThan(0)
  })

  it('renders all entity filter options and aborts stale requests in ActivityPage', async () => {
    const signals: AbortSignal[] = []
    let rejectFirst!: (err: unknown) => void
    let resolveSecond!: (rows: any[]) => void

    mockApi.audit.mockImplementation((params: { entity?: string }, signal: AbortSignal) => {
      signals.push(signal)
      if (!params.entity) {
        return new Promise((_res, rej) => {
          rejectFirst = rej
        })
      }
      return new Promise((res) => {
        resolveSecond = res
      })
    })

    render(<ActivityPage />)

    const select = screen.getByRole('combobox')
    const optionTexts = Array.from(select.querySelectorAll('option')).map((o) => o.textContent)
    expect(optionTexts).toEqual(['Everything', 'Employee', 'Assignment', 'Ship', 'Project', 'Fleet (Manager & DPA)', 'Import'])

    // 切换筛选条件会中止首次未完成请求，且忽略 AbortError 不展示错误横幅
    fireEvent.change(select, { target: { value: 'fleet' } })
    expect(signals[0].aborted).toBe(true)

    rejectFirst(new DOMException('Aborted', 'AbortError'))
    resolveSecond([{ id: 1, at: '2026-06-01T10:00:00.000Z', userId: 'u1', userName: 'Tester', role: 'admin', action: 'update', entity: 'fleet', entityId: 'fleet', summary: 'Updated fleet DPA' }])

    expect(await screen.findByText('Updated fleet DPA')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('handles loading and load-error states cleanly in ShipsPage', () => {
    mockState.app = { ...mockState.app, save: { state: 'loading', message: '' } }
    const { rerender } = render(
      <MemoryRouter>
        <ShipsPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.getByRole('button', { name: 'Project' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Ship' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Paste from Excel' })).toBeDisabled()

    mockState.app = {
      ...mockState.app,
      data: { version: 3, projects: [], ships: [], assignments: [] },
      save: { state: 'load-error', message: 'Network offline' },
    }
    rerender(
      <MemoryRouter>
        <ShipsPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the board: Network offline')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(screen.queryByText('No projects yet')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Project' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Paste from Excel' })).toBeDisabled()
  })

  it('uses SPA Link for brand home and clears snapshots on sign out in Layout', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const originalLocation = window.location
    const assignMock = vi.fn()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, origin: 'http://localhost:3000', assign: assignMock },
    })

    try {
      render(
        <MemoryRouter>
          <Layout />
        </MemoryRouter>,
      )

      const brandLink = screen.getByRole('link', { name: 'NB Workshop home' })
      expect(brandLink).toHaveAttribute('href', '/board')

      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
      expect(mockClearSnapshots).toHaveBeenCalledTimes(1)
      expect(assignMock).toHaveBeenCalledWith('http://localhost:3000/logout')
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      })
    }
  })
})
