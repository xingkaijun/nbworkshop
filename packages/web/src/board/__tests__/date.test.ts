import { afterEach, describe, expect, it, vi } from 'vitest'
import { seedShips } from './fixtures/seed'
import {
  addDays,
  buildTimelineRange,
  dateToX,
  getTimelineMonths,
  inclusiveDays,
  isDateOrderValid,
  isValidIsoDate,
  todayIso,
  xToDate,
} from '../utils/date'

describe('date utilities', () => {
  it('keeps all seeded ships in the original order', () => {
    expect(seedShips).toHaveLength(22)
    expect(seedShips.slice(0, 3).map((ship) => ship.hullNumber)).toEqual(['H9101', 'H9102', 'H9103'])
    expect(seedShips.slice(-4).map((ship) => ship.hullNumber)).toEqual(['TX1', 'TX2', 'TX3', 'TX4'])
  })

  it('uses UTC day arithmetic across leap days', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01')
  })

  it('builds a range that includes padding around all ships', () => {
    const range = buildTimelineRange(seedShips)
    expect(range.start).toBe('2025-01-17') // earliest start 2025-03-03 minus 45 days
    expect(range.end).toBe('2029-12-13') // latest delivery plus 45 days
    expect(range.totalDays).toBe(inclusiveDays(range.start, range.end))
  })

  it('partitions the timeline into months without losing days', () => {
    const range = buildTimelineRange(seedShips)
    const months = getTimelineMonths(range)
    expect(months.reduce((sum, month) => sum + month.days, 0)).toBe(range.totalDays)
    expect(months[0].start).toBe(range.start)
    expect(months.at(-1)?.end).toBe(range.end)
  })

  it('round-trips timeline coordinates to the same date', () => {
    const range = buildTimelineRange(seedShips)
    const date = '2027-11-28'
    expect(xToDate(dateToX(date, range, 2.4), range, 2.4)).toBe(date)
  })

  it('validates the four ship nodes in chronological order', () => {
    expect(isDateOrderValid(seedShips[0])).toBe(true)
    expect(
      isDateOrderValid({
        startDate: '2027-01-01',
        dockInDate: '2026-12-01',
        dockOutDate: '2027-02-01',
        deliveryDate: '2027-03-01',
      }),
    ).toBe(false)
  })

  it('strictly validates ISO calendar dates', () => {
    expect(isValidIsoDate('2026-01-15')).toBe(true)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2025-02-29')).toBe(false)
    expect(isValidIsoDate('2026-02-31')).toBe(false)
    expect(isValidIsoDate('2026-04-31')).toBe(false)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('2026-00-10')).toBe(false)
    expect(isValidIsoDate('2026-1-5')).toBe(false)
    expect(isValidIsoDate('not-a-date')).toBe(false)
    expect(isValidIsoDate(null)).toBe(false)
    expect(isValidIsoDate(20260115)).toBe(false)
  })

  describe('todayIso', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('returns the local YYYY-MM-DD date string', () => {
      vi.useFakeTimers()
      const earlyMorning = new Date(2026, 0, 5, 0, 5, 0)
      vi.setSystemTime(earlyMorning)
      expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(todayIso()).toBe('2026-01-05')

      const lateNight = new Date(2026, 11, 31, 23, 55, 0)
      vi.setSystemTime(lateNight)
      expect(todayIso()).toBe('2026-12-31')
    })
  })
})
