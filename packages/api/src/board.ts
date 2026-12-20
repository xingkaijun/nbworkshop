import { mergeBoards, validateSchedule, type Assignment, type BoardConflict, type Project, type ScheduleData, type Ship } from '@nbw/shared';
import { audit, type AuditEntry, type Principal } from './audit';
import { tx, type Db } from './db';
import { HttpProblem } from './errors';

/** 412 with the rows that could not be merged; the client shows them and lets the user choose. */
export class BoardConflictProblem extends HttpProblem {
  constructor(readonly conflicts: BoardConflict[]) {
    super(412, 'revision_changed');
  }
}

type Row = Record<string, string | number | null>;

export const MAX_AUDIT_PER_WRITE = 30;

export const revisionTag = (revision: number) => `"b${revision}"`;

export function readBoard(db: Db): { data: ScheduleData; revision: number; tag: string } {
  const projects = (db.prepare('SELECT * FROM projects ORDER BY sort_order, name, id').all() as Row[]).map(
    (r): Project => ({ id: String(r.id), name: String(r.name), color: String(r.color), order: Number(r.sort_order), active: r.active === 1 }),
  );
  const ships = (db.prepare('SELECT * FROM ships ORDER BY sort_order, id').all() as Row[]).map(
    (r): Ship => ({
      id: String(r.id),
      projectId: String(r.project_id),
      hullNumber: String(r.hull_number),
      startDate: String(r.start_date),
      dockInDate: String(r.dock_in_date),
      dockOutDate: String(r.dock_out_date),
      trialDate: String(r.trial_date ?? ''),
      deliveryDate: String(r.delivery_date),
      contractDeliveryDate: String(r.contract_delivery_date ?? ''),
      order: Number(r.sort_order),
    }),
  );
  const assignments = (db.prepare('SELECT * FROM assignments ORDER BY start_date, id').all() as Row[]).map(
    (r): Assignment => ({
      id: String(r.id),
      personId: String(r.person_id),
      projectId: String(r.project_id),
      startDate: String(r.start_date),
      endDate: String(r.end_date),
      note: String(r.note),
      ...(r.confirmed_window !== null ? { confirmedWindow: String(r.confirmed_window) } : {}),
    }),
  );
  const revision = Number((db.prepare('SELECT revision FROM board_meta WHERE id = 1').get() as { revision: number }).revision);
  return { data: { version: 3, projects, ships, assignments }, revision, tag: revisionTag(revision) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Diff<T> {
  added: T[];
  removed: T[];
  changed: Array<{ before: T; after: T }>;
}

function diff<T extends { id: string }>(before: T[], after: T[]): Diff<T> {
  const old = new Map(before.map((item) => [item.id, item]));
  const next = new Map(after.map((item) => [item.id, item]));
  return {
    added: after.filter((item) => !old.has(item.id)),
    removed: before.filter((item) => !next.has(item.id)),
    changed: after.flatMap((item) => {
      const prev = old.get(item.id);
      return prev && !same(prev, item) ? [{ before: prev, after: item }] : [];
    }),
  };
}

/**
 * Saves `input` as the new board. When `ifMatch` is still the current revision the board is replaced as sent.
 * When someone saved in between and the client sent `base` (the board it started from), the two saves are merged
 * row by row: different projects, ships and assignments never conflict; only a row both sides changed (or a row
 * left pointing at a project the other side deleted) refuses the save with 412 and the list of those rows.
 * Rows are inserted, updated and deleted by id, each row remembers who last changed it, and every change is
 * written to the audit log.
 */
export function writeBoard(db: Db, who: Principal, ifMatch: string | undefined, input: unknown, baseInput?: unknown): ReturnType<typeof readBoard> & { merged: boolean } {
  if (!ifMatch) throw new HttpProblem(428, 'revision_required');
  let mine: ScheduleData;
  let base: ScheduleData | undefined;
  try {
    mine = validateSchedule(input);
    base = baseInput === undefined ? undefined : validateSchedule(baseInput);
  } catch {
    throw new HttpProblem(422, 'invalid_schedule');
  }
  return tx(db, () => {
    const current = readBoard(db);
    // Older clients and board imports may omit the optional column. Only an explicit empty string clears it.
    const dates = new Map(current.data.ships.map((ship) => [ship.id, ship.contractDeliveryDate]));
    const preserveContractDates = (board: ScheduleData): ScheduleData => ({
      ...board,
      ships: board.ships.map((ship) => {
        const { contractDeliveryDate, order, ...fields } = ship;
        return { ...fields, contractDeliveryDate: contractDeliveryDate ?? dates.get(ship.id) ?? '', order };
      }),
    });
    let next = preserveContractDates(mine);
    let merged = false;
    if (current.tag !== ifMatch) {
      if (!base) throw new BoardConflictProblem([]);
      const result = mergeBoards(preserveContractDates(base), next, current.data);
      if (result.conflicts.length) throw new BoardConflictProblem(result.conflicts);
      try {
        next = validateSchedule(result.merged);
      } catch {
        throw new BoardConflictProblem([]);
      }
      merged = true;
    }
    return { ...applyBoard(db, who, current, next), merged };
  });
}

/** Writes the difference between `current` and `next`. Call inside a transaction. */
function applyBoard(db: Db, who: Principal, current: ReturnType<typeof readBoard>, next: ScheduleData): ReturnType<typeof readBoard> {
  const people = new Map(
    (db.prepare('SELECT id, full_name FROM employees').all() as Array<{ id: string; full_name: string }>).map((r) => [r.id, r.full_name]),
  );
  if (next.assignments.some((a) => !people.has(a.personId))) throw new HttpProblem(422, 'unknown_person');

  const projects = diff(current.data.projects, next.projects);
  const ships = diff(current.data.ships, next.ships);
  const assignments = diff(current.data.assignments, next.assignments);
  const total = [projects, ships, assignments].reduce((n, d) => n + d.added.length + d.removed.length + d.changed.length, 0);
  if (total === 0) return current;

  const now = new Date().toISOString();
  const by = who.id;
  const projectName = (id: string) => next.projects.find((p) => p.id === id)?.name ?? current.data.projects.find((p) => p.id === id)?.name ?? id;

  // Children first when deleting, parents first when inserting.
  for (const a of assignments.removed) db.prepare('DELETE FROM assignments WHERE id = ?').run(a.id);
  for (const s of ships.removed) db.prepare('DELETE FROM ships WHERE id = ?').run(s.id);
  for (const p of projects.removed) db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);

  const upsertProject = db.prepare(
    `INSERT INTO projects(id, name, color, sort_order, active, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, sort_order=excluded.sort_order, active=excluded.active, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
  );
  for (const p of [...projects.added, ...projects.changed.map((c) => c.after)]) upsertProject.run(p.id, p.name, p.color, p.order, p.active ? 1 : 0, now, by);

  const upsertShip = db.prepare(
    `INSERT INTO ships(id, project_id, hull_number, start_date, dock_in_date, dock_out_date, trial_date, delivery_date, contract_delivery_date, sort_order, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, hull_number=excluded.hull_number, start_date=excluded.start_date, dock_in_date=excluded.dock_in_date,
       dock_out_date=excluded.dock_out_date, trial_date=excluded.trial_date, delivery_date=excluded.delivery_date, contract_delivery_date=excluded.contract_delivery_date, sort_order=excluded.sort_order, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
  );
  for (const s of [...ships.added, ...ships.changed.map((c) => c.after)])
    upsertShip.run(s.id, s.projectId, s.hullNumber, s.startDate, s.dockInDate, s.dockOutDate, s.trialDate ?? '', s.deliveryDate, s.contractDeliveryDate ?? '', s.order, now, by);

  const upsertAssignment = db.prepare(
    `INSERT INTO assignments(id, person_id, project_id, start_date, end_date, note, confirmed_window, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET person_id=excluded.person_id, project_id=excluded.project_id, start_date=excluded.start_date, end_date=excluded.end_date,
       note=excluded.note, confirmed_window=excluded.confirmed_window, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
  );
  for (const a of [...assignments.added, ...assignments.changed.map((c) => c.after)])
    upsertAssignment.run(a.id, a.personId, a.projectId, a.startDate, a.endDate, a.note, a.confirmedWindow ?? null, now, by);

  // ---- audit
  const entries: AuditEntry[] = [];
  const who_ = (id: string) => people.get(id) ?? id;
  const span = (a: Assignment) => `${a.startDate} to ${a.endDate}`;
  let reordered = 0;
  for (const p of projects.added) entries.push({ action: 'project.create', entity: 'project', entityId: p.id, summary: `Added project ${p.name}` });
  for (const p of projects.removed) entries.push({ action: 'project.delete', entity: 'project', entityId: p.id, summary: `Deleted project ${p.name}` });
  for (const { before, after } of projects.changed) {
    const parts: string[] = [];
    if (before.name !== after.name) parts.push(`renamed from ${before.name}`);
    if (before.color !== after.color) parts.push('colour changed');
    if (before.active !== after.active) parts.push(after.active ? 'shown' : 'hidden');
    if (parts.length === 0) reordered += 1;
    else entries.push({ action: 'project.update', entity: 'project', entityId: after.id, summary: `Project ${after.name}: ${parts.join(', ')}` });
  }
  for (const s of ships.added) entries.push({ action: 'ship.create', entity: 'ship', entityId: s.id, summary: `Added ship ${s.hullNumber} to ${projectName(s.projectId)}` });
  for (const s of ships.removed) entries.push({ action: 'ship.delete', entity: 'ship', entityId: s.id, summary: `Deleted ship ${s.hullNumber}` });
  for (const { before, after } of ships.changed) {
    const parts: string[] = [];
    if (before.hullNumber !== after.hullNumber) parts.push(`hull number from ${before.hullNumber}`);
    if (before.projectId !== after.projectId) parts.push(`moved to ${projectName(after.projectId)}`);
    for (const [key, label] of [['startDate', 'start'], ['dockInDate', 'dock in'], ['dockOutDate', 'dock out'], ['trialDate', 'trial'], ['deliveryDate', 'delivery'], ['contractDeliveryDate', 'contract delivery']] as const) {
      if ((before[key] ?? '') !== (after[key] ?? '')) parts.push(`${label} ${before[key] || 'none'} → ${after[key] || 'none'}`);
    }
    if (parts.length === 0) reordered += 1;
    else entries.push({ action: 'ship.update', entity: 'ship', entityId: after.id, summary: `Ship ${after.hullNumber}: ${parts.join(', ')}` });
  }
  for (const a of assignments.added)
    entries.push({ action: 'assignment.create', entity: 'assignment', entityId: a.id, summary: `Assigned ${who_(a.personId)} to ${projectName(a.projectId)} (${span(a)})` });
  for (const a of assignments.removed)
    entries.push({ action: 'assignment.delete', entity: 'assignment', entityId: a.id, summary: `Removed ${who_(a.personId)} from ${projectName(a.projectId)} (${span(a)})` });
  for (const { before, after } of assignments.changed) {
    const parts: string[] = [];
    if (before.personId !== after.personId) parts.push(`person from ${who_(before.personId)}`);
    if (before.projectId !== after.projectId) parts.push(`project from ${projectName(before.projectId)}`);
    if (before.startDate !== after.startDate || before.endDate !== after.endDate) parts.push(`dates ${span(before)} → ${span(after)}`);
    if (before.note !== after.note) parts.push('note changed');
    if (parts.length === 0) continue; // only a dismissed warning
    entries.push({ action: 'assignment.update', entity: 'assignment', entityId: after.id, summary: `${who_(after.personId)} on ${projectName(after.projectId)}: ${parts.join(', ')}` });
  }
  if (reordered > 0) entries.push({ action: 'board.reorder', entity: 'board', summary: `Reordered ${reordered} item${reordered === 1 ? '' : 's'}` });

  for (const entry of entries.slice(0, MAX_AUDIT_PER_WRITE)) audit(db, who, entry);
  if (entries.length > MAX_AUDIT_PER_WRITE) {
    audit(db, who, { action: 'board.bulk', entity: 'board', summary: `…and ${entries.length - MAX_AUDIT_PER_WRITE} more board changes in the same save` });
  }

  db.prepare('UPDATE board_meta SET revision = revision + 1 WHERE id = 1').run();
  return readBoard(db);
}

// ---------------------------------------------------------------- ship milestones for other apps (NBINS)

export const MILESTONES = [
  { key: 'start', label: 'Start', column: 'start_date' },
  { key: 'dockIn', label: 'Dock in', column: 'dock_in_date' },
  { key: 'dockOut', label: 'Dock out', column: 'dock_out_date' },
  { key: 'trial', label: 'Sea trial', column: 'trial_date' },
  { key: 'delivery', label: 'Delivery', column: 'delivery_date' },
] as const;

export interface ShipMilestones {
  hullNumber: string;
  milestones: Array<{ key: (typeof MILESTONES)[number]['key']; label: (typeof MILESTONES)[number]['label']; date: string }>;
}

/** "H2401", "h 2401", "H-2401" and "2401" are the same hull: no whitespace, no case, no leading H or H-. */
export const normalizeHull = (hull: string): string => hull.replace(/\s+/g, '').toUpperCase().replace(/^H-?/, '');

/**
 * Milestones of the ships with hull number `hull` (whatever their project's state: a delivered ship's project is
 * often hidden on the board), without the ones not planned yet, in date order. Only the hull number and the dates:
 * nothing about projects.
 */
export function readShipMilestones(db: Db, hull: string): ShipMilestones[] {
  const wanted = normalizeHull(hull);
  if (!wanted) return [];
  const rows = db
    .prepare(`SELECT s.* FROM ships s JOIN projects p ON p.id = s.project_id ORDER BY p.sort_order, p.name, s.sort_order, s.id`)
    .all() as Row[];
  return rows
    .filter((r) => normalizeHull(String(r.hull_number)) === wanted)
    .map((r) => ({
      hullNumber: String(r.hull_number),
      milestones: MILESTONES.map((m) => ({ key: m.key, label: m.label, date: String(r[m.column] ?? '') }))
        .filter((m) => m.date !== '')
        // Stable sort: equal dates keep the order start, dock in, dock out, trial, delivery.
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
    }));
}

export type ShipScheduleQuery = { hull: string } | { shipId: string };

export interface ShipSchedule {
  shipId: string;
  hullNumber: string;
  startDate: string;
  dockInDate: string;
  dockOutDate: string;
  trialDate: string;
  deliveryDate: string;
  contractDeliveryDate: string;
}

const SCHEDULE_COLUMNS = 'id, hull_number, start_date, dock_in_date, dock_out_date, trial_date, delivery_date, contract_delivery_date';

function rowToShipSchedule(row: Row): ShipSchedule {
  return {
    shipId: String(row.id ?? ''),
    hullNumber: String(row.hull_number ?? ''),
    startDate: String(row.start_date ?? ''),
    dockInDate: String(row.dock_in_date ?? ''),
    dockOutDate: String(row.dock_out_date ?? ''),
    trialDate: String(row.trial_date ?? ''),
    deliveryDate: String(row.delivery_date ?? ''),
    contractDeliveryDate: String(row.contract_delivery_date ?? ''),
  };
}

/**
 * Schedules for one ship id or one normalized hull number. Only the columns needed by the service response are
 * selected, and a hull that normalizes to nothing never turns into a fleet-wide query.
 */
export function readShipSchedules(db: Db, query: ShipScheduleQuery): ShipSchedule[] {
  if ('shipId' in query) {
    return (db.prepare(`SELECT ${SCHEDULE_COLUMNS} FROM ships WHERE id = ?`).all(query.shipId) as Row[]).map(rowToShipSchedule);
  }
  const wanted = normalizeHull(query.hull);
  if (!wanted) return [];
  const rows = db.prepare(`SELECT ${SCHEDULE_COLUMNS} FROM ships ORDER BY sort_order, id`).all() as Row[];
  return rows.filter((row) => normalizeHull(String(row.hull_number ?? '')) === wanted).map(rowToShipSchedule);
}
