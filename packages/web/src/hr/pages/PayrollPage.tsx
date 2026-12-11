import { Navigate } from 'react-router-dom'
import { useSession } from '../../auth-context'
import { HrPage } from '../components/HrPage'
import { PayrollView } from '../components/PayrollView'

/** HR2's payroll sheet. Admin only: the server refuses /api/payroll to members as well. */
export default function PayrollPage() {
  const session = useSession()
  if (session.user.role !== 'admin') return <Navigate to="/directory" replace />
  return (
    <HrPage view="payroll">
      <PayrollView />
    </HrPage>
  )
}
