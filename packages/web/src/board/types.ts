import type { Assignment, ISODate, Project, ScheduleData, Ship } from '@nbw/shared'

export type { Assignment, ISODate, Project, ScheduleData, Ship }

/** A person on the board: the HR employee, reduced to what the board shows. `id` is the employee id. */
export interface Person {
  id: string
  name: string
  specialty: string
  note: string
  active: boolean
}

/** What the board components read: server data plus people from the employee list. */
export interface AppData {
  version: 3
  projects: Project[]
  ships: Ship[]
  people: Person[]
  assignments: Assignment[]
}

export interface AssignmentConflict {
  id: string
  personId: string
  assignmentAId: string
  assignmentBId: string
  overlapStart: ISODate
  overlapEnd: ISODate
}

export type AppPage = 'schedule' | 'people-timeline' | 'people' | 'print'
export type TimelineZoom = 'compact' | 'standard' | 'detail'

export interface TimelineRange {
  start: ISODate
  end: ISODate
  totalDays: number
}

export interface DraftAssignment {
  personId: string
  shipId: string
  projectId: string
}
