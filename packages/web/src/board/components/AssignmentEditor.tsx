import { AlertTriangle, CalendarRange, Scissors, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '../state/AppContext'
import type { Assignment } from '../types'
import { getWindowKey } from '../utils/conflicts'
import { addDays, diffDays, formatDate, getProjectWindow, inclusiveDays, maxIso, minIso } from '../utils/date'
import { createId } from '../utils/id'

interface AssignmentEditorProps {
  assignment?: Assignment
  initial?: { personId: string; projectId: string }
  onClose: () => void
}

export const AssignmentEditor = ({ assignment, initial, onClose }: AssignmentEditorProps) => {
  const { data, upsertAssignment, deleteAssignment } = useApp()
  const projects = useMemo(
    () => [...data.projects].filter((project) => project.active || project.id === assignment?.projectId).sort((a, b) => a.order - b.order),
    [data.projects, assignment?.projectId],
  )
  const initialProjectId = assignment?.projectId ?? initial?.projectId ?? projects[0]?.id ?? ''
  const [personId, setPersonId] = useState(assignment?.personId ?? initial?.personId ?? data.people.find((person) => person.active)?.id ?? '')
  const [projectId, setProjectId] = useState(initialProjectId)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [shiftEndWithStart, setShiftEndWithStart] = useState(false)
  const [note, setNote] = useState(assignment?.note ?? '')
  const [error, setError] = useState('')

  const project = projects.find((item) => item.id === projectId)
  const projectWindow = project ? getProjectWindow(data.ships, project.id) : null

  // Ported unchanged from the standalone board: re-seed the form when the edited assignment changes.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const nextProjectId = assignment?.projectId ?? initial?.projectId ?? projects[0]?.id ?? ''
    setPersonId(assignment?.personId ?? initial?.personId ?? data.people.find((person) => person.active)?.id ?? '')
    setProjectId(nextProjectId)
    const initialWindow = nextProjectId ? getProjectWindow(data.ships, nextProjectId) : null
    if (initialWindow) {
      setStartDate(assignment?.startDate ?? initialWindow.startDate)
      setEndDate(assignment?.endDate ?? initialWindow.endDate)
    } else {
      setStartDate(assignment?.startDate ?? '')
      setEndDate(assignment?.endDate ?? '')
    }
    setShiftEndWithStart(false)
    setNote(assignment?.note ?? '')
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignment, initial])
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleProjectChange = (nextProjectId: string) => {
    setProjectId(nextProjectId)
    // Only prefill from the new project's service window when dates are empty, so switching projects doesn't wipe scheduled on/off-site dates.
    if (startDate && endDate) return
    const nextWindow = getProjectWindow(data.ships, nextProjectId)
    if (nextWindow) {
      setStartDate(nextWindow.startDate)
      setEndDate(nextWindow.endDate)
    }
  }

  const handleStartChange = (nextStart: string) => {
    if (!nextStart) {
      setStartDate(nextStart)
      return
    }
    if (shiftEndWithStart && startDate && endDate) {
      const duration = diffDays(startDate, endDate)
      setEndDate(addDays(nextStart, Math.max(duration, 0)))
    } else if (!endDate || nextStart > endDate) {
      setEndDate(nextStart)
    }
    setStartDate(nextStart)
  }

  const handleEndChange = (nextEnd: string) => {
    if (nextEnd && startDate && nextEnd < startDate) {
      setEndDate(startDate)
      return
    }
    setEndDate(nextEnd)
  }

  const outOfWindow =
    Boolean(projectWindow && startDate && endDate) &&
    (startDate < projectWindow!.startDate || endDate > projectWindow!.endDate)

  const fitToProjectWindow = () => {
    if (!projectWindow) return
    const overlaps = startDate && endDate && startDate <= projectWindow.endDate && projectWindow.startDate <= endDate
    if (overlaps) {
      setStartDate(maxIso(startDate, projectWindow.startDate))
      setEndDate(minIso(endDate, projectWindow.endDate))
    } else {
      setStartDate(projectWindow.startDate)
      setEndDate(projectWindow.endDate)
    }
  }

  const save = useCallback(() => {
    if (!personId || !projectId) {
      setError('Please select a person and a project.')
      return
    }
    if (!startDate || !endDate || startDate > endDate) {
      setError('Off-site date cannot be before the on-site date.')
      return
    }
    const windowKey = projectWindow ? getWindowKey(projectWindow) : undefined
    const confirmedWindow =
      outOfWindow && windowKey && assignment?.confirmedWindow === windowKey ? assignment.confirmedWindow : undefined

    upsertAssignment({
      id: assignment?.id ?? createId('assignment'),
      personId,
      projectId,
      startDate,
      endDate,
      note: note.trim(),
      confirmedWindow,
    })
    onClose()
  }, [assignment, endDate, note, onClose, outOfWindow, personId, projectId, projectWindow, startDate, upsertAssignment])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, save])

  const remove = () => {
    if (!assignment) return
    if (window.confirm('Delete this assignment? You can undo with Ctrl+Z.')) {
      deleteAssignment(assignment.id)
      onClose()
    }
  }

  const selectablePeople = data.people.filter((person) => person.active || person.id === personId)

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel assignment-editor" role="dialog" aria-modal="true" aria-labelledby="assignment-editor-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Project service period</span>
            <h2 id="assignment-editor-title">{assignment ? 'Edit assignment' : 'New assignment'}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        <div className="modal-body form-grid">
          <label className="field">
            <span>Person</span>
            <select value={personId} onChange={(event) => setPersonId(event.target.value)}>
              <option value="">Select person</option>
              {selectablePeople.map((person) => (
                <option key={person.id} value={person.id}>{person.name} · {person.specialty || 'No discipline'}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Project</span>
            <select value={projectId} onChange={(event) => handleProjectChange(event.target.value)}>
              {projects.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>

          <div className="assignment-project-readout">
            <span className="project-dot" style={{ background: project?.color }} />
            <div><span>Project service window</span><strong>{projectWindow ? `${formatDate(projectWindow.startDate)}—${formatDate(projectWindow.endDate)}` : 'No ships in this project'}</strong></div>
          </div>
          <div className="assignment-project-readout">
            <CalendarRange size={17} />
            <div><span>Project ships</span><strong>{project ? data.ships.filter((ship) => ship.projectId === project.id).map((ship) => ship.hullNumber).join(' · ') || '—' : '—'}</strong></div>
          </div>

          <label className="field">
            <span>On-site date</span>
            <input type="date" value={startDate} onChange={(event) => handleStartChange(event.target.value)} />
          </label>
          <label className="field">
            <span>Off-site date</span>
            <input type="date" value={endDate} min={startDate || undefined} onChange={(event) => handleEndChange(event.target.value)} />
          </label>
          <div className="assignment-duration-readout field-span-2">
            {startDate && endDate && (
              <span>Duration <strong>{inclusiveDays(startDate, endDate)}</strong> days</span>
            )}
            <label className="assignment-shift-toggle">
              <input
                type="checkbox"
                checked={shiftEndWithStart}
                onChange={(event) => setShiftEndWithStart(event.target.checked)}
              />
              <span>Shift off-site date to keep duration</span>
            </label>
          </div>
          {outOfWindow && projectWindow && (
            <div className="form-warning field-span-2">
              <AlertTriangle size={14} />
              <span>
                Outside the project service window ({formatDate(projectWindow.startDate)}—{formatDate(projectWindow.endDate)}). You can still save; it will be flagged as out of window on the Gantt chart.
              </span>
              <div className="form-warning-actions">
                <button className="mini-action-button" type="button" onClick={fitToProjectWindow}>
                  <Scissors size={12} />Fit to project window
                </button>
              </div>
            </div>
          )}
          <label className="field field-span-2">
            <span>Notes</span>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="e.g. Commissioning of ship machinery systems" />
          </label>
          {error && <div className="form-error field-span-2">{error}</div>}
        </div>

        <footer className="modal-footer">
          {assignment && <button className="button danger ghost" type="button" onClick={remove}><Trash2 size={15} />Delete</button>}
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>Cancel</button>
            <button className="button primary" type="button" onClick={save}>Save assignment</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
