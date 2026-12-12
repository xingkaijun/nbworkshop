// Server-side attendance rules, ported from HR2 server/permissions.ts (checkAttendance).
// Only newly introduced problems are refused: existing inconsistencies do not block unrelated edits.
import type { EmploymentBreak, LeaveRecord, OvertimeRecord } from '../employee';
import { ValidationError } from '../employee';
import { employmentRangeIsActive } from './calendar';

export interface AttendanceSubject {
  joiningDate: string;
  resignationDate: string;
  employmentBreaks: EmploymentBreak[];
  leaves: LeaveRecord[];
  overtime: OvertimeRecord[];
}

const sameBreaks = (a: EmploymentBreak[], b: EmploymentBreak[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** Throws ValidationError('attendance_outside_employment' | 'approved_leave_overlap' | 'approved_overtime_limit'). */
export function checkAttendance(previous: AttendanceSubject | undefined, next: AttendanceSubject): void {
  const employmentChanged =
    !previous ||
    previous.joiningDate !== next.joiningDate ||
    previous.resignationDate !== next.resignationDate ||
    !sameBreaks(previous.employmentBreaks, next.employmentBreaks);
  const inRange = (changed: boolean, start: string, end: string) => {
    if (!changed && !employmentChanged) return;
    if (!employmentRangeIsActive(next, start, end) && (changed || !previous || employmentRangeIsActive(previous, start, end))) {
      throw new ValidationError('attendance_outside_employment');
    }
  };
  const previousLeaves = new Map(previous?.leaves.map((r) => [r.id, r]));
  const approved: { start: string; end: string; half?: string; changed: boolean }[] = [];
  for (const row of next.leaves) {
    const old = previousLeaves.get(row.id);
    const changed = !old || old.startDate !== row.startDate || old.endDate !== row.endDate || old.status !== row.status || old.half !== row.half;
    inRange(changed, row.startDate, row.endDate);
    if (row.status === 'Approved') approved.push({ start: row.startDate, end: row.endDate, half: row.half, changed });
  }
  if (approved.some((r) => r.changed)) {
    // Sweep by start date; a morning and an afternoon half of the same date do not overlap.
    approved.sort((a, b) => a.start.localeCompare(b.start));
    const clash = (a: (typeof approved)[number], b: (typeof approved)[number]) =>
      a.start <= b.end && b.start <= a.end && !(a.half && b.half && a.half !== b.half);
    const open: (typeof approved)[number][] = [];
    for (const row of approved) {
      for (let i = open.length - 1; i >= 0; i--) if (open[i].end < row.start) open.splice(i, 1);
      if (open.some((o) => (o.changed || row.changed) && clash(o, row))) throw new ValidationError('approved_leave_overlap');
      open.push(row);
    }
  }
  const oldOT = new Map(previous?.overtime.map((r) => [r.id, r]));
  const approvedDays = new Map<string, number>();
  const oldApprovedDays = new Map<string, number>();
  const changedDays = new Set<string>();
  for (const row of previous?.overtime ?? []) if (row.status === 'Approved') oldApprovedDays.set(row.date, (oldApprovedDays.get(row.date) ?? 0) + row.days);
  for (const row of next.overtime) {
    const old = oldOT.get(row.id);
    const changed = !old || old.date !== row.date || old.status !== row.status || old.days !== row.days;
    inRange(changed, row.date, row.date);
    if (changed && row.status === 'Approved') changedDays.add(row.date);
    if (row.status === 'Approved') approvedDays.set(row.date, (approvedDays.get(row.date) ?? 0) + row.days);
  }
  for (const [day, total] of approvedDays)
    if (changedDays.has(day) && total > 1 && total >= (oldApprovedDays.get(day) ?? 0)) throw new ValidationError('approved_overtime_limit');
}
