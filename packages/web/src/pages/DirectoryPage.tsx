import { Plus, Search, UserCheck, UserX } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { DEPARTMENTS } from '@nbw/shared'
import { useEmployees } from '../employees-context'
import { EmployeeDialog } from '../components/EmployeeDialog'

type StatusFilter = 'Active' | 'Resigned' | 'all'

/** The employee list. A row opens the employee; the id is in the URL (/directory/:id) so a link opens the same person. */
export default function DirectoryPage() {
  const { employees, loading, error, reload } = useEmployees()
  const { id } = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('all')
  const [status, setStatus] = useState<StatusFilter>('Active')
  const [creating, setCreating] = useState(false)

  const departments = useMemo(() => [...new Set([...DEPARTMENTS, ...employees.map((e) => e.department)])].sort(), [employees])
  const visible = employees
    .filter((e) => status === 'all' || e.status === status)
    .filter((e) => department === 'all' || e.department === department)
    .filter((e) => !search || `${e.fullName} ${e.position} ${e.department} ${e.projectId}`.toLowerCase().includes(search.toLowerCase()))
  const active = employees.filter((e) => e.status === 'Active').length

  return (
    <div className="page directory-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">Workforce directory</span>
          <h1>People <em>on site</em></h1>
          <p>Everyone who works, or has worked, on the newbuilding projects. The resource board takes its people from this list.</p>
        </div>
        <div className="ships-actions">
          <button className="button primary" type="button" onClick={() => setCreating(true)}><Plus size={15} />Add employee</button>
        </div>
      </header>

      <div className="people-stat-strip">
        <div><UserCheck size={18} /><span><strong>{active}</strong>Active</span></div>
        <div><UserX size={18} /><span><strong>{employees.length - active}</strong>Resigned</span></div>
      </div>

      <section className="people-toolbar">
        <label className="search-control"><Search size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, position, department or project" aria-label="Search employees" /></label>
        <label className="compact-field"><span>Department</span><select value={department} onChange={(e) => setDepartment(e.target.value)}><option value="all">All departments</option>{departments.map((d) => <option key={d}>{d}</option>)}</select></label>
        <label className="compact-field"><span>Status</span><select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}><option value="Active">Active</option><option value="Resigned">Resigned</option><option value="all">All</option></select></label>
      </section>

      {error && (
        <div className="board-alert is-error" role="alert"><span>{error}</span><button className="button primary" type="button" onClick={reload}>Retry</button></div>
      )}
      {loading && employees.length === 0 ? (
        <p role="status">Loading…</p>
      ) : (
        <div className="people-table-wrap">
          <table className="people-table">
            <thead><tr><th>Person</th><th>Department</th><th>Position</th><th>Project</th><th>Joined</th><th>Status</th></tr></thead>
            <tbody>
              {visible.map((e) => (
                <tr key={e.id} className={`is-clickable${e.status === 'Active' ? '' : ' is-inactive'}`} onClick={() => navigate(`/directory/${encodeURIComponent(e.id)}`)}>
                  <td>
                    <div className="table-person">
                      <span className="person-avatar large">{e.fullName.slice(0, 1)}</span>
                      <button className="link-button" type="button" onClick={(ev) => { ev.stopPropagation(); navigate(`/directory/${encodeURIComponent(e.id)}`) }}><strong>{e.fullName}</strong></button>
                    </div>
                  </td>
                  <td><span className="specialty-badge">{e.department}</span></td>
                  <td>{e.position}</td>
                  <td className="note-cell">{e.projectId || '—'}</td>
                  <td className="numeric-cell">{e.joiningDate || '—'}</td>
                  <td><span className={`status-pill ${e.status === 'Active' ? 'active' : 'inactive'}`}>{e.status === 'Active' ? <UserCheck size={13} /> : <UserX size={13} />}{e.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 && <div className="table-empty">{employees.length === 0 ? 'No employees yet. Add the first one, or import your HR2 data (see DEPLOY.md).' : 'No one matches the current filters.'}</div>}
        </div>
      )}

      {id && <EmployeeDialog key={id} employeeId={id} onClose={() => navigate('/directory')} />}
      {creating && <EmployeeDialog employeeId={null} onClose={() => setCreating(false)} />}
    </div>
  )
}
