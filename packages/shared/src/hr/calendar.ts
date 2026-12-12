// Ported from HR2 utils/calendar.ts and utils/date.ts. Dates are local calendar days (YYYY-MM-DD).
import type { CalendarEmployee, Holiday, WorkingDay } from './types';
import type { LeaveRecord } from '../employee';

/** Return YYYY-MM-DD in the local time zone. */
export const toLocalDateString = (date: Date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** Return YYYY-MM in the local time zone. */
export const toLocalMonthString = (date: Date = new Date()): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const DEFAULT_JOINING_DATE = '2022-01-01';

export const getEmployeeJoiningDate = (employee: Pick<CalendarEmployee, 'joiningDate'>) => employee.joiningDate || DEFAULT_JOINING_DATE;

const dayMs = 86400000;
export function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const stamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}

type Employment = Pick<CalendarEmployee, 'joiningDate' | 'resignationDate' | 'employmentBreaks'>;

export function employmentRanges(employee: Employment): { start: string; end: string }[] {
  let start = getEmployeeJoiningDate(employee);
  const periods = [];
  for (const gap of employee.employmentBreaks ?? []) {
    if (Date.parse(gap.returnDate) - Date.parse(gap.lastDay) === dayMs) continue; // adjacent spells have no idle day
    periods.push({ start, end: gap.lastDay });
    start = gap.returnDate;
  }
  periods.push({ start, end: employee.resignationDate || '9999-12-31' });
  return periods;
}

export const employmentRangeIsActive = (employee: Employment, start: string, end: string) =>
  start <= end && employmentRanges(employee).some((p) => p.start <= start && end <= p.end);

export const employmentIntersects = (employee: Employment, start: string, end: string) =>
  employmentRanges(employee).some((p) => p.start <= end && start <= p.end);

export const isEmployeeActiveOnDate = (employee: Employment, date: Date | string) => {
  const day = typeof date === 'string' ? date : toLocalDateString(date);
  return employmentRangeIsActive(employee, day, day);
};

/**
 * HR2's "re-employ": a resigned employee becomes active again. With a return date the time away is kept
 * as an employment break; without one the resignation is treated as a mistake and removed.
 */
export function reactivateEmployee<T extends Employment & { status: string }>(employee: T, returnDate?: string): T {
  if (employee.status !== 'Resigned') throw Error('Only a resigned employee can be reactivated.');
  const result = { ...employee, status: 'Active' };
  if (returnDate !== undefined) {
    if (!employee.resignationDate || !isIsoDay(employee.resignationDate)) throw Error('Record the previous last service day before re-employment.');
    if (!isIsoDay(returnDate) || returnDate <= employee.resignationDate) throw Error('Return date must be a valid date after the last service day.');
    result.employmentBreaks = [...(employee.employmentBreaks ?? []), { lastDay: employee.resignationDate, returnDate }];
  }
  result.resignationDate = '';
  return result;
}

export const isSpecialWorkingDay = (date: Date, workingDays: WorkingDay[] = []) => {
  const dateStr = toLocalDateString(date);
  return workingDays.some((w) => w.date === dateStr);
};

export const isHoliday = (date: Date, holidays: Holiday[] = []) => {
  const dateStr = toLocalDateString(date);
  return holidays.some((h) => dateStr >= h.startDate && dateStr <= h.endDate);
};

export const isStandardWeekend = (date: Date) => {
  const day = date.getDay();
  return day === 0 || day === 6;
};

export const isEffectiveOffDay = (date: Date, holidays: Holiday[] = [], workingDays: WorkingDay[] = []) => {
  if (isSpecialWorkingDay(date, workingDays)) return false;
  return isHoliday(date, holidays) || isStandardWeekend(date);
};

export const employeeOverlapsMonth = (employee: Employment, month: string) => {
  const [year, monthIndex] = month.split('-').map(Number);
  const monthStart = toLocalDateString(new Date(year, monthIndex - 1, 1));
  const monthEnd = toLocalDateString(new Date(year, monthIndex, 0));
  return employmentIntersects(employee, monthStart, monthEnd);
};

export const findApprovedLeaveOnDate = (employee: Pick<CalendarEmployee, 'leaves'>, date: Date | string): LeaveRecord | undefined => {
  const dateStr = typeof date === 'string' ? date : toLocalDateString(date);
  return (employee.leaves || []).find((leave) => leave.status === 'Approved' && dateStr >= leave.startDate && dateStr <= leave.endDate);
};

/** All approved leave covering the date (two half days can share a date). */
export const approvedLeavesOnDate = (employee: Pick<CalendarEmployee, 'leaves'>, date: Date | string): LeaveRecord[] => {
  const dateStr = typeof date === 'string' ? date : toLocalDateString(date);
  return (employee.leaves || []).filter((leave) => leave.status === 'Approved' && dateStr >= leave.startDate && dateStr <= leave.endDate);
};

/**
 * What each half of the date is taken up by: the approved leave covering the morning and the afternoon.
 * A whole-day record covers both; undefined means the person is at work for that half.
 */
export const leaveHalvesOnDate = (employee: Pick<CalendarEmployee, 'leaves'>, date: Date | string): { AM?: LeaveRecord; PM?: LeaveRecord } => {
  const result: { AM?: LeaveRecord; PM?: LeaveRecord } = {};
  for (const leave of approvedLeavesOnDate(employee, date)) {
    if (leave.half !== 'PM') result.AM ??= leave;
    if (leave.half !== 'AM') result.PM ??= leave;
  }
  return result;
};

/** Share of the date (0, 0.5 or 1) under approved leave that matches the test. */
export const leaveShareOnDate = (employee: Pick<CalendarEmployee, 'leaves'>, date: Date | string, test: (leave: LeaveRecord) => boolean): number => {
  const { AM, PM } = leaveHalvesOnDate(employee, date);
  return (AM && test(AM) ? 0.5 : 0) + (PM && test(PM) ? 0.5 : 0);
};

/** Annual-leave balance for a calendar year: entitlement minus approved annual-leave working days (HR2 App.tsx). */
export function annualLeaveBalance(
  employee: CalendarEmployee & { annualLeaveEntitlement: number },
  year: number,
  holidays: Holiday[],
  workingDays: WorkingDay[],
): number {
  let used = 0;
  const annual = employee.leaves.filter((leave) => leave.type === 'Annual' && leave.status === 'Approved');
  if (annual.length) {
    for (const date = new Date(year, 0, 1, 12); date.getFullYear() === year; date.setDate(date.getDate() + 1)) {
      const iso = toLocalDateString(date);
      if (isEmployeeActiveOnDate(employee, iso) && !isEffectiveOffDay(date, holidays, workingDays)) used += leaveShareOnDate(employee, iso, (leave) => leave.type === 'Annual');
    }
  }
  return (employee.annualLeaveEntitlement ?? 12) - used;
}
