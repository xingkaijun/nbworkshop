import { HrPage } from '../components/HrPage'
import { PayrollView } from '../components/PayrollView'

/** HR2's payroll sheet. Admin only (guarded by the route in App.tsx): the server refuses /api/payroll to members as well. */
export default function PayrollPage() {
  return (
    <HrPage view="payroll">
      <PayrollView />
    </HrPage>
  )
}
