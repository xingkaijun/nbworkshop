import { Pencil } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { Assignment, Person, Project, TimelineRange } from '../types'
import { addDays, clampIso, diffDays, formatDate, inclusiveDays } from '../utils/date'
import { scheduleBarLayout, schedulePeriod } from '../utils/layout'

type DragMode = 'move' | 'resize-start' | 'resize-end'

interface AssignmentBarProps {
  assignment: Assignment
  person: Person
  project: Project
  projectWindow: { startDate: string; endDate: string } | null
  range: TimelineRange
  pxPerDay: number
  conflicted: boolean
  top?: number
  compact?: boolean
  onChange: (assignment: Assignment) => void
  onEdit: (assignment: Assignment) => void
}

interface DragState {
  mode: DragMode
  pointerId: number
  clientX: number
  originalStart: string
  originalEnd: string
}

export const AssignmentBar = ({
  assignment,
  person,
  project,
  projectWindow,
  range,
  pxPerDay,
  conflicted,
  top = 6,
  compact = false,
  onChange,
  onEdit,
}: AssignmentBarProps) => {
  const [preview, setPreview] = useState({ startDate: assignment.startDate, endDate: assignment.endDate })
  const dragState = useRef<DragState | null>(null)

  useEffect(() => {
    if (!dragState.current) setPreview({ startDate: assignment.startDate, endDate: assignment.endDate })
  }, [assignment.startDate, assignment.endDate])

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragState.current = {
      mode,
      pointerId: event.pointerId,
      clientX: event.clientX,
      originalStart: assignment.startDate,
      originalEnd: assignment.endDate,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragState.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const delta = Math.round((event.clientX - drag.clientX) / pxPerDay)
    const duration = diffDays(drag.originalStart, drag.originalEnd)

    // Clamp only to the timeline range; the project service window is a soft limit, flagged via is-out-of-window when exceeded.
    if (drag.mode === 'move') {
      const startDate = clampIso(
        addDays(drag.originalStart, delta),
        range.start,
        addDays(range.end, -duration),
      )
      setPreview({ startDate, endDate: addDays(startDate, duration) })
      return
    }
    if (drag.mode === 'resize-start') {
      setPreview((current) => ({
        startDate: clampIso(addDays(drag.originalStart, delta), range.start, current.endDate),
        endDate: current.endDate,
      }))
      return
    }
    setPreview((current) => ({
      startDate: current.startDate,
      endDate: clampIso(addDays(drag.originalEnd, delta), current.startDate, range.end),
    }))
  }

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragState.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragState.current = null
    if (preview.startDate !== assignment.startDate || preview.endDate !== assignment.endDate) {
      onChange({ ...assignment, ...preview })
    }
  }

  const cancelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragState.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragState.current = null
    setPreview({ startDate: assignment.startDate, endDate: assignment.endDate })
  }

  const { left, width, captionLeft, captionWidth } = scheduleBarLayout(preview, range, pxPerDay)
  const label = compact ? `${project.name}` : `${person.name} · ${project.name}`
  const outOfWindow = projectWindow
    ? preview.startDate < projectWindow.startDate || preview.endDate > projectWindow.endDate
    : false
  const windowHint =
    outOfWindow && projectWindow
      ? `\nOutside project service window ${formatDate(projectWindow.startDate)}—${formatDate(projectWindow.endDate)}`
      : ''
  const style = {
    left,
    width,
    top: compact ? top : top + 19,
    '--project-color': project.color,
  } as CSSProperties & { '--project-color': string }

  const editButton = (
    <button
      className="assignment-edit-button"
      type="button"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onEdit(assignment)
      }}
      aria-label={`Edit ${person.name}'s assignment`}
      title="Edit details"
    >
      <Pencil size={12} />
    </button>
  )

  return (
    <div
      className={`assignment-bar ${conflicted ? 'is-conflicted' : ''} ${outOfWindow ? 'is-out-of-window' : ''} ${compact ? 'is-compact' : ''}`}
      style={style}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest('button, .assignment-handle')) return
        beginDrag(event, 'move')
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={cancelDrag}
      onDoubleClick={() => onEdit(assignment)}
      title={`${label}\n${formatDate(preview.startDate)}—${formatDate(preview.endDate)}\n${inclusiveDays(preview.startDate, preview.endDate)} days${conflicted ? '\nScheduling conflict' : ''}${windowHint}`}
      data-assignment-id={assignment.id}
    >
      <span
        className="assignment-handle is-start"
        onPointerDown={(event) => beginDrag(event, 'resize-start')}
        title="Drag to change on-site date"
      />
      {compact ? (
        <>
          <span className="assignment-label">{project.name}</span>
          {editButton}
        </>
      ) : (
        <span className="assignment-caption" style={{ left: captionLeft - left, width: captionWidth }}>
          <span className="assignment-label">{person.name}</span>
          <span className="assignment-dates">{schedulePeriod(preview, captionWidth)}</span>
          {editButton}
        </span>
      )}
      <span
        className="assignment-handle is-end"
        onPointerDown={(event) => beginDrag(event, 'resize-end')}
        title="Drag to change off-site date"
      />
    </div>
  )
}
