import { describe, expect, it } from 'vitest'
import type { AppData, Assignment, Person, Project, Ship } from '../types'
import { pixelsPerDay } from '../utils/date'
import { scheduleBarLayout, schedulePeriod } from '../utils/layout'
import {
  filterActiveConflicts,
  findAssignmentConflicts,
  findOutOfWindowAssignments,
  getConflictAssignmentIds,
  getWindowKey,
  intervalsOverlap,
  packAssignmentLanes,
} from '../utils/conflicts'

const assignment = (
  id: string,
  personId: string,
  startDate: string,
  endDate: string,
  overrides: Partial<Assignment> = {},
): Assignment => ({
  id,
  personId,
  projectId: `project-${id}`,
  startDate,
  endDate,
  note: '',
  ...overrides,
})

const project = (id: string, active = true): Project => ({
  id,
  name: `Project ${id}`,
  color: '#0f766e',
  order: 0,
  active,
})

const person = (id: string): Person => ({
  id,
  name: `Person ${id}`,
  specialty: 'Hull',
  note: '',
  active: true,
})

const ship = (id: string, projectId: string, startDate: string, deliveryDate: string): Ship => ({
  id,
  projectId,
  hullNumber: `H-${id}`,
  startDate,
  dockInDate: startDate,
  dockOutDate: deliveryDate,
  deliveryDate,
  order: 0,
})

describe('conflict detection', () => {
  it('allows same-day handover between multi-day assignments while catching overlaps', () => {
    expect(intervalsOverlap('2026-01-01', '2026-01-31', '2026-01-31', '2026-02-10')).toBe(false)
    expect(intervalsOverlap('2026-01-31', '2026-02-10', '2026-01-01', '2026-01-31')).toBe(false)
    expect(intervalsOverlap('2026-01-01', '2026-01-30', '2026-01-31', '2026-02-10')).toBe(false)
    expect(intervalsOverlap('2026-01-01', '2026-02-01', '2026-01-31', '2026-02-10')).toBe(true)
  })

  it('treats single-day collisions as conflicts', () => {
    expect(intervalsOverlap('2026-01-15', '2026-01-15', '2026-01-15', '2026-01-15')).toBe(true)
    expect(intervalsOverlap('2026-01-15', '2026-01-15', '2026-01-01', '2026-01-15')).toBe(true)
    expect(intervalsOverlap('2026-01-01', '2026-01-15', '2026-01-15', '2026-01-15')).toBe(true)
    expect(intervalsOverlap('2026-01-15', '2026-01-15', '2026-01-15', '2026-01-30')).toBe(true)
    expect(intervalsOverlap('2026-01-15', '2026-01-15', '2026-01-16', '2026-01-30')).toBe(false)
  })

  it('finds conflicts only for the same person', () => {
    const conflicts = findAssignmentConflicts([
      assignment('a', 'person-1', '2026-01-01', '2026-02-15'),
      assignment('b', 'person-1', '2026-02-01', '2026-03-01'),
      assignment('c', 'person-2', '2026-02-01', '2026-03-01'),
    ])
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({
      personId: 'person-1',
      overlapStart: '2026-02-01',
      overlapEnd: '2026-02-15',
    })
    expect([...getConflictAssignmentIds(conflicts)].sort()).toEqual(['a', 'b'])
  })

  it('does not flag same-day handover in findAssignmentConflicts', () => {
    const conflicts = findAssignmentConflicts([
      assignment('a', 'person-1', '2026-01-01', '2026-02-01'),
      assignment('b', 'person-1', '2026-02-01', '2026-03-01'),
    ])
    expect(conflicts).toHaveLength(0)
  })

  it('filters ended and hidden-project conflicts by default', () => {
    const data: Pick<AppData, 'assignments' | 'projects'> = {
      projects: [project('p1', true), project('p2', true), project('p3', false)],
      assignments: [
        assignment('a1', 'person-1', '2025-01-01', '2025-02-15', { projectId: 'p1' }),
        assignment('a2', 'person-1', '2025-02-01', '2025-03-01', { projectId: 'p2' }),
        assignment('b1', 'person-2', '2026-04-01', '2026-05-15', { projectId: 'p1' }),
        assignment('b2', 'person-2', '2026-05-01', '2026-06-01', { projectId: 'p2' }),
        assignment('c1', 'person-3', '2026-04-01', '2026-05-15', { projectId: 'p1' }),
        assignment('c2', 'person-3', '2026-05-01', '2026-06-01', { projectId: 'p3' }),
      ],
    }
    const all = findAssignmentConflicts(data.assignments)
    expect(all).toHaveLength(3)

    const active = filterActiveConflicts(all, data, { today: '2026-03-01' })
    expect(active.map((c) => c.personId)).toEqual(['person-2'])

    const withEnded = filterActiveConflicts(all, data, { today: '2026-03-01', includeEnded: true })
    expect(withEnded.map((c) => c.personId).sort()).toEqual(['person-1', 'person-2'])

    const withHidden = filterActiveConflicts(all, data, { today: '2026-03-01', includeHiddenProjects: true })
    expect(withHidden.map((c) => c.personId).sort()).toEqual(['person-2', 'person-3'])
  })

  it('tracks out-of-window dismissal and re-triggers when ship window moves', () => {
    const windowKey = getWindowKey({ startDate: '2026-03-01', endDate: '2026-06-01' })
    const baseData: AppData = {
      version: 3,
      projects: [project('p1', true), project('p2', false)],
      ships: [
        ship('s1', 'p1', '2026-03-01', '2026-06-01'),
        ship('s2', 'p2', '2026-03-01', '2026-06-01'),
      ],
      people: [person('person-1')],
      assignments: [
        // Active and out of window
        assignment('a-active', 'person-1', '2026-02-15', '2026-05-01', { projectId: 'p1' }),
        // Dismissed for current window
        assignment('a-dismissed', 'person-1', '2026-05-01', '2026-06-20', {
          projectId: 'p1',
          confirmedWindow: windowKey,
        }),
        // Ended before today
        assignment('a-ended', 'person-1', '2025-12-01', '2026-01-15', { projectId: 'p1' }),
        // Hidden project
        assignment('a-hidden', 'person-1', '2026-02-20', '2026-05-01', { projectId: 'p2' }),
      ],
    }

    const active = findOutOfWindowAssignments(baseData, { today: '2026-02-01' })
    expect(active.items.map((item) => item.assignment.id)).toEqual(['a-active'])
    expect(active.hiddenEndedCount).toBe(1)
    expect(active.hiddenDismissedCount).toBe(1)
    expect(active.hiddenProjectCount).toBe(1)
    expect(active.hiddenCount).toBe(3)

    const allVisible = findOutOfWindowAssignments(baseData, {
      today: '2026-02-01',
      includeEnded: true,
      includeDismissed: true,
      includeHiddenProjects: true,
    })
    expect(allVisible.items).toHaveLength(4)
    expect(allVisible.hiddenCount).toBe(0)

    // Ship window moves: previously dismissed assignment must re-trigger
    const shiftedData: AppData = {
      ...baseData,
      ships: [ship('s1', 'p1', '2026-03-01', '2026-06-10'), ship('s2', 'p2', '2026-03-01', '2026-06-01')],
    }
    const afterShift = findOutOfWindowAssignments(shiftedData, { today: '2026-02-01' })
    expect(afterShift.items.map((item) => item.assignment.id)).toEqual(['a-active', 'a-dismissed'])
  })

  it('packs overlapping periods onto separate visual lanes', () => {
    const packed = packAssignmentLanes([
      assignment('a', 'person-1', '2026-01-01', '2026-02-15'),
      assignment('b', 'person-1', '2026-02-01', '2026-03-01'),
      assignment('c', 'person-1', '2026-03-02', '2026-03-20'),
    ])
    expect(packed.find((item) => item.assignment.id === 'a')?.lane).toBe(0)
    expect(packed.find((item) => item.assignment.id === 'b')?.lane).toBe(1)
    expect(packed.find((item) => item.assignment.id === 'c')?.lane).toBe(0)
  })

  it('keeps cross-year periods unambiguous on narrow tracks', () => {
    const period = { startDate: '2026-12-31', endDate: '2027-01-02' }
    expect(schedulePeriod(period, 248)).toBe('2026/12/31 — 2027/01/02')
    expect(schedulePeriod(period, 190)).toBe('26/12/31 — 27/01/02')
    expect(schedulePeriod(period, 115)).toBe('3d')
  })

  it.each(Object.values(pixelsPerDay))('reserves space for outside labels at %s px/day', (pxPerDay) => {
    const range = { start: '2026-01-01', end: '2027-12-31', totalDays: 730 }
    const periods = [
      assignment('a', 'person-1', range.start, range.start),
      assignment('b', 'person-2', '2026-01-02', '2026-01-03'),
      assignment('c', 'person-3', range.end, range.end),
    ]
    expect(packAssignmentLanes(periods, { range, pxPerDay }).map((p) => p.lane)).toEqual([0, 1, 0])
    expect(packAssignmentLanes(periods).map((p) => p.lane)).toEqual([0, 0, 0])
    const first = scheduleBarLayout(periods[0], range, pxPerDay)
    const last = scheduleBarLayout(periods[2], range, pxPerDay)
    expect(first.captionLeft).toBe(0)
    expect(first.width).toBe(3)
    expect(last.captionLeft + last.captionWidth).toBeCloseTo(range.totalDays * pxPerDay)
  })
})
