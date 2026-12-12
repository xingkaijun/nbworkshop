import { AlertTriangle, CalendarRange, Printer } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { printWithLayout } from '../../hr/utils/print'
import { useApp } from '../state/AppContext'
import type { Assignment, ISODate, Person, Project, Ship, TimelineRange } from '../types'
import {
  addDays,
  diffDays,
  formatDate,
  getTimelineMonths,
  inclusiveDays,
  isValidIsoDate,
  maxIso,
  minIso,
  todayIso,
} from '../utils/date'
import '../print.css'

type PaperSize = 'A3' | 'A4'

/** Printable width in mm for a landscape page with the 10 mm margins set by printWithLayout. */
const SHEET_WIDTH_MM: Record<PaperSize, number> = { A3: 400, A4: 277 }
const LABEL_WIDTH_MM = 50
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const monthStart = (iso: ISODate): ISODate => `${iso.slice(0, 7)}-01`

/** First day of the month `months` after the month of `iso`. */
const addMonths = (iso: ISODate, months: number): ISODate => {
  const [year, month] = iso.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`
}

const weekdayMon0 = (iso: ISODate): number => {
  const [year, month, day] = iso.split('-').map(Number)
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

const isoWeek = (iso: ISODate): number => {
  const [year, month, day] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7))
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4))
  return 1 + Math.round(((date.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
}

interface WeekSegment {
  key: string
  start: ISODate
  dayOffset: number
  days: number
  week: number
  /** True when the week starts on a Monday inside the window (a full grid line is drawn). */
  isMonday: boolean
  monthStartsHere: boolean
}

const buildWeeks = (range: TimelineRange): WeekSegment[] => {
  const weeks: WeekSegment[] = []
  let cursor = range.start
  while (cursor <= range.end) {
    const toSunday = 6 - weekdayMon0(cursor)
    const end = minIso(addDays(cursor, toSunday), range.end)
    weeks.push({
      key: cursor,
      start: cursor,
      dayOffset: diffDays(range.start, cursor),
      days: inclusiveDays(cursor, end),
      week: isoWeek(cursor),
      isMonday: weekdayMon0(cursor) === 0,
      monthStartsHere: false,
    })
    cursor = addDays(end, 1)
  }
  return weeks
}

const shipOverlaps = (ship: Ship, range: TimelineRange) => ship.startDate <= range.end && ship.deliveryDate >= range.start

export const GanttPrintPage = () => {
  const { data } = useApp()
  const today = todayIso()
  const [from, setFrom] = useState<ISODate>(() => monthStart(today))
  const [to, setTo] = useState<ISODate>(() => addDays(addMonths(today, 6), -1))
  const [paper, setPaper] = useState<PaperSize>('A3')
  const [title, setTitle] = useState('Newbuilding schedule')
  const [showPeople, setShowPeople] = useState(true)
  const [showMilestones, setShowMilestones] = useState(true)
  // Selection: projects included, and ships explicitly left out of an included project.
  const [projectIds, setProjectIds] = useState<Set<string>>(() => new Set(data.projects.filter((project) => project.active).map((project) => project.id)))
  const [excludedShipIds, setExcludedShipIds] = useState<Set<string>>(() => new Set())

  // Print rules only apply while this page is mounted.
  useEffect(() => {
    document.body.classList.add('gantt-print-mode')
    return () => document.body.classList.remove('gantt-print-mode')
  }, [])

  const rangeValid = isValidIsoDate(from) && isValidIsoDate(to) && from <= to
  const range = useMemo<TimelineRange>(() => {
    if (!rangeValid) return { start: today, end: today, totalDays: 1 }
    return { start: from, end: to, totalDays: inclusiveDays(from, to) }
  }, [from, to, rangeValid, today])

  const sortedProjects = useMemo(() => [...data.projects].sort((a, b) => a.order - b.order), [data.projects])
  const shipsByProject = useMemo(() => {
    const map = new Map<string, Ship[]>()
    for (const ship of [...data.ships].sort((a, b) => a.order - b.order || a.startDate.localeCompare(b.startDate))) {
      map.set(ship.projectId, [...(map.get(ship.projectId) ?? []), ship])
    }
    return map
  }, [data.ships])
  const peopleById = useMemo(() => new Map(data.people.map((person) => [person.id, person])), [data.people])

  const sections = useMemo(() => {
    return sortedProjects
      .filter((project) => projectIds.has(project.id))
      .map((project) => {
        const ships = (shipsByProject.get(project.id) ?? [])
          .filter((ship) => !excludedShipIds.has(ship.id) && shipOverlaps(ship, range))
          .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.order - b.order)
        const byPerson = new Map<string, Assignment[]>()
        if (showPeople) {
          for (const assignment of data.assignments) {
            if (assignment.projectId !== project.id) continue
            if (assignment.startDate > range.end || assignment.endDate < range.start) continue
            byPerson.set(assignment.personId, [...(byPerson.get(assignment.personId) ?? []), assignment])
          }
        }
        const people = [...byPerson.entries()]
          .map(([personId, assignments]) => ({
            person: peopleById.get(personId),
            assignments: assignments.sort((a, b) => a.startDate.localeCompare(b.startDate)),
          }))
          .filter((row): row is { person: Person; assignments: Assignment[] } => Boolean(row.person))
          .sort((a, b) => a.assignments[0].startDate.localeCompare(b.assignments[0].startDate) || a.person.name.localeCompare(b.person.name))
        return { project, ships, people }
      })
      .filter((section) => section.ships.length > 0 || section.people.length > 0)
  }, [sortedProjects, projectIds, shipsByProject, excludedShipIds, range, showPeople, data.assignments, peopleById])

  const totalShips = sections.reduce((sum, section) => sum + section.ships.length, 0)
  const totalPeople = new Set(sections.flatMap((section) => section.people.map((row) => row.person.id))).size

  const toggleProject = (projectId: string) => {
    setProjectIds((current) => {
      const next = new Set(current)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
    // Re-including a project brings all of its ships back.
    if (!projectIds.has(projectId)) {
      setExcludedShipIds((current) => {
        const next = new Set(current)
        for (const ship of shipsByProject.get(projectId) ?? []) next.delete(ship.id)
        return next
      })
    }
  }

  const toggleShip = (ship: Ship) => {
    if (!projectIds.has(ship.projectId)) {
      // Ticking a ship of an excluded project includes that project with only this ship.
      setProjectIds((current) => new Set(current).add(ship.projectId))
      setExcludedShipIds((current) => {
        const next = new Set(current)
        for (const other of shipsByProject.get(ship.projectId) ?? []) if (other.id !== ship.id) next.add(other.id)
        next.delete(ship.id)
        return next
      })
      return
    }
    setExcludedShipIds((current) => {
      const next = new Set(current)
      if (next.has(ship.id)) next.delete(ship.id)
      else next.add(ship.id)
      return next
    })
  }

  const selectAll = (activeOnly: boolean) => {
    setProjectIds(new Set(sortedProjects.filter((project) => !activeOnly || project.active).map((project) => project.id)))
    setExcludedShipIds(new Set())
  }

  const setPreset = (months: number) => {
    const start = monthStart(today)
    setFrom(start)
    setTo(addDays(addMonths(start, months), -1))
  }

  const print = () => printWithLayout({ size: paper, orientation: 'landscape' })

  // Scale the on-screen preview to fit the frame; printing ignores this (see print.css).
  const frameRef = useRef<HTMLDivElement>(null)
  const [frameWidth, setFrameWidth] = useState(0)
  useEffect(() => {
    const element = frameRef.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setFrameWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const sheetPx = ((SHEET_WIDTH_MM[paper] + 20) * 96) / 25.4
  const previewZoom = frameWidth > 0 ? Math.min(1, frameWidth / sheetPx) : 1

  return (
    <div className="page gantt-print-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">Print · landscape gantt</span>
          <h1>Print <em>gantt</em></h1>
          <p>Pick a time window and the projects or ships to include. The sheet below is what gets printed, on a landscape page with a weekly grid.</p>
        </div>
      </header>

      <section className="gp-controls" aria-label="Print settings">
        <div className="gp-control-block">
          <h2><CalendarRange size={15} />Time window</h2>
          <div className="gp-dates">
            <label><span>From</span><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
            <label><span>To</span><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
          </div>
          <div className="gp-presets" role="group" aria-label="Window presets from this month">
            {[3, 6, 9, 12].map((months) => (
              <button key={months} type="button" onClick={() => setPreset(months)}>{months} months</button>
            ))}
          </div>
          {!rangeValid && <p className="gp-error"><AlertTriangle size={14} />The end date must be on or after the start date.</p>}

          <h2>Sheet</h2>
          <label className="gp-field"><span>Title</span><input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <div className="gp-presets" role="group" aria-label="Paper size">
            {(['A3', 'A4'] as PaperSize[]).map((size) => (
              <button key={size} type="button" className={paper === size ? 'is-active' : ''} onClick={() => setPaper(size)}>{size} landscape</button>
            ))}
          </div>
          <label className="gp-check"><input type="checkbox" checked={showPeople} onChange={(event) => setShowPeople(event.target.checked)} />Show people postings</label>
          <label className="gp-check"><input type="checkbox" checked={showMilestones} onChange={(event) => setShowMilestones(event.target.checked)} />Show milestone dates</label>

          <button className="button primary gp-print-button" type="button" disabled={!rangeValid || sections.length === 0} onClick={print}>
            <Printer size={15} />Print
          </button>
          <small className="gp-hint">In the print dialog, keep “Background graphics” on so the colours and week grid print.</small>
        </div>

        <div className="gp-control-block gp-selection">
          <div className="gp-selection-head">
            <h2>Projects &amp; ships</h2>
            <div className="gp-presets">
              <button type="button" onClick={() => selectAll(false)}>All</button>
              <button type="button" onClick={() => selectAll(true)}>Visible on board</button>
              <button type="button" onClick={() => { setProjectIds(new Set()); setExcludedShipIds(new Set()) }}>None</button>
            </div>
          </div>
          <div className="gp-project-list">
            {sortedProjects.map((project) => {
              const ships = shipsByProject.get(project.id) ?? []
              const included = projectIds.has(project.id)
              return (
                <div key={project.id} className={`gp-project ${included ? '' : 'is-off'}`}>
                  <label className="gp-project-name">
                    <input type="checkbox" checked={included} onChange={() => toggleProject(project.id)} />
                    <i style={{ background: project.color }} />
                    <strong>{project.name}</strong>
                    <small>{ships.length} {ships.length === 1 ? 'ship' : 'ships'}</small>
                  </label>
                  {ships.length > 0 && (
                    <div className="gp-ship-list">
                      {ships.map((ship) => {
                        const inWindow = shipOverlaps(ship, range)
                        return (
                          <label
                            key={ship.id}
                            className={`gp-ship ${inWindow ? '' : 'is-outside'}`}
                            title={`${ship.hullNumber}: ${formatDate(ship.startDate)} — ${formatDate(ship.deliveryDate)}${inWindow ? '' : '\nOutside the time window, not printed'}`}
                          >
                            <input type="checkbox" checked={included && !excludedShipIds.has(ship.id)} onChange={() => toggleShip(ship)} />
                            {ship.hullNumber}
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
            {sortedProjects.length === 0 && <em>No projects yet.</em>}
          </div>
        </div>
      </section>

      <div className="gp-preview-frame" ref={frameRef}>
        <PrintSheet
          zoom={previewZoom}
          title={title}
          range={range}
          paper={paper}
          sections={sections}
          showMilestones={showMilestones}
          totalShips={totalShips}
          totalPeople={totalPeople}
          today={today}
        />
      </div>
    </div>
  )
}

interface PrintSection {
  project: Project
  ships: Ship[]
  people: Array<{ person: Person; assignments: Assignment[] }>
}

interface PrintSheetProps {
  zoom: number
  title: string
  range: TimelineRange
  paper: PaperSize
  sections: PrintSection[]
  showMilestones: boolean
  totalShips: number
  totalPeople: number
  today: ISODate
}

const PrintSheet = ({ zoom, title, range, paper, sections, showMilestones, totalShips, totalPeople, today }: PrintSheetProps) => {
  const months = useMemo(() => getTimelineMonths(range), [range])
  const weeks = useMemo(() => {
    const monthStarts = new Set(months.map((month) => month.start))
    return buildWeeks(range).map((week) => ({ ...week, monthStartsHere: monthStarts.has(week.start) }))
  }, [range, months])
  const sheetWidth = SHEET_WIDTH_MM[paper]
  const mmPerDay = (sheetWidth - LABEL_WIDTH_MM) / range.totalDays
  const weekMm = mmPerDay * 7
  const weekLabel = (week: WeekSegment) => (week.days * mmPerDay < 4 ? '' : weekMm >= 9 ? `W${week.week}` : String(week.week))
  const showMonday = weekMm >= 11

  const pct = (days: number) => `${(days / range.totalDays) * 100}%`
  const span = (start: ISODate, end: ISODate) => {
    const s = maxIso(start, range.start)
    const e = minIso(end, range.end)
    return { left: pct(diffDays(range.start, s)), width: pct(inclusiveDays(s, e)), clipStart: start < range.start, clipEnd: end > range.end }
  }
  const at = (date: ISODate) => pct(diffDays(range.start, date) + 0.5)
  const inWindow = (date: ISODate | undefined): date is ISODate => Boolean(date) && date! >= range.start && date! <= range.end
  const todayVisible = inWindow(today)

  const grid = (
    <div className="gp-week-grid" aria-hidden="true">
      {weeks.map((week, index) => (
        <span
          key={week.key}
          className={`${index % 2 ? 'is-odd' : ''} ${week.isMonday ? 'is-monday' : ''} ${week.monthStartsHere ? 'is-month' : ''}`}
          style={{ left: pct(week.dayOffset), width: pct(week.days) }}
        />
      ))}
      {months.filter((month) => month.start !== range.start && weekdayMon0(month.start) !== 0).map((month) => (
        <b key={month.key} className="gp-month-line" style={{ left: pct(month.dayOffset) }} />
      ))}
      {todayVisible && <b className="gp-today-line" style={{ left: at(today) }} />}
    </div>
  )

  const sheetStyle = { '--sheet-width': `${sheetWidth}mm`, '--label-width': `${LABEL_WIDTH_MM}mm`, '--preview-zoom': zoom } as CSSProperties

  return (
    <article className="gantt-print-sheet" style={sheetStyle} aria-label="Printable gantt">
      <header className="gp-sheet-head">
        <div>
          <h1>{title || 'Schedule'}</h1>
          <p>{formatDate(range.start)} — {formatDate(range.end)} · {Math.round(range.totalDays / 7)} weeks</p>
        </div>
        <dl>
          <div><dt>Projects</dt><dd>{sections.length}</dd></div>
          <div><dt>Ships</dt><dd>{totalShips}</dd></div>
          <div><dt>People</dt><dd>{totalPeople}</dd></div>
          <div><dt>Printed</dt><dd>{formatDate(today)}</dd></div>
        </dl>
      </header>

      <table className="gp-table">
        <colgroup>
          <col style={{ width: `${LABEL_WIDTH_MM}mm` }} />
          <col />
        </colgroup>
        <thead>
          <tr className="gp-axis-months">
            <th className="gp-corner" rowSpan={2}>
              <span>Project / hull / person</span>
            </th>
            <th>
              <div className="gp-axis">
                {months.map((month) => (
                  <span key={month.key} style={{ left: pct(month.dayOffset), width: pct(month.days) }}>
                    {month.days * mmPerDay >= 14 ? `${MONTHS[month.month - 1]} ${month.year}` : month.days * mmPerDay >= 7 ? MONTHS[month.month - 1] : ''}
                  </span>
                ))}
              </div>
            </th>
          </tr>
          <tr className="gp-axis-weeks">
            <th>
              <div className="gp-axis">
                {weeks.map((week, index) => (
                  <span key={week.key} className={index % 2 ? 'is-odd' : ''} style={{ left: pct(week.dayOffset), width: pct(week.days) }}>
                    <b>{weekLabel(week)}</b>
                    {showMonday && week.isMonday && <small>{week.start.slice(8)}/{week.start.slice(5, 7)}</small>}
                  </span>
                ))}
                {todayVisible && <em className="gp-today-flag" style={{ left: at(today) }}>Today</em>}
              </div>
            </th>
          </tr>
        </thead>

        {sections.map(({ project, ships, people }) => {
          const projectStart = ships.length ? minIso(...ships.map((ship) => ship.startDate)) : null
          const projectEnd = ships.length ? maxIso(...ships.map((ship) => ship.deliveryDate)) : null
          return (
            <tbody key={project.id} className="gp-section" style={{ '--project-color': project.color } as CSSProperties}>
              <tr className="gp-project-row">
                <th>
                  <div className="gp-label">
                    <i />
                    <strong>{project.name}</strong>
                    <small>{ships.length} {ships.length === 1 ? 'ship' : 'ships'}{people.length ? ` · ${people.length} ${people.length === 1 ? 'person' : 'people'}` : ''}</small>
                  </div>
                </th>
                <td>
                  <div className="gp-track">
                    {grid}
                    {projectStart && projectEnd && (() => {
                      const s = span(projectStart, projectEnd)
                      return <div className="gp-project-span" style={{ left: s.left, width: s.width }} />
                    })()}
                  </div>
                </td>
              </tr>

              {ships.map((ship) => {
                const phases = [
                  { key: 'phase-one', label: 'Construction', start: ship.startDate, end: addDays(ship.dockInDate, -1) },
                  { key: 'phase-two', label: 'In dock', start: ship.dockInDate, end: addDays(ship.dockOutDate, -1) },
                  { key: 'phase-three', label: 'Outfitting', start: ship.dockOutDate, end: ship.deliveryDate },
                ].filter((phase) => phase.start <= phase.end && phase.start <= range.end && phase.end >= range.start)
                const whole = span(ship.startDate, ship.deliveryDate)
                const milestones = [
                  { key: 'di', label: 'DI', date: ship.dockInDate },
                  { key: 'do', label: 'DO', date: ship.dockOutDate },
                  { key: 'st', label: 'ST', date: ship.trialDate },
                  { key: 'del', label: 'DEL', date: ship.deliveryDate },
                ].filter((milestone) => inWindow(milestone.date))
                return (
                  <tr key={ship.id} className="gp-ship-row">
                    <th>
                      <div className="gp-label">
                        <strong>{ship.hullNumber}</strong>
                        <small>{formatDate(ship.startDate).slice(2)} – {formatDate(ship.deliveryDate).slice(2)}</small>
                      </div>
                    </th>
                    <td>
                      <div className="gp-track">
                        {grid}
                        <div className={`gp-ship-bar ${whole.clipStart ? 'clip-start' : ''} ${whole.clipEnd ? 'clip-end' : ''}`} style={{ left: whole.left, width: whole.width }}>
                          {phases.map((phase) => {
                            const s = maxIso(phase.start, range.start)
                            const e = minIso(phase.end, range.end)
                            const wholeStart = maxIso(ship.startDate, range.start)
                            const wholeDays = inclusiveDays(wholeStart, minIso(ship.deliveryDate, range.end))
                            return (
                              <span
                                key={phase.key}
                                className={phase.key}
                                style={{ left: `${(diffDays(wholeStart, s) / wholeDays) * 100}%`, width: `${(inclusiveDays(s, e) / wholeDays) * 100}%` }}
                              >
                                {inclusiveDays(s, e) * mmPerDay >= 16 ? phase.label : ''}
                              </span>
                            )
                          })}
                        </div>
                        {showMilestones && milestones.map((milestone) => (
                          <span key={milestone.key} className={`gp-milestone is-${milestone.key}`} style={{ left: at(milestone.date!) }}>
                            <i />
                            <small>{milestone.label} {milestone.date!.slice(5).replace('-', '/')}</small>
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )
              })}

              {people.map(({ person, assignments }) => (
                <tr key={person.id} className="gp-person-row">
                  <th>
                    <div className="gp-label">
                      <span>{person.name}</span>
                      {person.specialty && <small>{person.specialty}</small>}
                    </div>
                  </th>
                  <td>
                    <div className="gp-track">
                      {grid}
                      {assignments.map((assignment) => {
                        const s = span(assignment.startDate, assignment.endDate)
                        const days = inclusiveDays(maxIso(assignment.startDate, range.start), minIso(assignment.endDate, range.end))
                        return (
                          <div
                            key={assignment.id}
                            className={`gp-assignment ${s.clipStart ? 'clip-start' : ''} ${s.clipEnd ? 'clip-end' : ''}`}
                            style={{ left: s.left, width: s.width }}
                          >
                            {days * mmPerDay >= 22
                              ? `${assignment.startDate.slice(5).replace('-', '/')} – ${assignment.endDate.slice(5).replace('-', '/')}`
                              : ''}
                          </div>
                        )
                      })}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          )
        })}
      </table>

      {sections.length === 0 && <p className="gp-empty">Nothing to print: no selected ship or posting falls inside this window.</p>}

      <footer className="gp-sheet-foot">
        <div className="gp-legend">
          <span><i className="phase-one" />Construction</span>
          <span><i className="phase-two" />In dock</span>
          <span><i className="phase-three" />Outfitting to delivery</span>
          <span><i className="person" />Person posted</span>
          <span><i className="today" />Today</span>
          {showMilestones && <span>DI dock in · DO dock out · ST sea trial · DEL delivery</span>}
          <span>Grid: ISO weeks, Monday to Sunday</span>
        </div>
        <span>PG Shipmanagement · NB Workbench</span>
      </footer>
    </article>
  )
}
