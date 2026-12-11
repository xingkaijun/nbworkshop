import { AlertTriangle, Crosshair, Search, SlidersHorizontal, UserRound, UsersRound } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AssignmentBar } from '../components/AssignmentBar'
import { TimelineGrid } from '../components/TimelineGrid'
import { TimelineHeader } from '../components/TimelineHeader'
import { useApp } from '../state/AppContext'
import { useScrub } from '../state/ScrubContext'
import type { Assignment, TimelineRange, TimelineZoom } from '../types'
import { dateToX, getProjectWindow, pixelsPerDay, todayIso } from '../utils/date'
import { packAssignmentLanes } from '../utils/conflicts'
import { loadUiPrefs, saveUiPrefs } from '../utils/uiPrefs'
import { LABEL_WIDTH, LANE_HEIGHT } from '../utils/layout'

interface PeopleTimelinePageProps {
  range: TimelineRange
  conflictAssignmentIds: Set<string>
  conflictCount?: number
  onEditAssignment: (assignment: Assignment) => void
  onNavigatePeople: () => void
}

export const PeopleTimelinePage = ({
  range,
  conflictAssignmentIds,
  conflictCount,
  onEditAssignment,
  onNavigatePeople,
}: PeopleTimelinePageProps) => {
  const { data, upsertAssignment } = useApp()
  const { resetScrub } = useScrub()
  const [zoom, setZoomState] = useState<TimelineZoom>(() => loadUiPrefs().peopleZoom)
  const setZoom = (value: TimelineZoom) => {
    setZoomState(value)
    saveUiPrefs({ peopleZoom: value })
  }
  const [search, setSearch] = useState('')
  const [specialtyFilter, setSpecialtyFilter] = useState('all')
  const [projectFilter, setProjectFilter] = useState('all')
  const [conflictsOnly, setConflictsOnly] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const pxPerDay = pixelsPerDay[zoom]
  const timelineWidth = range.totalDays * pxPerDay
  const displayConflictCount = conflictCount ?? conflictAssignmentIds.size
  const projectById = useMemo(() => new Map(data.projects.map((project) => [project.id, project])), [data.projects])
  const specialties = useMemo(
    () => [...new Set(data.people.map((person) => person.specialty).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en')),
    [data.people],
  )

  const peopleRows = useMemo(() => {
    return [...data.people]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'zh-CN'))
      .map((person) => {
        const assignments = data.assignments
          .filter((assignment) => assignment.personId === person.id)
          .filter((assignment) => projectFilter === 'all' || assignment.projectId === projectFilter)
        return { person, assignments, packed: packAssignmentLanes(assignments) }
      })
      .filter(({ person, assignments }) => {
        if (search && !`${person.name} ${person.specialty}`.toLowerCase().includes(search.toLowerCase())) return false
        if (specialtyFilter !== 'all' && person.specialty !== specialtyFilter) return false
        if (conflictsOnly && !assignments.some((assignment) => conflictAssignmentIds.has(assignment.id))) return false
        return true
      })
  }, [data.people, data.assignments, projectFilter, search, specialtyFilter, conflictsOnly, conflictAssignmentIds])

  const jumpToToday = () => {
    resetScrub()
    const element = scrollRef.current
    if (!element) return
    const x = LABEL_WIDTH + dateToX(todayIso(), range, pxPerDay) - element.clientWidth / 2
    element.scrollTo({ left: Math.max(0, x), behavior: 'smooth' })
  }

  // Scroll to today on first visit.
  const didAutoJump = useRef(false)
  useEffect(() => {
    if (didAutoJump.current) return
    didAutoJump.current = true
    const element = scrollRef.current
    if (!element) return
    const x = LABEL_WIDTH + dateToX(todayIso(), range, pxPerDay) - element.clientWidth / 2
    element.scrollTo({ left: Math.max(0, x), behavior: 'auto' })
  }, [range, pxPerDay])

  const boardStyle = {
    '--label-width': `${LABEL_WIDTH}px`,
    '--timeline-width': `${timelineWidth}px`,
    width: LABEL_WIDTH + timelineWidth,
  } as CSSProperties

  return (
    <div className="page people-timeline-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">People timeline · who is where</span>
          <h1>People <em>timeline</em></h1>
          <p>Each bar is a person’s posting on a project and hull. Overlaps split into separate tracks and are hatched in red.</p>
        </div>
        <div className="heading-metrics compact-metrics">
          <div><strong>{data.people.length}</strong><span>People</span></div>
          <div><strong>{data.assignments.length}</strong><span>Assignments</span></div>
          <div className={displayConflictCount > 0 ? 'metric-alert' : ''}><strong>{displayConflictCount}</strong><span>Conflicts</span></div>
        </div>
      </header>

      <section className="schedule-toolbar">
        <label className="search-control"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or discipline" /></label>
        <label className="compact-field"><span>Discipline</span><select value={specialtyFilter} onChange={(event) => setSpecialtyFilter(event.target.value)}><option value="all">All disciplines</option>{specialties.map((specialty) => <option key={specialty} value={specialty}>{specialty}</option>)}</select></label>
        <label className="compact-field"><span>Project</span><select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)}><option value="all">All projects</option>{[...data.projects].sort((a, b) => a.order - b.order).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <button className={`toggle-button ${conflictsOnly ? 'is-active' : ''}`} type="button" onClick={() => setConflictsOnly((value) => !value)}><AlertTriangle size={15} />Conflicts only</button>
        <div className="toolbar-spacer" />
        <button className="button ghost compact-button" type="button" onClick={jumpToToday}><Crosshair size={14} />Today</button>
        <div className="zoom-control"><SlidersHorizontal size={15} />{(['compact', 'standard', 'detail'] as TimelineZoom[]).map((value) => <button key={value} type="button" className={zoom === value ? 'is-active' : ''} onClick={() => setZoom(value)}>{value === 'compact' ? 'Overview' : value === 'standard' ? 'Standard' : 'Detail'}</button>)}</div>
      </section>

      <div className="project-color-key">
        {[...data.projects].sort((a, b) => a.order - b.order).map((project) => <span key={project.id}><i style={{ background: project.color }} />{project.name}</span>)}
      </div>

      {data.people.length === 0 ? (
        <div className="empty-state-panel">
          <UsersRound size={34} />
          <h2>No people yet</h2>
          <p>Add employees in the Directory first, then assign people on the schedule.</p>
          <button className="button primary" type="button" onClick={onNavigatePeople}>Go to Directory</button>
        </div>
      ) : (
        <div className="gantt-scroll-shell people-overview-shell">
          <div className="gantt-scroll" ref={scrollRef}>
            <div className="gantt-board" style={boardStyle}>
              <div className="board-row gantt-sticky-header">
                <div className="board-label gantt-corner"><div><span>Person / discipline</span><strong>Postings across projects</strong></div><small>Colour = project</small></div>
                <TimelineHeader range={range} pxPerDay={pxPerDay} />
              </div>
              {peopleRows.map(({ person, assignments, packed }) => {
                const laneCount = Math.max(1, ...packed.map((item) => item.lane + 1))
                const rowHeight = Math.max(46, laneCount * LANE_HEIGHT + 12)
                const personHasConflict = assignments.some((assignment) => conflictAssignmentIds.has(assignment.id))
                const projectIds = [...new Set(assignments.map((assignment) => assignment.projectId))]
                return (
                  <div className={`board-row people-overview-row ${person.active ? '' : 'is-inactive'}`} key={person.id} style={{ minHeight: rowHeight }}>
                    <div className="board-label people-overview-label" style={{ height: rowHeight }}>
                      <span className="person-avatar large">{person.name.slice(0, 1)}</span>
                      <div className="people-overview-identity"><strong>{person.name}</strong><small>{person.specialty}</small><div className="mini-project-dots">{projectIds.map((projectId) => { const project = projectById.get(projectId); return project ? <i key={project.id} style={{ background: project.color }} title={project.name} /> : null })}</div></div>
                      <span className="assignment-count">{assignments.length}</span>
                      {personHasConflict && <AlertTriangle className="row-conflict-icon" size={16} />}
                    </div>
                    <TimelineGrid range={range} pxPerDay={pxPerDay} height={rowHeight} className="people-overview-timeline">
                      {packed.map(({ assignment, lane }) => {
                        const project = projectById.get(assignment.projectId)
                        if (!project) return null
                        const projectWindow = getProjectWindow(data.ships, project.id)
                        return (
                          <AssignmentBar
                            key={assignment.id}
                            assignment={assignment}
                            person={person}
                            project={project}
                            projectWindow={projectWindow}
                            range={range}
                            pxPerDay={pxPerDay}
                            conflicted={conflictAssignmentIds.has(assignment.id)}
                            compact
                            top={lane * LANE_HEIGHT + 4}
                            onChange={upsertAssignment}
                            onEdit={onEditAssignment}
                          />
                        )
                      })}
                      {assignments.length === 0 && <div className="empty-timeline-note"><UserRound size={14} />Not assigned</div>}
                    </TimelineGrid>
                  </div>
                )
              })}
              {peopleRows.length === 0 && <div className="filtered-empty">No people match the current filters.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
