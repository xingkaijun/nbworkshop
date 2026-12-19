import type { AppData, Assignment, AssignmentConflict, ISODate, Person, Project, TimelineRange } from '../types'
import { getProjectWindow, isoToDay, maxIso, minIso, todayIso, type ProjectWindow } from './date'
import { scheduleBarLayout } from './layout'

/**
 * Checks whether two inclusive date intervals conflict.
 * Same-day handover between two multi-day assignments (`endA === startB` or `endB === startA`
 * when both span >= 2 days) is allowed; single-day assignments colliding with any day remain conflicts.
 */
export const intervalsOverlap = (
  startA: ISODate,
  endA: ISODate,
  startB: ISODate,
  endB: ISODate,
): boolean => {
  if (startA < endB && startB < endA) return true
  if (startA === endA && startB <= startA && startA <= endB) return true
  if (startB === endB && startA <= startB && startB <= endA) return true
  return false
}

export const getWindowKey = (window: Pick<ProjectWindow, 'startDate' | 'endDate'>): string =>
  `${window.startDate}..${window.endDate}`

export interface OutOfWindowItem {
  assignment: Assignment
  person: Person
  project: Project
  window: ProjectWindow
  isEnded: boolean
  isDismissed: boolean
  isHiddenProject: boolean
}

export interface OutOfWindowOptions {
  today?: ISODate
  includeEnded?: boolean
  includeDismissed?: boolean
  includeHiddenProjects?: boolean
}

export interface OutOfWindowResult {
  items: OutOfWindowItem[]
  hiddenEndedCount: number
  hiddenDismissedCount: number
  hiddenProjectCount: number
  hiddenCount: number
}

export const findOutOfWindowAssignments = (
  data: AppData,
  options: OutOfWindowOptions = {},
): OutOfWindowResult => {
  const today = options.today ?? todayIso()
  const includeEnded = options.includeEnded ?? false
  const includeDismissed = options.includeDismissed ?? false
  const includeHiddenProjects = options.includeHiddenProjects ?? false

  const personById = new Map(data.people.map((person) => [person.id, person]))
  const projectById = new Map(data.projects.map((project) => [project.id, project]))
  const windowByProject = new Map<string, ProjectWindow | null>()

  const items: OutOfWindowItem[] = []
  let hiddenEndedCount = 0
  let hiddenDismissedCount = 0
  let hiddenProjectCount = 0
  let hiddenCount = 0

  for (const assignment of data.assignments) {
    const person = personById.get(assignment.personId)
    const project = projectById.get(assignment.projectId)
    if (!person || !project) continue

    let window = windowByProject.get(assignment.projectId)
    if (window === undefined) {
      window = getProjectWindow(data.ships, assignment.projectId)
      windowByProject.set(assignment.projectId, window)
    }
    if (!window) continue
    if (assignment.startDate >= window.startDate && assignment.endDate <= window.endDate) continue

    const isEnded = assignment.endDate < today
    const isDismissed = assignment.confirmedWindow === getWindowKey(window)
    const isHiddenProject = project.active === false

    const excludedByEnded = !includeEnded && isEnded
    const excludedByDismissed = !includeDismissed && isDismissed
    const excludedByHiddenProject = !includeHiddenProjects && isHiddenProject

    if (excludedByEnded) hiddenEndedCount += 1
    if (excludedByDismissed) hiddenDismissedCount += 1
    if (excludedByHiddenProject) hiddenProjectCount += 1

    if (excludedByEnded || excludedByDismissed || excludedByHiddenProject) {
      hiddenCount += 1
      continue
    }

    items.push({
      assignment,
      person,
      project,
      window,
      isEnded,
      isDismissed,
      isHiddenProject,
    })
  }

  items.sort(
    (a, b) =>
      a.assignment.startDate.localeCompare(b.assignment.startDate) ||
      a.person.name.localeCompare(b.person.name, 'en'),
  )

  return {
    items,
    hiddenEndedCount,
    hiddenDismissedCount,
    hiddenProjectCount,
    hiddenCount,
  }
}

export interface ConflictFilterOptions {
  today?: ISODate
  includeEnded?: boolean
  includeHiddenProjects?: boolean
}

export const filterActiveConflicts = (
  conflicts: AssignmentConflict[],
  data: Pick<AppData, 'assignments' | 'projects'>,
  options: ConflictFilterOptions = {},
): AssignmentConflict[] => {
  const today = options.today ?? todayIso()
  const includeEnded = options.includeEnded ?? false
  const includeHiddenProjects = options.includeHiddenProjects ?? false
  const assignmentById = new Map(data.assignments.map((assignment) => [assignment.id, assignment]))
  const projectById = new Map(data.projects.map((project) => [project.id, project]))

  return conflicts.filter((conflict) => {
    if (!includeEnded && conflict.overlapEnd < today) return false
    if (!includeHiddenProjects) {
      const first = assignmentById.get(conflict.assignmentAId)
      const second = assignmentById.get(conflict.assignmentBId)
      const firstProject = first ? projectById.get(first.projectId) : undefined
      const secondProject = second ? projectById.get(second.projectId) : undefined
      if (firstProject?.active === false || secondProject?.active === false) return false
    }
    return true
  })
}

export const findAssignmentConflicts = (assignments: Assignment[]): AssignmentConflict[] => {
  const conflicts: AssignmentConflict[] = []
  const byPerson = new Map<string, Assignment[]>()

  assignments.forEach((assignment) => {
    byPerson.set(assignment.personId, [...(byPerson.get(assignment.personId) ?? []), assignment])
  })

  byPerson.forEach((personAssignments, personId) => {
    const sorted = [...personAssignments].sort((a, b) =>
      a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate),
    )
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        if (sorted[j].startDate > sorted[i].endDate) break
        if (intervalsOverlap(sorted[i].startDate, sorted[i].endDate, sorted[j].startDate, sorted[j].endDate)) {
          conflicts.push({
            id: `${sorted[i].id}__${sorted[j].id}`,
            personId,
            assignmentAId: sorted[i].id,
            assignmentBId: sorted[j].id,
            overlapStart: maxIso(sorted[i].startDate, sorted[j].startDate),
            overlapEnd: minIso(sorted[i].endDate, sorted[j].endDate),
          })
        }
      }
    }
  })
  return conflicts
}

export const getConflictAssignmentIds = (conflicts: AssignmentConflict[]): Set<string> => {
  const ids = new Set<string>()
  conflicts.forEach((conflict) => {
    ids.add(conflict.assignmentAId)
    ids.add(conflict.assignmentBId)
  })
  return ids
}

export const countConflictedPeople = (conflicts: AssignmentConflict[]): number =>
  new Set(conflicts.map((conflict) => conflict.personId)).size

export interface PackedAssignment {
  assignment: Assignment
  lane: number
}

export const packAssignmentLanes = (assignments: Assignment[], schedule?: { range: TimelineRange; pxPerDay: number }): PackedAssignment[] => {
  const sorted = [...assignments].sort((a, b) =>
    a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate),
  )
  const laneEnds: number[] = []
  return sorted.map((assignment) => {
    // The people timeline uses dates alone. Schedule also needs room for the outside caption.
    let start = isoToDay(assignment.startDate)
    let end = isoToDay(assignment.endDate) + 1
    if (schedule) {
      const { left, width, captionLeft, captionWidth } = scheduleBarLayout(assignment, schedule.range, schedule.pxPerDay)
      start = Math.min(left, captionLeft)
      end = Math.max(left + width, captionLeft + captionWidth) + 6
    }
    let lane = laneEnds.findIndex((previousEnd) => previousEnd <= start)
    if (lane === -1) lane = laneEnds.length
    laneEnds[lane] = end
    return { assignment, lane }
  })
}
