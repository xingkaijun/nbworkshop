export { isDateOrderValid, isValidIsoDate } from '@nbw/shared'
import type { ISODate, Ship, TimelineRange, TimelineZoom } from '../types'

const DAY_MS = 86_400_000

export const isoToDay = (iso: ISODate): number => {
  const [year, month, day] = iso.split('-').map(Number)
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS)
}

export const dayToIso = (dayNumber: number): ISODate =>
  new Date(dayNumber * DAY_MS).toISOString().slice(0, 10)

export const todayIso = (): ISODate => {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export const addDays = (iso: ISODate, days: number): ISODate => dayToIso(isoToDay(iso) + days)

export const diffDays = (start: ISODate, end: ISODate): number => isoToDay(end) - isoToDay(start)

export const inclusiveDays = (start: ISODate, end: ISODate): number => diffDays(start, end) + 1

export const minIso = (...dates: ISODate[]): ISODate => dates.reduce((a, b) => (a < b ? a : b))

export const maxIso = (...dates: ISODate[]): ISODate => dates.reduce((a, b) => (a > b ? a : b))

export const clampIso = (value: ISODate, min: ISODate, max: ISODate): ISODate =>
  value < min ? min : value > max ? max : value

export const formatDate = (iso: ISODate): string => {
  const [year, month, day] = iso.split('-')
  return `${year}/${month}/${day}`
}

export const formatShortDate = (iso: ISODate): string => {
  const [, month, day] = iso.split('-')
  return `${Number(day)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1]}`
}

export const buildTimelineRange = (ships: Ship[]): TimelineRange => {
  if (ships.length === 0) {
    const start = addDays(todayIso(), -180)
    const end = addDays(todayIso(), 365)
    return { start, end, totalDays: inclusiveDays(start, end) }
  }
  const earliest = minIso(...ships.map((ship) => ship.startDate))
  const latest = maxIso(...ships.map((ship) => ship.deliveryDate))
  const start = addDays(earliest, -45)
  const end = addDays(latest, 45)
  return { start, end, totalDays: inclusiveDays(start, end) }
}

export const pixelsPerDay: Record<TimelineZoom, number> = {
  compact: 0.72,
  standard: 1.15,
  detail: 2.4,
}

export interface TimelineMonth {
  key: string
  start: ISODate
  end: ISODate
  year: number
  month: number
  dayOffset: number
  days: number
}

export interface TimelineYear {
  year: number
  dayOffset: number
  days: number
}

const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

export const getTimelineMonths = (range: TimelineRange): TimelineMonth[] => {
  const [startYear, startMonth] = range.start.split('-').map(Number)
  const [endYear, endMonth] = range.end.split('-').map(Number)
  const months: TimelineMonth[] = []
  let year = startYear
  let month = startMonth

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`
    const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth(year, month)).padStart(2, '0')}`
    const visibleStart = maxIso(monthStart, range.start)
    const visibleEnd = minIso(monthEnd, range.end)
    months.push({
      key: `${year}-${String(month).padStart(2, '0')}`,
      start: visibleStart,
      end: visibleEnd,
      year,
      month,
      dayOffset: diffDays(range.start, visibleStart),
      days: inclusiveDays(visibleStart, visibleEnd),
    })
    if (month === 12) {
      year += 1
      month = 1
    } else {
      month += 1
    }
  }
  return months
}

export const getTimelineYears = (months: TimelineMonth[]): TimelineYear[] => {
  const grouped = new Map<number, TimelineMonth[]>()
  months.forEach((month) => grouped.set(month.year, [...(grouped.get(month.year) ?? []), month]))
  return [...grouped.entries()].map(([year, yearMonths]) => ({
    year,
    dayOffset: yearMonths[0].dayOffset,
    days: yearMonths.reduce((sum, month) => sum + month.days, 0),
  }))
}

export const dateToX = (iso: ISODate, range: TimelineRange, pxPerDay: number): number =>
  diffDays(range.start, iso) * pxPerDay

export const xToDate = (x: number, range: TimelineRange, pxPerDay: number): ISODate => {
  const dayOffset = Math.round(x / pxPerDay)
  return clampIso(addDays(range.start, dayOffset), range.start, range.end)
}

export const widthForDates = (start: ISODate, end: ISODate, pxPerDay: number): number =>
  Math.max(inclusiveDays(start, end) * pxPerDay, 3)

export interface ProjectWindow {
  startDate: ISODate
  endDate: ISODate
}

export const getProjectWindow = (ships: Ship[], projectId: string): ProjectWindow | null => {
  const projectShips = ships.filter((ship) => ship.projectId === projectId)
  if (projectShips.length === 0) return null
  const startDate = minIso(...projectShips.map((ship) => ship.startDate))
  const endDate = maxIso(...projectShips.map((ship) => ship.deliveryDate))
  return { startDate, endDate }
}
