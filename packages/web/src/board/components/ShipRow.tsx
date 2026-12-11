import type { CSSProperties } from 'react'
import { HullLink } from './HullLink'
import type { Project, Ship, TimelineRange } from '../types'
import { dateToX, formatDate, widthForDates } from '../utils/date'
import { SHIP_ROW_HEIGHT } from '../utils/layout'
import { TimelineGrid } from './TimelineGrid'

interface ShipRowProps {
  ship: Ship
  project: Project
  range: TimelineRange
  pxPerDay: number
}

export const ShipRow = ({ ship, project, range, pxPerDay }: ShipRowProps) => {
  const phases = [
    { key: 'phase-one', name: 'Start', start: ship.startDate, end: ship.dockInDate },
    { key: 'phase-two', name: 'In dock', start: ship.dockInDate, end: ship.dockOutDate },
    { key: 'phase-three', name: 'Outfitting', start: ship.dockOutDate, end: ship.deliveryDate },
  ]

  return (
    <div className="board-row ship-record ship-main-row" data-ship-id={ship.id} style={{ '--project-color': project.color } as CSSProperties}>
      <div className="board-label ship-label-cell">
        <div className="ship-identity"><HullLink className="hull-link" shipId={ship.id} hullNumber={ship.hullNumber}><strong>{ship.hullNumber}</strong></HullLink></div>
      </div>
      <TimelineGrid range={range} pxPerDay={pxPerDay} height={SHIP_ROW_HEIGHT} className="ship-timeline" ariaLabel={ship.hullNumber + ' build cycle'}>
        {phases.map((phase) => (
          <div
            className={`ship-phase ${phase.key}`}
            key={phase.key}
            style={{ left: dateToX(phase.start, range, pxPerDay), width: widthForDates(phase.start, phase.end, pxPerDay) }}
            title={`${ship.hullNumber} ${phase.name}: ${formatDate(phase.start)} — ${formatDate(phase.end)}`}
          />
        ))}
      </TimelineGrid>
    </div>
  )
}
