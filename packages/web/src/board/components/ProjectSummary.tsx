import { useMemo, type CSSProperties } from 'react'
import type { Assignment, ISODate, Project, Ship, TimelineRange } from '../types'
import { dateToX, formatDate, getTimelineMonths, widthForDates } from '../utils/date'
import { HullLink } from './HullLink'
import { TimelineGrid } from './TimelineGrid'

/** Greedy interval packing: ships that do not overlap share one lane. */
export const packShipLanes = (ships: Ship[]): Array<{ ship: Ship; lane: number }> => {
  const sorted = [...ships].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.order - b.order)
  const laneEnds: ISODate[] = []
  return sorted.map((ship) => {
    let lane = laneEnds.findIndex((end) => end < ship.startDate)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = ship.deliveryDate
    return { ship, lane }
  })
}

const MINI_LANE = 12
const HEAT_HEIGHT = 22

export const summaryBandHeight = (laneCount: number): number =>
  Math.max(laneCount, 1) * MINI_LANE + HEAT_HEIGHT + 28

interface ProjectSummaryBandProps {
  project: Project
  ships: Ship[]
  assignments: Assignment[]
  conflictAssignmentIds: Set<string>
  range: TimelineRange
  pxPerDay: number
}

const heatTone = (count: number): { bg: string; fg: string } => {
  if (count <= 1) return { bg: '#e4f2ef', fg: '#0b5e57' }
  if (count <= 3) return { bg: '#a8dccf', fg: '#0b5e57' }
  if (count <= 6) return { bg: '#4fb3a1', fg: '#ffffff' }
  return { bg: '#0f766e', fg: '#ffffff' }
}

/** Collapsed project row: every ship as a thin three-phase line + monthly on-site headcount. */
export const ProjectSummaryBand = ({ project, ships, assignments, conflictAssignmentIds, range, pxPerDay }: ProjectSummaryBandProps) => {
  const months = useMemo(() => getTimelineMonths(range), [range])
  const packed = useMemo(() => packShipLanes(ships), [ships])
  const laneCount = Math.max(packed.reduce((max, item) => Math.max(max, item.lane + 1), 0), 1)
  const cells = useMemo(
    () =>
      months.map((month) => {
        const active = assignments.filter((item) => item.startDate <= month.end && item.endDate >= month.start)
        return {
          month,
          count: new Set(active.map((item) => item.personId)).size,
          conflicted: active.some((item) => conflictAssignmentIds.has(item.id)),
        }
      }),
    [months, assignments, conflictAssignmentIds],
  )
  const height = summaryBandHeight(laneCount)

  return (
    <TimelineGrid
      range={range}
      pxPerDay={pxPerDay}
      height={height}
      className="project-summary-band"
      ariaLabel={`${project.name} overview`}
      style={{ '--project-color': project.color } as CSSProperties}
    >
      <div className="summary-ship-lanes">
        {packed.map(({ ship, lane }) => (
          <div
            key={ship.id}
            className="summary-ship"
            style={{
              top: 12 + lane * MINI_LANE,
              left: dateToX(ship.startDate, range, pxPerDay),
              width: widthForDates(ship.startDate, ship.deliveryDate, pxPerDay),
            }}
            title={`${ship.hullNumber}\nStart ${formatDate(ship.startDate)} · Dock in ${formatDate(ship.dockInDate)}\nDock out ${formatDate(ship.dockOutDate)} · Delivery ${formatDate(ship.deliveryDate)}`}
          >
            <i className="phase-one" style={{ width: widthForDates(ship.startDate, ship.dockInDate, pxPerDay) }} />
            <i className="phase-two" style={{ width: widthForDates(ship.dockInDate, ship.dockOutDate, pxPerDay) }} />
            <i className="phase-three" />
          </div>
        ))}
      </div>
      <div className="summary-heat" style={{ top: 12 + laneCount * MINI_LANE + 4 }}>
        {cells.map(({ month, count, conflicted }) => {
          if (!count && !conflicted) return null
          const tone = heatTone(count)
          const width = month.days * pxPerDay
          return (
            <div
              key={month.key}
              className={`summary-heat-cell ${conflicted ? 'is-conflicted' : ''}`}
              style={{ left: month.dayOffset * pxPerDay + 1, width: Math.max(width - 2, 2), background: tone.bg, color: tone.fg }}
              title={`${project.name} · ${month.year}-${String(month.month).padStart(2, '0')}\n${count} on site${conflicted ? ' · includes conflicts' : ''}`}
            >
              {width >= 16 ? count : ''}
            </div>
          )
        })}
      </div>
    </TimelineGrid>
  )
}

interface ShipLanesProps {
  project: Project
  ships: Ship[]
  range: TimelineRange
  pxPerDay: number
  laneHeight: number
}

/** Expanded project, packed layout: ships that don't overlap share a lane, hull number on the bar. */
export const ShipLanes = ({ project, ships, range, pxPerDay, laneHeight }: ShipLanesProps) => {
  const packed = useMemo(() => packShipLanes(ships), [ships])
  const laneCount = Math.max(packed.reduce((max, item) => Math.max(max, item.lane + 1), 0), 1)
  return (
    <div className="board-row ship-record ship-lanes-row" style={{ '--project-color': project.color } as CSSProperties}>
      <div className="board-label ship-lanes-label">
        <span>Ships</span>
        <em>{ships.length} ships → {laneCount} {laneCount === 1 ? 'lane' : 'lanes'}</em>
      </div>
      <TimelineGrid range={range} pxPerDay={pxPerDay} height={laneCount * laneHeight + 6} className="ship-timeline" ariaLabel={`${project.name} ship cycles`}>
        {packed.map(({ ship, lane }) => (
          <HullLink
            key={ship.id}
            shipId={ship.id}
            hullNumber={ship.hullNumber}
            className="ship-lane-bar"
            data-ship-id={ship.id}
            style={{
              top: 3 + lane * laneHeight + 3,
              height: laneHeight - 6,
              left: dateToX(ship.startDate, range, pxPerDay),
              width: widthForDates(ship.startDate, ship.deliveryDate, pxPerDay),
            }}
            title={`${ship.hullNumber}\nStart ${formatDate(ship.startDate)}\nDock in ${formatDate(ship.dockInDate)} · Dock out ${formatDate(ship.dockOutDate)}\nDelivery ${formatDate(ship.deliveryDate)}\nClick to open the particulars`}
          >
            <i className="phase-one" style={{ width: widthForDates(ship.startDate, ship.dockInDate, pxPerDay) }} />
            <i className="phase-two" style={{ width: widthForDates(ship.dockInDate, ship.dockOutDate, pxPerDay) }} />
            <i className="phase-three" />
            <b>{ship.hullNumber}</b>
          </HullLink>
        ))}
      </TimelineGrid>
    </div>
  )
}
