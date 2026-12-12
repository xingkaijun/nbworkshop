import type { Assignment, Project, ScheduleData, Ship } from './schedule';

/**
 * Row-level three-way merge of the board. `base` is the board both sides started from, `mine` the board being
 * saved and `theirs` what the server holds now. A row (project, ship or assignment, by id) changed on one side
 * only is taken from that side; a row changed on both sides to different values is a conflict.
 */

export type BoardRowKind = 'project' | 'ship' | 'assignment';

export interface BoardConflict {
  kind: BoardRowKind;
  id: string;
  /**
   * `both-changed`: the row was changed (or deleted) on both sides.
   * `missing-project`: a ship or assignment points at a project the other side deleted.
   */
  reason: 'both-changed' | 'missing-project';
}

export interface BoardMergeResult {
  merged: ScheduleData;
  /** Empty when the merge is clean. When `prefer` is given, conflicts were settled with that side. */
  conflicts: BoardConflict[];
}

/** JSON with sorted keys, so rows compare equal regardless of property order. */
export const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

/** Ship rows always carry trialDate ('' when not planned); older data may leave it out. */
const normal = (kind: BoardRowKind, row: object): object => (kind === 'ship' && (row as Ship).trialDate === undefined ? { ...row, trialDate: '' } : row);
const key = (kind: BoardRowKind, row: object | undefined) => (row === undefined ? '' : stableStringify(normal(kind, row)));

function mergeRows<T extends { id: string }>(
  kind: BoardRowKind,
  base: T[],
  mine: T[],
  theirs: T[],
  prefer: 'mine' | 'theirs' | undefined,
  conflicts: BoardConflict[],
): T[] {
  const b = new Map(base.map((r) => [r.id, r]));
  const m = new Map(mine.map((r) => [r.id, r]));
  const t = new Map(theirs.map((r) => [r.id, r]));
  // Their order first (the server's), then rows only this side has.
  const ids = [...new Set([...theirs.map((r) => r.id), ...mine.map((r) => r.id)])];
  const out: T[] = [];
  for (const id of ids) {
    const kb = key(kind, b.get(id));
    const km = key(kind, m.get(id));
    const kt = key(kind, t.get(id));
    let pick: T | undefined;
    if (km === kt) pick = t.get(id) ?? m.get(id);
    else if (km === kb) pick = t.get(id);
    else if (kt === kb) pick = m.get(id);
    else {
      if (!prefer) conflicts.push({ kind, id, reason: 'both-changed' });
      pick = prefer === 'theirs' ? t.get(id) : m.get(id);
    }
    if (pick) out.push(pick);
  }
  return out;
}

export function mergeBoards(base: ScheduleData, mine: ScheduleData, theirs: ScheduleData, prefer?: 'mine' | 'theirs'): BoardMergeResult {
  const conflicts: BoardConflict[] = [];
  const projects: Project[] = mergeRows('project', base.projects, mine.projects, theirs.projects, prefer, conflicts);
  const ships: Ship[] = mergeRows('ship', base.ships, mine.ships, theirs.ships, prefer, conflicts);
  const assignments: Assignment[] = mergeRows('assignment', base.assignments, mine.assignments, theirs.assignments, prefer, conflicts);

  // One side deleted a project while the other added or changed a ship or assignment on it.
  const projectIds = new Set(projects.map((p) => p.id));
  const orphans = [...ships.map((s) => ['ship', s] as const), ...assignments.map((a) => ['assignment', a] as const)].filter(([, row]) => !projectIds.has(row.projectId));
  if (orphans.length && !prefer) {
    for (const [kind, row] of orphans) conflicts.push({ kind, id: row.id, reason: 'missing-project' });
  } else if (orphans.length) {
    // Settling a conflict never silently drops someone's work: bring the project back instead.
    const known = new Map([...theirs.projects, ...mine.projects, ...base.projects].map((p) => [p.id, p]));
    for (const [, row] of orphans) {
      const project = known.get(row.projectId);
      if (project && !projectIds.has(project.id)) {
        projects.push(project);
        projectIds.add(project.id);
      }
    }
  }
  return { merged: { version: 3, projects, ships, assignments }, conflicts };
}

/** True when the two boards hold the same rows (order of the lists ignored). */
export function sameBoard(a: ScheduleData, b: ScheduleData): boolean {
  const rows = (data: ScheduleData) =>
    stableStringify({
      projects: [...data.projects].sort((x, y) => (x.id < y.id ? -1 : 1)),
      ships: [...data.ships].map((s) => normal('ship', s)).sort((x, y) => ((x as Ship).id < (y as Ship).id ? -1 : 1)),
      assignments: [...data.assignments].sort((x, y) => (x.id < y.id ? -1 : 1)),
    });
  return rows(a) === rows(b);
}
