import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShipParticulars } from '@nbw/shared'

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
      conflicts: [],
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
    shipNames: vi.fn(() => Promise.resolve({})),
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

import { Layout } from '../components/Layout'
import ActivityPage from '../pages/ActivityPage'
import ShipParticularsPage from '../pages/ShipParticularsPage'
import ShipsPage from '../pages/ShipsPage'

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
    expect(optionTexts).toEqual(['Everything', 'Employee', 'Assignment', 'Ship', 'Project', 'Fleet (Manager & DPA)', 'Holiday calendar', 'Contract template', 'Import'])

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

      const brandLink = screen.getByRole('link', { name: 'NB Workbench home' })
      expect(brandLink).toHaveAttribute('href', '/board')

      // Sign out lives in the account menu, which opens from the name chip.
      expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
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
