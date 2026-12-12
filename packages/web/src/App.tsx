import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import type { AppRole } from '@nbw/shared'
import { AuthGate, useSession } from './auth-context'
import { BoardProvider } from './board/state/AppContext'
import { Layout } from './components/Layout'
import { EmployeesProvider, useEmployees } from './employees-context'
import { HrProvider } from './hr/hr-data'

const BoardPage = lazy(() => import('./pages/BoardPage'))
const ShipsPage = lazy(() => import('./pages/ShipsPage'))
const ShipParticularsPage = lazy(() => import('./pages/ShipParticularsPage'))
const DirectoryPage = lazy(() => import('./hr/pages/DirectoryPage'))
const AttendancePage = lazy(() => import('./hr/pages/AttendancePage'))
const YearlyPage = lazy(() => import('./hr/pages/YearlyPage'))
const ContractsPage = lazy(() => import('./hr/pages/ContractsPage'))
const PayrollPage = lazy(() => import('./hr/pages/PayrollPage'))
const HrSettingsPage = lazy(() => import('./hr/pages/HrSettingsPage'))
const ActivityPage = lazy(() => import('./pages/ActivityPage'))

const page = (element: ReactNode) => <Suspense fallback={<p role="status" className="nbw-center">Loading…</p>}>{element}</Suspense>

/** Route guard: other roles are sent to the directory before the page (or its code) loads. The server refuses their API calls too. */
export function RequireRole({ role, children }: { role: AppRole; children: ReactNode }) {
  const session = useSession()
  if (session.user.role !== role) return <Navigate to="/directory" replace />
  return <>{children}</>
}
const adminPage = (element: ReactNode) => <RequireRole role="admin">{page(element)}</RequireRole>

// A data router, so pages can block navigation while they hold unsaved edits (ship particulars).
const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/board/schedule" replace /> },
      { path: 'board', element: <Navigate to="/board/schedule" replace /> },
      { path: 'board/:page', element: page(<BoardPage />) },
      { path: 'ships', element: page(<ShipsPage />) },
      { path: 'ships/:shipId', element: page(<ShipParticularsPage />) },
      // HR (ported from HR2): directory and alumni with the employee drawer, attendance, yearly record, contracts, payroll.
      { path: 'directory', element: page(<DirectoryPage view="active" />) },
      { path: 'directory/:id', element: page(<DirectoryPage view="active" />) },
      { path: 'alumni', element: page(<DirectoryPage view="resigned" />) },
      { path: 'alumni/:id', element: page(<DirectoryPage view="resigned" />) },
      { path: 'attendance', element: page(<AttendancePage />) },
      { path: 'yearly', element: page(<YearlyPage />) },
      { path: 'contracts', element: adminPage(<ContractsPage />) },
      { path: 'payroll', element: adminPage(<PayrollPage />) },
      { path: 'hr-calendar', element: page(<HrSettingsPage />) },
      { path: 'activity', element: page(<ActivityPage />) },
      { path: '*', element: <Navigate to="/board/schedule" replace /> },
    ],
  },
])

/** The board lives above the routes so every page shares one state, one undo history and one pending save. */
function Workspace() {
  const { employees } = useEmployees()
  return (
    <BoardProvider employees={employees}>
      <HrProvider>
        <RouterProvider router={router} />
      </HrProvider>
    </BoardProvider>
  )
}

export default function App() {
  return (
    <AuthGate>
      <EmployeesProvider>
        <Workspace />
      </EmployeesProvider>
    </AuthGate>
  )
}
