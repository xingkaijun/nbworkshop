import type { Assignment, TimelineRange } from '../types'
import { dateToX, formatDate, inclusiveDays, widthForDates } from './date'

// Width of the Gantt board's left label column. Both tabs share it so the timeline stays aligned when switching.
export const LABEL_WIDTH = 356

// Row height of the people schedule swimlanes
export const LANE_HEIGHT = 32

// Row height of the ship milestone rows
export const SHIP_ROW_HEIGHT = 52

// Keep the caption inside the timeline without stretching the actual date interval.
export function scheduleBarLayout(period: Pick<Assignment, 'startDate' | 'endDate'>, range: TimelineRange, pxPerDay: number) {
  const left = dateToX(period.startDate, range, pxPerDay)
  const width = widthForDates(period.startDate, period.endDate, pxPerDay)
  const trackWidth = range.totalDays * pxPerDay
  const captionWidth = Math.min(248, trackWidth)
  const center = (Math.max(0, left) + Math.min(trackWidth, left + width)) / 2
  const captionLeft = Math.max(0, Math.min(center - captionWidth / 2, trackWidth - captionWidth))
  return { left, width, captionLeft, captionWidth }
}

// Very short project timelines can be narrower than a full pair of dates.
export function schedulePeriod({ startDate, endDate }: Pick<Assignment, 'startDate' | 'endDate'>, captionWidth: number) {
  if (captionWidth < 145) return `${inclusiveDays(startDate, endDate)}d`
  const from = captionWidth >= 215 ? 0 : startDate.slice(0, 4) === endDate.slice(0, 4) ? 5 : 2
  return `${formatDate(startDate).slice(from)} — ${formatDate(endDate).slice(from)}`
}
