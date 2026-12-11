import { useMemo } from 'react'
import type { TimelineRange } from '../types'
import { dateToX, formatDate, getTimelineMonths, getTimelineYears, todayIso } from '../utils/date'
import { useScrub } from '../state/ScrubContext'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

interface TimelineHeaderProps {
  range: TimelineRange
  pxPerDay: number
}

export const TimelineHeader = ({ range, pxPerDay }: TimelineHeaderProps) => {
  const { scrubDate } = useScrub()
  const months = useMemo(() => getTimelineMonths(range), [range])
  const years = useMemo(() => getTimelineYears(months), [months])
  const width = range.totalDays * pxPerDay

  const today = todayIso()
  const lineDate = scrubDate ?? today
  const lineVisible = lineDate >= range.start && lineDate <= range.end

  return (
    <div className="timeline-header" style={{ width }} aria-label="Timeline axis">
      <div className="timeline-years">
        {years.map((year) => (
          <div
            className="timeline-year"
            key={year.year}
            style={{ left: year.dayOffset * pxPerDay, width: year.days * pxPerDay }}
          >
            {year.year}
          </div>
        ))}
      </div>
      <div className="timeline-months">
        {months.map((month) => (
          <div
            className="timeline-month"
            key={month.key}
            style={{ left: month.dayOffset * pxPerDay, width: month.days * pxPerDay }}
            title={`${MONTHS[month.month - 1]} ${month.year}`}
          >
            <span>{MONTHS[month.month - 1]}</span>
          </div>
        ))}
      </div>
      {/* Reference flag shown once at the top: 'Today', or the picked date after dragging */}
      {lineVisible && (
        <span
          className="today-flag"
          style={{ left: dateToX(lineDate, range, pxPerDay) + 3 }}
          title={scrubDate ? `Reference date ${lineDate} (drag the red line, double-click to return to today)` : `Today ${today}`}
        >
          {scrubDate ? formatDate(lineDate) : 'Today'}
        </span>
      )}
    </div>
  )
}
