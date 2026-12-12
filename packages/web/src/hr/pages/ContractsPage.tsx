import { ContractGenerator } from '../components/ContractGenerator'
import { HrPage } from '../components/HrPage'
import { useHr } from '../hr-data'
import { EmployeeStatus } from '../types'

/** HR2's contract generator: fill a Word template ({placeholders}) for an active employee and download the .docx. Admin only (guarded by the route in App.tsx; the server refuses template changes to members). */
export default function ContractsPage() {
  const hr = useHr()
  return (
    <HrPage view="contract">
      {hr.error && <p role="alert" className="alertBanner danger">{hr.error}</p>}
      {hr.loading ? (
        <p role="status" className="p-6">Loading contract tools…</p>
      ) : (
        <ContractGenerator employees={hr.employees.filter((e) => e.status === EmployeeStatus.ACTIVE)} />
      )}
    </HrPage>
  )
}
