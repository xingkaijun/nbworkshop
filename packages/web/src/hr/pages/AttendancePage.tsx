import { CalendarDays } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AttendanceView } from '../components/AttendanceView'
import { HrPage, SaveBanner } from '../components/HrPage'
import { useHr } from '../hr-data'

/** HR2's Attendance view (monthly register). Holidays and make-up days are edited on the calendar page. */
export default function AttendancePage() {
  const hr = useHr()
  return (
    <HrPage view="attendance" banner={<SaveBanner saving={hr.saving} message={hr.message} onDismiss={hr.clearMessage} />}>
      {hr.error && <p role="alert" className="alertBanner danger">{hr.error}</p>}
      {hr.loading ? (
        <p role="status" className="p-6">Loading…</p>
      ) : (
        <AttendanceView employees={hr.employees} holidays={hr.holidays} workingDays={hr.workingDays} onUpdate={hr.saving ? undefined : hr.saveEmployee} />
      )}
      <p className="helperText print-hidden">
        <Link to="/hr-calendar" className="textAction"><CalendarDays className="w-3 h-3" /> Holidays &amp; make-up working days</Link>
      </p>
    </HrPage>
  )
}
