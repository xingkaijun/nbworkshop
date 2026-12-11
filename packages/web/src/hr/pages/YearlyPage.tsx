import { YearlyRecordView } from '../components/YearlyRecordView'
import { HrPage } from '../components/HrPage'
import { useHr } from '../hr-data'

/** HR2's Yearly record (年历): a 12-month calendar per person with leave and overtime, printable on one A4 page. */
export default function YearlyPage() {
  const hr = useHr()
  return (
    <HrPage view="yearly">
      {hr.error && <p role="alert" className="alertBanner danger">{hr.error}</p>}
      {hr.loading ? <p role="status" className="p-6">Loading…</p> : <YearlyRecordView employees={hr.employees} holidays={hr.holidays} workingDays={hr.workingDays} />}
    </HrPage>
  )
}
