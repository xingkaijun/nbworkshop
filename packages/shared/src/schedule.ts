import { isDateOrderValid, isValidIsoDate, type ISODate } from './dates';

export interface Project {
  id: string;
  name: string;
  color: string;
  order: number;
  active: boolean;
}

export interface Ship {
  id: string;
  projectId: string;
  hullNumber: string;
  startDate: ISODate;
  dockInDate: ISODate;
  dockOutDate: ISODate;
  /** Sea trial date; '' (or missing) when not planned yet. */
  trialDate?: ISODate;
  deliveryDate: ISODate;
  /** Optional contractual baseline, independent of the scheduled delivery milestone. */
  contractDeliveryDate?: ISODate;
  order: number;
}

/** A person's posting on a project. `personId` is the employee id. */
export interface Assignment {
  id: string;
  personId: string;
  projectId: string;
  startDate: ISODate;
  endDate: ISODate;
  note: string;
  /** `${window.startDate}..${window.endDate}` when an out-of-window warning is dismissed for that window. */
  confirmedWindow?: string;
}

/** The board as stored on the server. */
export interface ScheduleData {
  version: 3;
  projects: Project[];
  ships: Ship[];
  assignments: Assignment[];
}

export const emptySchedule = (): ScheduleData => ({ version: 3, projects: [], ships: [], assignments: [] });

const isString = (value: unknown): value is string => typeof value === 'string';
const isId = (value: unknown): value is string => isString(value) && value.length > 0 && value.length <= 200;
const isText = (value: unknown, max = 2000): value is string => isString(value) && value.length <= max;
const isOrder = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const unique = (ids: string[]) => new Set(ids).size === ids.length;

export const MAX_PROJECTS = 500;
export const MAX_SHIPS = 5000;
export const MAX_ASSIGNMENTS = 50000;

/** Validates board data and rebuilds it field by field, so unknown properties are never kept. */
export const validateSchedule = (value: unknown): ScheduleData => {
  const candidate = record(value);
  if (candidate.version !== 3) throw new Error('Unsupported data version.');
  if (!Array.isArray(candidate.projects) || !Array.isArray(candidate.ships) || !Array.isArray(candidate.assignments)) {
    throw new Error('Data is missing the projects, ships or assignments list.');
  }
  if (candidate.projects.length > MAX_PROJECTS || candidate.ships.length > MAX_SHIPS || candidate.assignments.length > MAX_ASSIGNMENTS) {
    throw new Error('Too many records.');
  }

  const projects: Project[] = candidate.projects.map((item) => {
    const project = record(item);
    if (
      !isId(project.id) ||
      !isText(project.name, 200) ||
      !project.name.trim() ||
      !isString(project.color) ||
      !/^#[0-9a-fA-F]{6}$/.test(project.color) ||
      !isOrder(project.order) ||
      typeof project.active !== 'boolean'
    ) {
      throw new Error('Invalid project name or color.');
    }
    return { id: project.id, name: project.name, color: project.color, order: project.order, active: project.active };
  });
  const projectIds = new Set(projects.map((project) => project.id));

  const ships: Ship[] = candidate.ships.map((item) => {
    const ship = record(item);
    if (
      !isId(ship.id) ||
      ship.id.includes('*') || // reserved for the fleet-wide particulars record
      !isId(ship.projectId) ||
      !projectIds.has(ship.projectId) ||
      !isText(ship.hullNumber, 100) ||
      !ship.hullNumber.trim() ||
      !isValidIsoDate(ship.startDate) ||
      !isValidIsoDate(ship.dockInDate) ||
      !isValidIsoDate(ship.dockOutDate) ||
      !isValidIsoDate(ship.deliveryDate) ||
      !(ship.contractDeliveryDate === undefined || ship.contractDeliveryDate === '' || isValidIsoDate(ship.contractDeliveryDate)) ||
      !(ship.trialDate === undefined || ship.trialDate === '' || isValidIsoDate(ship.trialDate)) ||
      !isOrder(ship.order) ||
      !isDateOrderValid({
        startDate: ship.startDate,
        dockInDate: ship.dockInDate,
        dockOutDate: ship.dockOutDate,
        trialDate: ship.trialDate as string | undefined,
        deliveryDate: ship.deliveryDate,
      })
    ) {
      throw new Error('Invalid ship milestones, or referenced project does not exist.');
    }
    return {
      id: ship.id,
      projectId: ship.projectId,
      hullNumber: ship.hullNumber,
      startDate: ship.startDate,
      dockInDate: ship.dockInDate,
      dockOutDate: ship.dockOutDate,
      trialDate: (ship.trialDate as string | undefined) ?? '',
      deliveryDate: ship.deliveryDate,
      ...(typeof ship.contractDeliveryDate === 'string' ? { contractDeliveryDate: ship.contractDeliveryDate } : {}),
      order: ship.order,
    };
  });

  const assignments: Assignment[] = candidate.assignments.map((item) => {
    const a = record(item);
    if (
      !isId(a.id) ||
      !isId(a.personId) ||
      !isId(a.projectId) ||
      !projectIds.has(a.projectId) ||
      !isValidIsoDate(a.startDate) ||
      !isValidIsoDate(a.endDate) ||
      a.startDate > a.endDate ||
      !isText(a.note) ||
      (a.confirmedWindow !== undefined && !isText(a.confirmedWindow, 50))
    ) {
      throw new Error('Invalid assignment, or referenced project does not exist.');
    }
    return {
      id: a.id,
      personId: a.personId,
      projectId: a.projectId,
      startDate: a.startDate,
      endDate: a.endDate,
      note: a.note,
      ...(a.confirmedWindow !== undefined ? { confirmedWindow: a.confirmedWindow as string } : {}),
    };
  });

  if (!unique(projects.map((p) => p.id)) || !unique(ships.map((s) => s.id)) || !unique(assignments.map((a) => a.id))) {
    throw new Error('Duplicate project, ship or assignment id.');
  }
  return { version: 3, projects, ships, assignments };
};

// ---------------------------------------------------------------- old standalone board files

export interface PersonRef {
  id: string;
  fullName: string;
}

export interface LegacyBoardResult {
  data: ScheduleData;
  /** Assignments whose person could not be matched to an employee. They are left out. */
  droppedAssignments: number;
  /** Names of the unmatched people (only those that had assignments). */
  unmatchedPeople: string[];
}

/**
 * Reads a JSON export of the old standalone Shipyard Resource Board (version 2) or a current one (version 3).
 * Version 2 people are matched to employees by `hrEmployeeId`, then by an exact, unambiguous full name.
 */
export const parseBoardFile = (value: unknown, employees: PersonRef[]): LegacyBoardResult => {
  const file = record(value);
  if (file.version === 3) return { data: validateSchedule(file), droppedAssignments: 0, unmatchedPeople: [] };
  if (file.version !== 2) throw new Error('Unsupported data version.');
  if (!Array.isArray(file.people) || !Array.isArray(file.assignments)) throw new Error('Data is missing the people or assignments list.');

  const byId = new Map(employees.map((e) => [e.id, e]));
  const byName = new Map<string, PersonRef[]>();
  for (const e of employees) byName.set(e.fullName.trim(), [...(byName.get(e.fullName.trim()) ?? []), e]);

  const employeeOf = new Map<string, string>();
  const nameOf = new Map<string, string>();
  for (const item of file.people) {
    const person = record(item);
    if (!isId(person.id) || !isString(person.name)) throw new Error('Invalid person record.');
    nameOf.set(person.id, person.name);
    if (isId(person.hrEmployeeId) && byId.has(person.hrEmployeeId)) {
      employeeOf.set(person.id, person.hrEmployeeId);
      continue;
    }
    const matches = byName.get(person.name.trim()) ?? [];
    if (matches.length === 1) employeeOf.set(person.id, matches[0].id);
  }

  const assignments = file.assignments.map(record);
  const kept = assignments
    .filter((a) => isString(a.personId) && employeeOf.has(a.personId))
    .map((a) => ({ ...a, personId: employeeOf.get(a.personId as string) }));
  const data = validateSchedule({ version: 3, projects: file.projects, ships: file.ships, assignments: kept });
  const unmatched = new Set<string>();
  for (const a of assignments) {
    if (isString(a.personId) && !employeeOf.has(a.personId)) unmatched.add(nameOf.get(a.personId) ?? a.personId);
  }
  return { data, droppedAssignments: assignments.length - kept.length, unmatchedPeople: [...unmatched] };
};
