import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { AuthGate } from './auth-context'
import { BoardProvider } from './board/state/AppContext'
import { Layout } from './components/Layout'
import { EmployeesProvider, useEmployees } from './employees-context'

const BoardPage = lazy(() => import('./pages/BoardPage'))
const ShipsPage = lazy(() => import('./pages/ShipsPage'))
const ShipParticularsPage = lazy(() => import('./pages/ShipParticularsPage'))
const DirectoryPage = lazy(() => import('./pages/DirectoryPage'))
const ActivityPage = lazy(() => import('./pages/ActivityPage'))

const page = (element: ReactNode) => <Suspense fallback={<p role="status" className="nbw-center">Loading…</p>}>{element}</Suspense>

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
      { path: 'directory', element: page(<DirectoryPage />) },
      { path: 'directory/:id', element: page(<DirectoryPage />) },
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
      <RouterProvider router={router} />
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
