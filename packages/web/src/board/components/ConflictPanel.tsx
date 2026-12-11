import { AlertTriangle, ArrowRight, Eye, EyeOff, RotateCcw, Scissors, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useApp } from '../state/AppContext'
import type { Assignment, AssignmentConflict } from '../types'
import {
  filterActiveConflicts,
  findOutOfWindowAssignments,
  getWindowKey,
} from '../utils/conflicts'
import { formatDate, maxIso, minIso, todayIso, type ProjectWindow } from '../utils/date'

interface ConflictPanelProps {
  conflicts: AssignmentConflict[]
  onClose: () => void
  onEditAssignment: (assignment: Assignment) => void
}

export const ConflictPanel = ({ conflicts, onClose, onEditAssignment }: ConflictPanelProps) => {
  const { data, upsertAssignment } = useApp()
  const [showHidden, setShowHidden] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const today = todayIso()
  const assignmentById = new Map(data.assignments.map((assignment) => [assignment.id, assignment]))
  const personById = new Map(data.people.map((person) => [person.id, person]))
  const projectById = new Map(data.projects.map((project) => [project.id, project]))

  const activeConflicts = filterActiveConflicts(conflicts, data, { today })
  const visibleConflicts = showHidden ? conflicts : activeConflicts
  const hiddenConflictCount = conflicts.length - activeConflicts.length

  const activeOutOfWindow = findOutOfWindowAssignments(data, { today })
  const visibleOutOfWindow = showHidden
    ? findOutOfWindowAssignments(data, {
        today,
        includeEnded: true,
        includeDismissed: true,
        includeHiddenProjects: true,
      })
    : activeOutOfWindow
  const totalHiddenCount = hiddenConflictCount + activeOutOfWindow.hiddenCount

  const summaryParts: string[] = []
  if (visibleConflicts.length > 0) {
    summaryParts.push(`${visibleConflicts.length} overlap${visibleConflicts.length === 1 ? '' : 's'}`)
  }
  if (visibleOutOfWindow.items.length > 0) {
    summaryParts.push(`${visibleOutOfWindow.items.length} outside window`)
  }
  const headerTitle = summaryParts.length > 0 ? summaryParts.join(' · ') : 'No active conflicts'

  const fitToWindow = (assignment: Assignment, window: ProjectWindow) => {
    upsertAssignment({
      ...assignment,
      startDate: maxIso(assignment.startDate, window.startDate),
      endDate: minIso(assignment.endDate, window.endDate),
      confirmedWindow: undefined,
    })
  }

  const dismissOutOfWindow = (assignment: Assignment, window: ProjectWindow) => {
    upsertAssignment({
      ...assignment,
      confirmedWindow: getWindowKey(window),
    })
  }

  const restoreOutOfWindow = (assignment: Assignment) => {
    upsertAssignment({
      ...assignment,
      confirmedWindow: undefined,
    })
  }

  return (
    <div className="drawer-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="conflict-drawer" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
        <header className="drawer-header">
          <div>
            <span className="board-eyebrow warning-text">Conflict center</span>
            <h2 id="conflict-title">{headerTitle}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="drawer-body">
          {(totalHiddenCount > 0 || showHidden) && (
            <button
              className={`conflict-filter-toggle ${showHidden ? 'is-active' : ''}`}
              type="button"
              aria-pressed={showHidden}
              onClick={() => setShowHidden((value) => !value)}
            >
              {showHidden ? <EyeOff size={14} /> : <Eye size={14} />}
              <span>
                {showHidden
                  ? `Showing ended & dismissed (${totalHiddenCount})`
                  : `Show ended & dismissed (${totalHiddenCount})`}
              </span>
            </button>
          )}

          {visibleOutOfWindow.items.length > 0 && (
            <section className="out-of-window-block">
              <h3><AlertTriangle size={15} />{visibleOutOfWindow.items.length} assignment(s) outside the project service window</h3>
              <p>People's dates stay unchanged when the ship schedule moves; fit them to the window or dismiss if intentional.</p>
              {visibleOutOfWindow.items.map(({ assignment, person, project, window, isEnded, isDismissed, isHiddenProject }) => {
                const overlapsWindow = assignment.startDate <= window.endDate && window.startDate <= assignment.endDate
                return (
                  <div className="conflict-item-row" key={assignment.id}>
                    <button className="conflict-assignment" type="button" onClick={() => onEditAssignment(assignment)}>
                      <span className="project-dot" style={{ background: project.color }} />
                      <span>
                        <strong>
                          {person.name} · {project.name}
                          {isEnded && <em className="conflict-item-tag">Ended</em>}
                          {isDismissed && <em className="conflict-item-tag">Dismissed</em>}
                          {isHiddenProject && <em className="conflict-item-tag">Hidden</em>}
                        </strong>
                        <small>{formatDate(assignment.startDate)}—{formatDate(assignment.endDate)} / window {formatDate(window.startDate)}—{formatDate(window.endDate)}</small>
                      </span>
                      <ArrowRight size={15} />
                    </button>
                    <div className="conflict-item-actions">
                      {overlapsWindow && (
                        <button
                          className="mini-action-button"
                          type="button"
                          onClick={() => fitToWindow(assignment, window)}
                        >
                          <Scissors size={12} />Fit window
                        </button>
                      )}
                      {isDismissed ? (
                        <button
                          className="mini-action-button"
                          type="button"
                          onClick={() => restoreOutOfWindow(assignment)}
                        >
                          <RotateCcw size={12} />Restore
                        </button>
                      ) : (
                        <button
                          className="mini-action-button"
                          type="button"
                          onClick={() => dismissOutOfWindow(assignment, window)}
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </section>
          )}

          {visibleConflicts.length === 0 && visibleOutOfWindow.items.length === 0 ? (
            <div className="clean-state">
              <span className="clean-state-icon">✓</span>
              <strong>No active conflicts</strong>
              <p>This updates live as you add, edit or drag assignments.</p>
            </div>
          ) : (
            visibleConflicts.map((conflict) => {
              const first = assignmentById.get(conflict.assignmentAId)
              const second = assignmentById.get(conflict.assignmentBId)
              const person = personById.get(conflict.personId)
              if (!first || !second || !person) return null
              const firstProject = projectById.get(first.projectId)
              const secondProject = projectById.get(second.projectId)
              const isEnded = conflict.overlapEnd < today
              const isHiddenProject = firstProject?.active === false || secondProject?.active === false
              return (
                <article className="conflict-card" key={conflict.id}>
                  <div className="conflict-card-title">
                    <AlertTriangle size={17} />
                    <div>
                      <strong>
                        {person.name}
                        {isEnded && <em className="conflict-item-tag">Ended</em>}
                        {isHiddenProject && <em className="conflict-item-tag">Hidden</em>}
                      </strong>
                      <span>{person.specialty}</span>
                    </div>
                  </div>
                  <div className="conflict-overlap">
                    Overlap: {formatDate(conflict.overlapStart)}—{formatDate(conflict.overlapEnd)}
                  </div>
                  {[first, second].map((assignment, index) => {
                    const project = index === 0 ? firstProject : secondProject
                    return (
                      <button className="conflict-assignment" key={assignment.id} type="button" onClick={() => onEditAssignment(assignment)}>
                        <span className="project-dot" style={{ background: project?.color }} />
                        <span><strong>{project?.name}</strong><small>{formatDate(assignment.startDate)}—{formatDate(assignment.endDate)}</small></span>
                        <ArrowRight size={15} />
                      </button>
                    )
                  })}
                </article>
              )
            })
          )}
        </div>
      </aside>
    </div>
  )
}
