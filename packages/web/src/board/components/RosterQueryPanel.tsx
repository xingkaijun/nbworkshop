import { ClipboardCheck, ClipboardList, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../state/AppContext'
import type { Assignment, Project, Person } from '../types'
import { formatDate, inclusiveDays, maxIso, minIso, todayIso, addDays } from '../utils/date'

interface RosterQueryPanelProps {
  onClose: () => void
}

interface PersonRoster {
  person: Person
  /** Each assignment period overlapping the query window (clipped to the window) */
  periods: Array<{ start: string; end: string }>
  days: number
}

interface ProjectRoster {
  project: Project
  people: PersonRoster[]
}

const overlapsWindow = (assignment: Assignment, start: string, end: string): boolean =>
  assignment.startDate <= end && start <= assignment.endDate

const clipToWindow = (assignment: Assignment, start: string, end: string) => ({
  start: maxIso(assignment.startDate, start),
  end: minIso(assignment.endDate, end),
})

const mergePeriods = (periods: Array<{ start: string; end: string }>): Array<{ start: string; end: string }> => {
  const sorted = [...periods].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end))
  const merged: Array<{ start: string; end: string }> = []
  for (const period of sorted) {
    const last = merged.at(-1)
    if (last && period.start <= addDays(last.end, 1)) {
      if (period.end > last.end) last.end = period.end
    } else {
      merged.push({ ...period })
    }
  }
  return merged
}

const copyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fails outside https; fall back to the approach below
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const ok = document.execCommand('copy')
    textarea.remove()
    return ok
  } catch {
    return false
  }
}

export const RosterQueryPanel = ({ onClose }: RosterQueryPanelProps) => {
  const { data } = useApp()
  const [startDate, setStartDate] = useState(todayIso())
  const [endDate, setEndDate] = useState(addDays(todayIso(), 30))
  const [projectFilter, setProjectFilter] = useState('all')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const validRange = Boolean(startDate && endDate)
  const windowStart = validRange ? minIso(startDate, endDate) : ''
  const windowEnd = validRange ? maxIso(startDate, endDate) : ''

  const rosters = useMemo<ProjectRoster[]>(() => {
    if (!validRange) return []
    const personById = new Map(data.people.map((person) => [person.id, person]))
    return [...data.projects]
      .sort((a, b) => a.order - b.order)
      .filter((project) => projectFilter === 'all' || project.id === projectFilter)
      .map((project) => {
        const byPerson = new Map<string, Assignment[]>()
        data.assignments
          .filter((assignment) => assignment.projectId === project.id && overlapsWindow(assignment, windowStart, windowEnd))
          .forEach((assignment) => {
            byPerson.set(assignment.personId, [...(byPerson.get(assignment.personId) ?? []), assignment])
          })
        const people: PersonRoster[] = [...byPerson.entries()]
          .map(([personId, list]) => {
            const periods = mergePeriods(list.map((assignment) => clipToWindow(assignment, windowStart, windowEnd)))
            const days = periods.reduce((sum, period) => sum + inclusiveDays(period.start, period.end), 0)
            const person = personById.get(personId)
            return person ? { person, periods, days } : null
          })
          .filter((item): item is PersonRoster => item !== null)
          .sort(
            (a, b) =>
              a.person.specialty.localeCompare(b.person.specialty, 'en') ||
              a.person.name.localeCompare(b.person.name, 'en'),
          )
        return { project, people }
      })
      .filter((roster) => roster.people.length > 0)
  }, [data.projects, data.assignments, data.people, projectFilter, windowStart, windowEnd, validRange])

  const totals = useMemo(() => {
    const lineCount = rosters.reduce((sum, roster) => sum + roster.people.length, 0)
    const personIds = new Set(rosters.flatMap((roster) => roster.people.map((item) => item.person.id)))
    return { projects: rosters.length, lines: lineCount, people: personIds.size }
  }, [rosters])

  const buildText = (): string => {
    const lines: string[] = [`Assigned roster (${formatDate(windowStart)} — ${formatDate(windowEnd)})`, '']
    rosters.forEach((roster) => {
      lines.push(`■ ${roster.project.name} (${roster.people.length} ${roster.people.length === 1 ? 'person' : 'people'})`)
      roster.people.forEach(({ person, periods, days }) => {
        const periodText = periods.map((period) => `${formatDate(period.start)}–${formatDate(period.end)}`).join(', ')
        const specialty = person.specialty || 'No discipline'
        const inactive = person.active ? '' : ' (inactive)'
        lines.push(`· ${person.name}${inactive} (${specialty}) ${periodText}, ${days} days total`)
      })
      lines.push('')
    })
    lines.push(`Total: ${totals.projects} projects · ${totals.lines} assignments · ${totals.people} people`)
    return lines.join('\n')
  }

  const handleCopy = async () => {
    if (!rosters.length) return
    setCopied(await copyText(buildText()))
    window.setTimeout(() => setCopied(false), 2600)
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel small-modal" role="dialog" aria-modal="true" aria-labelledby="roster-panel-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Assignment report</span>
            <h2 id="roster-panel-title">Assigned roster lookup</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        <div className="modal-body roster-body">
          <div className="roster-controls">
            <label className="compact-field">
              <span>From</span>
              <input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
            </label>
            <label className="compact-field">
              <span>To</span>
              <input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
            </label>
            <label className="compact-field">
              <span>Project</span>
              <select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}>
                <option value="all">All projects</option>
                {[...data.projects].sort((a, b) => a.order - b.order).map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </label>
          </div>

          {!validRange ? (
            <div className="roster-empty"><ClipboardList size={22} />Please select a start and end date.</div>
          ) : rosters.length === 0 ? (
            <div className="roster-empty"><ClipboardList size={22} />No assignments in this date range.</div>
          ) : (
            <div className="roster-results">
              {rosters.map((roster) => (
                <div className="roster-project" key={roster.project.id}>
                  <div className="roster-project-head">
                    <span className="project-dot" style={{ background: roster.project.color }} />
                    <strong>{roster.project.name}</strong>
                    <em>{roster.people.length} {roster.people.length === 1 ? 'person' : 'people'}</em>
                  </div>
                  {roster.people.map(({ person, periods, days }) => (
                    <div className={`roster-person ${person.active ? '' : 'is-inactive'}`} key={person.id}>
                      <span>{person.name}{person.active ? '' : ' (inactive)'}<i>{person.specialty || 'No discipline'}</i></span>
                      <small>
                        {periods.map((period) => `${formatDate(period.start)}–${formatDate(period.end)}`).join(', ')}
                        <b>{days} d</b>
                      </small>
                    </div>
                  ))}
                </div>
              ))}
              <div className="roster-totals">Total: {totals.projects} projects · {totals.lines} assignments · {totals.people} people</div>
            </div>
          )}
          {copied && <div className="snapshot-notice">Roster text copied to clipboard, ready to paste.</div>}
        </div>

        <footer className="modal-footer">
          <span className="modal-footer-hint">Days count calendar days overlapping the query range</span>
          <div className="modal-actions">
            <button className="button ghost" type="button" disabled={!rosters.length} onClick={handleCopy}>
              <ClipboardCheck size={15} />Copy as text
            </button>
            <button className="button primary" type="button" onClick={onClose}>Done</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
