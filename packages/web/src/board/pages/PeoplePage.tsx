import { AlertTriangle, BriefcaseBusiness, Cloud, Search, UserCheck, UserRound, UserX } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PageMeta } from '../../components/PageMeta'
import { useApp } from '../state/AppContext'
import type { AssignmentConflict } from '../types'

interface PeoplePageProps {
  conflicts: AssignmentConflict[]
}

// Read-only roster: people are the employees in the Directory; this page offers no add / edit / delete.

export const PeoplePage = ({ conflicts }: PeoplePageProps) => {
  const { data } = useApp()
  const [search, setSearch] = useState('')
  const [specialtyFilter, setSpecialtyFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')

  const specialties = useMemo(
    () => [...new Set(data.people.map((person) => person.specialty).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en')),
    [data.people],
  )
  const conflictCountByPerson = useMemo(() => {
    const counts = new Map<string, number>()
    conflicts.forEach((conflict) => counts.set(conflict.personId, (counts.get(conflict.personId) ?? 0) + 1))
    return counts
  }, [conflicts])
  const assignmentCountByPerson = useMemo(() => {
    const counts = new Map<string, number>()
    data.assignments.forEach((assignment) => counts.set(assignment.personId, (counts.get(assignment.personId) ?? 0) + 1))
    return counts
  }, [data.assignments])

  const visiblePeople = [...data.people]
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh-CN'))
    .filter((person) => !search || `${person.name} ${person.specialty} ${person.note}`.toLowerCase().includes(search.toLowerCase()))
    .filter((person) => specialtyFilter === 'all' || person.specialty === specialtyFilter)
    .filter((person) => statusFilter === 'all' || (statusFilter === 'active' ? person.active : !person.active))

  return (
    <div className="page people-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">Roster · from the Directory</span>
          <h1>People <em>roster</em></h1>
          <p>The roster is the employee list. To add or change people, use the Directory.</p>
        </div>
        <PageMeta />
      </header>

      <div className="people-stat-strip">
        <div><UserCheck size={18} /><span><strong>{data.people.filter((person) => person.active).length}</strong>Available</span></div>
        <div><UserX size={18} /><span><strong>{data.people.filter((person) => !person.active).length}</strong>Inactive</span></div>
        <div><BriefcaseBusiness size={18} /><span><strong>{specialties.length}</strong>Disciplines</span></div>
        <div className={conflicts.length ? 'stat-warning' : ''}><AlertTriangle size={18} /><span><strong>{new Set(conflicts.map((conflict) => conflict.personId)).size}</strong>In conflict</span></div>
      </div>

      <section className="people-toolbar">
        <label className="search-control"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, discipline or note" /></label>
        <label className="compact-field"><span>Discipline</span><select value={specialtyFilter} onChange={(event) => setSpecialtyFilter(event.target.value)}><option value="all">All disciplines</option>{specialties.map((specialty) => <option key={specialty} value={specialty}>{specialty}</option>)}</select></label>
        <label className="compact-field"><span>Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">All</option><option value="active">Available</option><option value="inactive">Inactive</option></select></label>
      </section>

      {data.people.length === 0 ? (
        <div className="empty-state-panel people-empty-state">
          <div className="empty-avatar-stack"><span>A</span><span>B</span><span>C</span></div>
          <h2>No people yet</h2>
          <p>People come from the Directory. Add employees there first.</p>
        </div>
      ) : (
        <div className="people-table-wrap">
          <table className="people-table">
            <thead><tr><th>Person</th><th>Discipline</th><th>Status</th><th>Assignments</th><th>Conflicts</th><th>Note</th></tr></thead>
            <tbody>
              {visiblePeople.map((person) => {
                const assignmentCount = assignmentCountByPerson.get(person.id) ?? 0
                const conflictCount = conflictCountByPerson.get(person.id) ?? 0
                return (
                  <tr key={person.id} className={person.active ? '' : 'is-inactive'}>
                    <td><div className="table-person"><span className="person-avatar large">{person.name.slice(0, 1)}</span><strong>{person.name}</strong></div></td>
                    <td><span className="specialty-badge">{person.specialty || '—'}</span></td>
                    <td><span className={`status-pill ${person.active ? 'active' : 'inactive'}`}>{person.active ? <UserCheck size={13} /> : <UserX size={13} />}{person.active ? 'Available' : 'Inactive'}</span></td>
                    <td><strong className="numeric-cell">{assignmentCount}</strong></td>
                    <td>{conflictCount ? <span className="conflict-pill"><AlertTriangle size={13} />{conflictCount}</span> : <span className="muted-cell">—</span>}</td>
                    <td className="note-cell">{person.note || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {visiblePeople.length === 0 && <div className="table-empty"><UserRound size={18} />No people match the current filters.</div>}
        </div>
      )}

      <div className="sync-note people-readonly-note">
        <Cloud size={15} />
        <div>
          <strong>Where people data comes from (read-only)</strong>
          <p>Name, department (shown as discipline), position (shown as note) and employment status come from the employee records. Resigned employees show as inactive. The board never changes employee records.</p>
        </div>
      </div>
    </div>
  )
}
