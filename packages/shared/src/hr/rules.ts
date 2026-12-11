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
  const approved: { start: string; end: string; changed: boolean }[] = [];
  for (const row of next.leaves) {
    const old = previousLeaves.get(row.id);
    const changed = !old || old.startDate !== row.startDate || old.endDate !== row.endDate || old.status !== row.status;
    inRange(changed, row.startDate, row.endDate);
    if (row.status === 'Approved') approved.push({ start: row.startDate, end: row.endDate, changed });
  }
  if (approved.some((r) => r.changed)) {
    approved.sort((a, b) => a.start.localeCompare(b.start));
    let maxEnd = '';
    let maxChangedEnd = '';
    for (const row of approved) {
      if ((row.changed ? maxEnd : maxChangedEnd) >= row.start) throw new ValidationError('approved_leave_overlap');
      if (row.end > maxEnd) maxEnd = row.end;
      if (row.changed && row.end > maxChangedEnd) maxChangedEnd = row.end;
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
