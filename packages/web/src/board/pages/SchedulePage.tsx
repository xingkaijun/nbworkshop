import {
  AlertTriangle,
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  History,
  CalendarClock,
  ClipboardList,
  Crosshair,
  Eye,
  GripVertical,
  Plus,
  Search,
  SlidersHorizontal,
  UsersRound,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useApp } from '../state/AppContext'
import { useScrub } from '../state/ScrubContext'
import { packAssignmentLanes } from '../utils/conflicts'
import { loadUiPrefs, saveUiPrefs } from '../utils/uiPrefs'
import { LABEL_WIDTH, LANE_HEIGHT, scheduleBarLayout, schedulePeriod } from '../utils/layout'
import type { Assignment, Project, Ship, TimelineRange, TimelineZoom } from '../types'
import {
  addDays,
  dateToX,
  formatDate,
  getProjectWindow,
  inclusiveDays,
  maxIso,
  minIso,
  pixelsPerDay,
  todayIso,
  xToDate,
} from '../utils/date'
import { createId } from '../utils/id'
import { RosterQueryPanel } from '../components/RosterQueryPanel'
import { ShipRow } from '../components/ShipRow'
import { TimelineHeader } from '../components/TimelineHeader'
import { AssignmentBar } from '../components/AssignmentBar'
import { TimelineGrid } from '../components/TimelineGrid'
import { ProjectSummaryBand, ShipLanes } from '../components/ProjectSummary'

interface SchedulePageProps {
  range: TimelineRange
  conflictAssignmentIds: Set<string>
  conflictCount?: number
  onEditAssignment: (assignment: Assignment) => void
  onCreateAssignment: (personId: string, projectId: string) => void
  onNavigatePeople: () => void
}

const phaseAt = (ship: Ship, date: string): string => {
  if (date < ship.dockInDate) return 'construction'
  if (date < ship.dockOutDate) return 'in dock'
  return 'outfitting'
}

export const SchedulePage = ({
  range: fullRange,
  conflictAssignmentIds,
  conflictCount,
  onEditAssignment,
  onCreateAssignment,
  onNavigatePeople,
}: SchedulePageProps) => {
  const [prefs, setPrefs] = useState(loadUiPrefs)
  const updatePrefs = (patch: Partial<typeof prefs>) => {
    setPrefs((current) => ({ ...current, ...patch }))
    saveUiPrefs(patch)
  }
  const today = todayIso()
  const expanded = useMemo(() => new Set(prefs.scheduleExpanded), [prefs.scheduleExpanded])
  const showHistory = prefs.scheduleShowHistory
  // "Current window": start the axis at the first day of last month, so history doesn't eat the screen.
  const range = useMemo(() => {
    if (!prefs.scheduleWindowOnly || showHistory) return fullRange
    const windowStart = `${addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7)}-01`
    if (windowStart <= fullRange.start || windowStart >= fullRange.end) return fullRange
    return { start: windowStart, end: fullRange.end, totalDays: inclusiveDays(windowStart, fullRange.end) }
  }, [fullRange, prefs.scheduleWindowOnly, showHistory, today])
  const { data, setProjectActive, setAllProjectsActive, reorderProjects } = useApp()
  const { scrubDate, resetScrub } = useScrub()
  const [zoom, setZoomState] = useState<TimelineZoom>(() => loadUiPrefs().scheduleZoom)
  const setZoom = (value: TimelineZoom) => {
    setZoomState(value)
    saveUiPrefs({ scheduleZoom: value })
  }
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([])
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const projectMenuRef = useRef<HTMLDivElement>(null)
  const [specialtyFilter, setSpecialtyFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [conflictsOnly, setConflictsOnly] = useState(false)
  const [rosterOpen, setRosterOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const pxPerDay = pixelsPerDay[zoom]
  const timelineWidth = range.totalDays * pxPerDay

  // Drag empty space to pan the board horizontally (bars and controls are unaffected).
  const panState = useRef<{ startX: number; startLeft: number } | null>(null)
  const [panning, setPanning] = useState(false)

  const onPanPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button, input, select, textarea, .project-assignment-track, .assignment-bar')) return
    panState.current = { startX: event.clientX, startLeft: scrollRef.current?.scrollLeft ?? 0 }
    setPanning(true)
  }

  const onPanPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panState.current || !scrollRef.current) return
    scrollRef.current.scrollLeft = panState.current.startLeft - (event.clientX - panState.current.startX)
  }

  const onPanPointerEnd = () => {
    panState.current = null
    setPanning(false)
  }

  const specialties = useMemo(
    () => [...new Set(data.people.map((person) => person.specialty).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en')),
    [data.people],
  )
  const peopleById = useMemo(() => new Map(data.people.map((person) => [person.id, person])), [data.people])
  const activePeople = data.people.filter((person) => person.active)
  const projectIsSelected = (id: string) => selectedProjectIds.length === 0 || selectedProjectIds.includes(id)
  useEffect(() => {
    if (!projectMenuOpen) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!projectMenuRef.current?.contains(event.target as Node)) setProjectMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProjectMenuOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [projectMenuOpen])
  const projectSort = prefs.scheduleProjectSort
  // Project start = earliest ship start date; projects without ships go last.
  const projectStart = useMemo(() => {
    const map = new Map<string, string>()
    for (const ship of data.ships) {
      if (!ship.startDate) continue
      const current = map.get(ship.projectId)
      if (!current || ship.startDate < current) map.set(ship.projectId, ship.startDate)
    }
    return map
  }, [data.ships])
  const sortedProjects = useMemo(() => {
    const byOrder = [...data.projects].sort((a, b) => a.order - b.order)
    if (projectSort === 'manual') return byOrder
    return byOrder.sort((a, b) => {
      const sa = projectStart.get(a.id) ?? '9999-12-31'
      const sb = projectStart.get(b.id) ?? '9999-12-31'
      return sa === sb ? a.order - b.order : sa < sb ? -1 : 1
    })
  }, [data.projects, projectSort, projectStart])

  // 放在 sortedProjects 声明之后，避免 React Compiler 将提前捕获的变量判定为可能被修改
  const toggleProjectSelection = (id: string) => {
    setSelectedProjectIds((current) => {
      const allIds = sortedProjects.map((project) => project.id)
      const next = new Set(current.length === 0 ? allIds : current.filter((item) => item !== '__none__'))
      if (next.has(id)) next.delete(id)
      else next.add(id)
      if (next.size === 0) return ['__none__']
      return next.size === allIds.length ? [] : allIds.filter((projectId) => next.has(projectId))
    })
  }

  // Drag handles: drop a project above or below another; this switches the board to manual order.
  const [dragProjectId, setDragProjectId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
  const onProjectDragOver = (event: ReactDragEvent<HTMLElement>, projectId: string) => {
    if (!dragProjectId) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const after = event.clientY > rect.top + Math.min(rect.height, 80) / 2
    if (dropTarget?.id !== projectId || dropTarget.after !== after) setDropTarget({ id: projectId, after })
  }
  const endProjectDrag = () => {
    setDragProjectId(null)
    setDropTarget(null)
  }
  const onProjectDrop = (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault()
    if (dragProjectId && dropTarget && dragProjectId !== dropTarget.id) {
      const ids = sortedProjects.map((project) => project.id).filter((id) => id !== dragProjectId)
      const index = ids.indexOf(dropTarget.id)
      ids.splice(dropTarget.after ? index + 1 : index, 0, dragProjectId)
      reorderProjects(ids)
      if (projectSort !== 'manual') updatePrefs({ scheduleProjectSort: 'manual' })
    }
    endProjectDrag()
  }

  // Stats at the reference date: ships under construction and people on site per project.
  const statDate = scrubDate ?? todayIso()
  const cycleStats = useMemo(() => {
    const statProjects = sortedProjects.filter(
      (project) =>
        (project.active || selectedProjectIds.includes(project.id)) &&
        (selectedProjectIds.length === 0 || selectedProjectIds.includes(project.id)),
    )
    return statProjects.map((project) => {
      const ships = data.ships
        .filter((ship) => ship.projectId === project.id)
        .filter((ship) => ship.startDate <= statDate && statDate <= ship.deliveryDate)
        .sort((a, b) => a.order - b.order)
      const activeAssignments = data.assignments.filter(
        (assignment) =>
          assignment.projectId === project.id &&
          assignment.startDate <= statDate &&
          statDate <= assignment.endDate,
      )
      return { project, ships, peopleCount: new Set(activeAssignments.map((item) => item.personId)).size }
    })
  }, [sortedProjects, data.ships, data.assignments, selectedProjectIds, statDate])
  const cycleTotals = useMemo(() => {
    const totalShips = cycleStats.reduce((sum, item) => sum + item.ships.length, 0)
    const selectedProjectSet = new Set(cycleStats.map((item) => item.project.id))
    const peopleAtDate = new Set(
      data.assignments
        .filter((assignment) => selectedProjectSet.has(assignment.projectId) && assignment.startDate <= statDate && statDate <= assignment.endDate)
        .map((assignment) => assignment.personId),
    )
    return { totalShips, totalPeople: peopleAtDate.size }
  }, [cycleStats, data.assignments, statDate])

  const visibleProjects = sortedProjects
    .filter((project) => (project.active || selectedProjectIds.includes(project.id)) && projectIsSelected(project.id))

  const toggleProject = (projectId: string) => {
    const next = new Set(expanded)
    if (next.has(projectId)) next.delete(projectId)
    else next.add(projectId)
    updatePrefs({ scheduleExpanded: [...next] })
  }
  const displayConflictCount = conflictCount ?? conflictAssignmentIds.size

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
    <div className="page schedule-page">
      <header className="page-heading schedule-heading">
        <div>
          <span className="board-eyebrow">Schedule · projects / ships / people</span>
          <h1>Project <em>schedule</em></h1>
          <p>Each project starts as one summary row: ship cycles on top, monthly on-site headcount below. Expand a project, pick a person in its assignment lane and drag across the timeline to post them.</p>
        </div>
        <div className="heading-metrics">
          <div><strong>{data.projects.filter((project) => project.active).length}</strong><span>Projects</span></div>
          <div><strong>{data.ships.length}</strong><span>Ships</span></div>
          <div><strong>{activePeople.length}</strong><span>Available</span></div>
          <div className={displayConflictCount > 0 ? 'metric-alert' : ''}><strong>{displayConflictCount}</strong><span>Conflicts</span></div>
        </div>
      </header>

      {data.people.length === 0 && (
        <div className="onboarding-banner">
          <UsersRound size={20} />
          <div><strong>No people to assign yet</strong><span>People come from the Directory; ships and milestones are entered on the Ships page.</span></div>
          <button className="button primary" type="button" onClick={onNavigatePeople}><Plus size={15} />Go to Directory</button>
        </div>
      )}

      <section className="schedule-toolbar" aria-label="Schedule filters and zoom">
        <label className="search-control">
          <Search size={15} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search hull no. or project" />
        </label>
        <div className="project-multi-select" ref={projectMenuRef}>
          <span className="project-multi-label">Projects</span>
          <button className="project-multi-trigger" type="button" aria-expanded={projectMenuOpen} aria-haspopup="true" onClick={() => setProjectMenuOpen((value) => !value)}>
            {selectedProjectIds.length === 0 ? 'All projects' : selectedProjectIds[0] === '__none__' ? 'None selected' : selectedProjectIds.length === 1 ? sortedProjects.find((project) => project.id === selectedProjectIds[0])?.name ?? '1 project' : selectedProjectIds.length + ' projects'}
            <ChevronDown size={13} />
          </button>
          {projectMenuOpen && (
            <div className="project-multi-menu" role="group" aria-label="Filter projects">
              <div className="project-multi-actions">
                <button type="button" onClick={() => setSelectedProjectIds([])}>All</button>
                <button type="button" onClick={() => setSelectedProjectIds(['__none__'])}>None</button>
              </div>
              {sortedProjects.map((project) => (
                <label key={project.id} className="project-multi-option">
                  <input type="checkbox" checked={projectIsSelected(project.id)} onChange={() => toggleProjectSelection(project.id)} />
                  <i style={{ backgroundColor: project.color }} />
                  <span>{project.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>
        {sortedProjects.some((project) => !project.active) && (
          <button
            className="button ghost compact-button"
            type="button"
            title={`${sortedProjects.filter((project) => !project.active).length} hidden — click to show all`}
            onClick={() => setAllProjectsActive(true)}
          >
            <Eye size={14} />Show all
          </button>
        )}
        <label className="compact-field">
          <span>Discipline</span>
          <select value={specialtyFilter} onChange={(event) => setSpecialtyFilter(event.target.value)}>
            <option value="all">All disciplines</option>
            {specialties.map((specialty) => <option key={specialty} value={specialty}>{specialty}</option>)}
          </select>
        </label>
        <button className={`toggle-button ${conflictsOnly ? 'is-active' : ''}`} type="button" onClick={() => setConflictsOnly((value) => !value)}>
          <AlertTriangle size={15} />Conflicts only
        </button>
        <div className="toolbar-group" role="group" aria-label="Board layout">
          <button className="button ghost compact-button" type="button" onClick={() => updatePrefs({ scheduleExpanded: visibleProjects.map((project) => project.id) })} title="Expand all projects"><ChevronsUpDown size={14} />Expand all</button>
          <button className="button ghost compact-button" type="button" onClick={() => updatePrefs({ scheduleExpanded: [] })} title="Collapse every project to its summary row"><ChevronsDownUp size={14} />Collapse all</button>
          <button className={`toggle-button is-soft ${prefs.scheduleWindowOnly ? 'is-active' : ''}`} type="button" onClick={() => updatePrefs({ scheduleWindowOnly: !prefs.scheduleWindowOnly })} title="Start the timeline at last month"><CalendarClock size={15} />Current window</button>
          <button className={`toggle-button is-soft ${showHistory ? 'is-active' : ''}`} type="button" onClick={() => updatePrefs({ scheduleShowHistory: !showHistory })} title="Show delivered ships and finished assignments"><History size={15} />Show history</button>
          <div className="zoom-control" aria-label="Project order">
            <span className="zoom-label">Order</span>
            <button type="button" className={projectSort === 'start' ? 'is-active' : ''} onClick={() => updatePrefs({ scheduleProjectSort: 'start' })} title="Sort projects by their first ship's start date">Start date</button>
            <button type="button" className={projectSort === 'manual' ? 'is-active' : ''} onClick={() => updatePrefs({ scheduleProjectSort: 'manual' })} title="Use the order set with the drag handles">Manual</button>
          </div>
          <div className="zoom-control" aria-label="Ship layout">
            <span className="zoom-label">Ships</span>
            <button type="button" className={prefs.scheduleShipLayout === 'packed' ? 'is-active' : ''} onClick={() => updatePrefs({ scheduleShipLayout: 'packed' })} title="Ships that don't overlap share one lane">Packed</button>
            <button type="button" className={prefs.scheduleShipLayout === 'rows' ? 'is-active' : ''} onClick={() => updatePrefs({ scheduleShipLayout: 'rows' })} title="One row per ship">Rows</button>
          </div>
        </div>
        <div className="toolbar-spacer" />
        <button className="button ghost compact-button" type="button" onClick={() => setRosterOpen(true)}><ClipboardList size={14} />Roster query</button>
        <button className="button ghost compact-button" type="button" onClick={jumpToToday}><Crosshair size={14} />Today</button>
        <div className="zoom-control" aria-label="Timeline zoom">
          <SlidersHorizontal size={15} />
          {(['compact', 'standard', 'detail'] as TimelineZoom[]).map((value) => (
            <button key={value} type="button" className={zoom === value ? 'is-active' : ''} onClick={() => setZoom(value)}>
              {value === 'compact' ? 'Overview' : value === 'standard' ? 'Standard' : 'Detail'}
            </button>
          ))}
        </div>
      </section>

      <section className="cycle-stats-bar" aria-label="Stats at reference date">
        <div className="cycle-stats-date">
          <Crosshair size={15} />
          <div>
            <span>Reference date{scrubDate ? ' (moved)' : ' (today)'}</span>
            <strong>{formatDate(statDate)}</strong>
          </div>
          {scrubDate && (
            <button className="mini-action-button" type="button" onClick={resetScrub}>Back to today</button>
          )}
        </div>
        <div className="cycle-stats-projects">
          {cycleStats.map(({ project, ships, peopleCount }) => (
            <div className="cycle-stat-project" key={project.id}>
              <span className="project-dot" style={{ background: project.color }} />
              <strong>{project.name}</strong>
              {ships.length === 0 ? (
                <em>No ships under construction</em>
              ) : (
                <>
                  <div className="cycle-stat-chips">
                    {ships.map((ship) => (
                      <Link
                        className="cycle-stat-chip"
                        key={ship.id}
                        to={`/ships/${encodeURIComponent(ship.id)}`}
                        title={`${ship.hullNumber} (${phaseAt(ship, statDate)})\nStart ${formatDate(ship.startDate)} — Delivery ${formatDate(ship.deliveryDate)}\n${peopleCount} on site for this project\nClick to open the particulars`}
                      >
                        <b>{ship.hullNumber}</b>
                        <i title="people posted">{peopleCount}</i>
                      </Link>
                    ))}
                  </div>
                  <em>{ships.length} {ships.length === 1 ? 'ship' : 'ships'} · {peopleCount} {peopleCount === 1 ? 'person' : 'people'}</em>
                </>
              )}
            </div>
          ))}
          {cycleStats.length === 0 && <em>No projects</em>}
        </div>
        <div className="cycle-stats-total">{cycleTotals.totalShips} ships building · {cycleTotals.totalPeople} on site</div>
      </section>

      <div className="gantt-scroll-shell">
        <div
          className={`gantt-scroll ${panning ? 'is-panning' : ''}`}
          ref={scrollRef}
          onPointerDown={onPanPointerDown}
          onPointerMove={onPanPointerMove}
          onPointerUp={onPanPointerEnd}
          onPointerLeave={onPanPointerEnd}
        >
          <div className="gantt-board" style={boardStyle}>
            <div className="board-row gantt-sticky-header">
              <div className="board-label gantt-corner">
                <div><span>Project / ship / people</span><strong>Milestones &amp; postings</strong></div>
                <small>to scale, by day</small>
              </div>
              <TimelineHeader range={range} pxPerDay={pxPerDay} />
            </div>

            {visibleProjects.map((project) => {
              const q = search.trim().toLowerCase()
              const projectNameMatches = q ? project.name.toLowerCase().includes(q) : false
              const allProjectShips = data.ships
                .filter((ship) => ship.projectId === project.id)
                .filter((ship) => showHistory || ship.deliveryDate >= today)
                .sort((a, b) => a.order - b.order)
              const projectShips = q && !projectNameMatches
                ? allProjectShips.filter((ship) => ship.hullNumber.toLowerCase().includes(q))
                : allProjectShips
              if (q && !projectNameMatches && projectShips.length === 0) return null
              const projectWindow = getProjectWindow(data.ships, project.id)
              const projectAssignments = data.assignments
                .filter((assignment) => assignment.projectId === project.id)
                .filter((assignment) => {
                  if (specialtyFilter === 'all') return true
                  return peopleById.get(assignment.personId)?.specialty === specialtyFilter
                })
                .filter((assignment) => showHistory || assignment.endDate >= today)
              const hasConflicts = projectAssignments.some((assignment) => conflictAssignmentIds.has(assignment.id))
              if (conflictsOnly && !hasConflicts) return null
              if (!projectShips.length && !projectAssignments.length && !q) {
                if (!showHistory) return null
              }
              const isCollapsed = !expanded.has(project.id)
              const onSiteAtRefDate = new Set(
                projectAssignments.filter((item) => item.startDate <= statDate && statDate <= item.endDate).map((item) => item.personId),
              ).size
              return (
                <section
                  className={`project-section ${dragProjectId === project.id ? 'is-dragging' : ''} ${dropTarget?.id === project.id && dragProjectId !== project.id ? (dropTarget.after ? 'drop-after' : 'drop-before') : ''}`}
                  key={project.id}
                  style={{ '--project-color': project.color } as CSSProperties}
                  onDragOver={(event) => onProjectDragOver(event, project.id)}
                  onDrop={onProjectDrop}
                >
                  <div className={`board-row project-row ${isCollapsed ? '' : 'is-open'}`}>
                    <div className="board-label project-label-cell" onClick={(event) => {
                      if ((event.target as HTMLElement).closest('label, input, .project-drag-handle')) return
                      toggleProject(project.id)
                    }}>
                      <span
                        className="project-drag-handle"
                        draggable
                        title="Drag to reorder projects"
                        aria-label={`Drag to reorder ${project.name}`}
                        onClick={(event) => event.stopPropagation()}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move'
                          event.dataTransfer.setData('text/plain', project.id)
                          const section = (event.currentTarget as HTMLElement).closest('.project-row')
                          if (section) event.dataTransfer.setDragImage(section, 20, 20)
                          setDragProjectId(project.id)
                        }}
                        onDragEnd={endProjectDrag}
                      >
                        <GripVertical size={15} />
                      </span>
                      <button className="project-collapse" type="button" aria-label={isCollapsed ? `Expand ${project.name}` : `Collapse ${project.name}`}>
                        <ChevronRight size={17} />
                      </button>
                      <span className="project-color-rail" />
                      <div className="project-label-text">
                        <strong>{project.name}</strong>
                        <small>{projectShips.length} {projectShips.length === 1 ? 'ship' : 'ships'} · {projectAssignments.length} {projectAssignments.length === 1 ? 'assignment' : 'assignments'}</small>
                      </div>
                      <div className="project-onsite" title="People on site on the reference date">
                        <b>{onSiteAtRefDate}</b>
                        <small>on site</small>
                      </div>
                      <label
                        className="project-visible-toggle"
                        title="Untick to hide this project from the board and stats (still reachable through the Projects filter)"
                      >
                        <input
                          type="checkbox"
                          checked={project.active}
                          onChange={(event) => setProjectActive(project.id, event.target.checked)}
                        />
                      </label>
                    </div>
                    <ProjectSummaryBand
                      project={project}
                      ships={projectShips}
                      assignments={projectAssignments}
                      conflictAssignmentIds={conflictAssignmentIds}
                      range={range}
                      pxPerDay={pxPerDay}
                    />
                  </div>

                  {!isCollapsed && (
                    <>
                      {prefs.scheduleShipLayout === 'packed' ? (
                        <ShipLanes project={project} ships={projectShips} range={range} pxPerDay={pxPerDay} laneHeight={38} />
                      ) : projectShips.map((ship) => (
                        <ShipRow
                          key={ship.id}
                          ship={ship}
                          project={project}
                          range={range}
                          pxPerDay={pxPerDay}
                        />
                      ))}

                      <ProjectAssignmentArea
                        project={project}
                        projectWindow={projectWindow}
                        assignments={projectAssignments}
                        conflictAssignmentIds={conflictAssignmentIds}
                        range={range}
                        pxPerDay={pxPerDay}
                        onEditAssignment={onEditAssignment}
                        onCreateExact={onCreateAssignment}
                      />
                    </>
                  )}
                </section>
              )
            })}
          </div>
        </div>
        <div className="scroll-hint">Shift + wheel scrolls sideways · double-click a bar to edit exact dates</div>
      </div>

      {rosterOpen && <RosterQueryPanel onClose={() => setRosterOpen(false)} />}
    </div>
  )
}

interface ProjectAssignmentAreaProps {
  project: Project
  projectWindow: { startDate: string; endDate: string } | null
  assignments: Assignment[]
  conflictAssignmentIds: Set<string>
  range: TimelineRange
  pxPerDay: number
  onEditAssignment: (assignment: Assignment) => void
  onCreateExact: (personId: string, projectId: string) => void
}

const ProjectAssignmentArea = ({
  project,
  projectWindow,
  assignments,
  conflictAssignmentIds,
  range,
  pxPerDay,
  onEditAssignment,
  onCreateExact,
}: ProjectAssignmentAreaProps) => {
  const { data, upsertAssignment } = useApp()
  const [selectedPersonId, setSelectedPersonId] = useState('')
  const trackRef = useRef<HTMLDivElement>(null)

  const activePeople = data.people.filter((person) => person.active)

  const pointerDate = (clientX: number): string => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect) return range.start
    // 复用 xToDate 与时间轴渲染坐标对齐，消除 1 天偏移
    return xToDate(clientX - rect.left, range, pxPerDay)
  }

  const [createDraft, setCreateDraft] = useState<{
    anchorDate: string
    startDate: string
    endDate: string
    pointerId: number
  } | null>(null)

  const startCreateDraft = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!selectedPersonId) return
    if ((event.target as HTMLElement).closest('.assignment-bar')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const anchorDate = pointerDate(event.clientX)
    setCreateDraft({ anchorDate, startDate: anchorDate, endDate: anchorDate, pointerId: event.pointerId })
  }

  const extendDraft = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!createDraft || createDraft.pointerId !== event.pointerId) return
    const date = pointerDate(event.clientX)
    setCreateDraft({
      ...createDraft,
      startDate: minIso(createDraft.anchorDate, date),
      endDate: maxIso(createDraft.anchorDate, date),
    })
  }

  const commitDraft = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!createDraft || createDraft.pointerId !== event.pointerId || !selectedPersonId) return
    const date = pointerDate(event.clientX)
    const startDate = minIso(createDraft.anchorDate, date)
    const endDate = maxIso(createDraft.anchorDate, date)
    if (startDate <= endDate) {
      upsertAssignment({
        id: createId('assignment'),
        personId: selectedPersonId,
        projectId: project.id,
        startDate,
        endDate,
        note: '',
      })
    }
    setCreateDraft(null)
    setSelectedPersonId('')
  }

  const cancelDraft = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!createDraft || createDraft.pointerId !== event.pointerId) return
    setCreateDraft(null)
  }

  const packed = useMemo(() => packAssignmentLanes(
    assignments.filter((item) => item.endDate >= range.start && item.startDate <= range.end),
    { range, pxPerDay },
  ), [assignments, range, pxPerDay])
  const draftLayout = createDraft && scheduleBarLayout(createDraft, range, pxPerDay)
  const laneCount = Math.max(packed.reduce((max, item) => Math.max(max, item.lane + 1), 0), 1)
  const areaWidth = range.totalDays * pxPerDay

  return (
    <div className="board-row project-assignment-area" style={{ '--project-color': project.color } as CSSProperties}>
      <div
        className="board-label project-assignment-label"
        title="Pick a person, then drag across the track to set their posting on this project"
      >
        <span className="project-dot" style={{ background: project.color }} />
        <div className="project-assignment-title">
          <strong>Assignments</strong>
          <small>{assignments.length} · drag to add</small>
        </div>
        <select
          value={selectedPersonId}
          onChange={(event) => setSelectedPersonId(event.target.value)}
          aria-label={`Pick a person for ${project.name}`}
        >
          <option value="">{activePeople.length ? 'Pick person' : 'Add employees in Directory'}</option>
          {activePeople.map((person) => (
            <option key={person.id} value={person.id}>{person.name} · {person.specialty || 'No discipline'}</option>
          ))}
        </select>
        <button
          className="mini-icon-button"
          type="button"
          disabled={!selectedPersonId}
          onClick={() => selectedPersonId && onCreateExact(selectedPersonId, project.id)}
          title="Add with a date form"
          aria-label="Add assignment with a date form"
        >
          <CalendarPlus size={14} />
        </button>
      </div>
      <TimelineGrid
        range={range}
        pxPerDay={pxPerDay}
        height={Math.max(laneCount * LANE_HEIGHT + 8, 44)}
        className="project-assignment-timeline"
        ariaLabel={`${project.name} assignment track`}
      >
        <div
          className="project-assignment-track"
          ref={trackRef}
          style={{ width: areaWidth, height: '100%' }}
          onPointerDown={startCreateDraft}
          onPointerMove={extendDraft}
          onPointerUp={commitDraft}
          onPointerCancel={cancelDraft}
        >
          {packed.map(({ assignment, lane }) => {
            const person = data.people.find((item) => item.id === assignment.personId)
            if (!person) return null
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
                top={lane * LANE_HEIGHT + 4}
                onChange={upsertAssignment}
                onEdit={onEditAssignment}
              />
            )
          })}
          {createDraft && draftLayout && (
            <div
              className="assignment-draft-preview"
              style={{ left: draftLayout.left, width: draftLayout.width }}
            >
              <span className="assignment-caption" style={{ left: draftLayout.captionLeft - draftLayout.left, width: draftLayout.captionWidth }}>
                <span className="assignment-label">{data.people.find((item) => item.id === selectedPersonId)?.name}</span>
                <span className="assignment-dates">{schedulePeriod(createDraft, draftLayout.captionWidth)}</span>
              </span>
            </div>
          )}
        </div>
      </TimelineGrid>
    </div>
  )
}
