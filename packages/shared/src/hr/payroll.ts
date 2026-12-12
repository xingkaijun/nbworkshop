// Ported from HR2 utils/payroll.ts. Keeps HR2's 21.75-day divisor and paid-leave policy (Annual and Sick are paid).
import type { LeaveRecord, SalaryRecord } from '../employee';
import { approvedLeavesOnDate, employmentRanges, isEffectiveOffDay, isEmployeeActiveOnDate, toLocalDateString } from './calendar';

const isPaid = (leave: LeaveRecord) => leave.type === 'Annual' || leave.type === 'Sick';
import type { CalendarEmployee, Holiday, WorkingDay } from './types';

export interface PayrollEmployee extends CalendarEmployee {
  status: string;
  salaryHistory: SalaryRecord[];
}

export interface MonthlyPayroll {
  requiredWorkingDays: number;
  potentialWorkingDays: number;
  actualPaidDays: number;
  missingDays: number;
  monthlySalary: number;
  currency: string;
  partial: boolean;
  netCents: number;
  deductionCents: number;
  netPay: number;
  deduction: number;
  review: string;
}

export function calculateMonthlyPayroll(employee: PayrollEmployee, month: string, holidays: Holiday[], workingDays: WorkingDay[]): MonthlyPayroll {
  const [year, m] = month.split('-').map(Number);
  const endDay = new Date(year, m, 0).getDate();
  const start = month + '-01';
  const end = month + '-' + endDay;
  const windows = employmentRanges(employee).filter((p) => p.start <= end && p.end >= start);
  const from = windows.length && windows[0].start > start ? windows[0].start : start;
  const last = windows.at(-1);
  const to = last && last.end < end ? last.end : end;
  const partial = windows.length !== 1 || from !== start || to !== end;
  let requiredWorkingDays = 0;
  let potentialWorkingDays = 0;
  let actualPaidDays = 0;
  let overlapConflict = false;
  for (let day = 1; day <= endDay; day++) {
    const date = new Date(year, m - 1, day);
    if (isEffectiveOffDay(date, holidays, workingDays)) continue;
    requiredWorkingDays++;
    const iso = toLocalDateString(date);
    if (!isEmployeeActiveOnDate(employee, iso)) continue;
    potentialWorkingDays++;
    const leaves = approvedLeavesOnDate(employee, iso);
    // Morning and afternoon count half a day each; a half without leave is worked and paid.
    for (const other of ['PM', 'AM'] as const) {
      const covering = leaves.filter((l) => l.half !== other);
      if (!covering.length || isPaid(covering[0])) actualPaidDays += 0.5;
      // Paid and unpaid approved leave on the same half cannot be settled automatically.
      if (covering.some((l) => isPaid(l) !== isPaid(covering[0]))) overlapConflict = true;
    }
  }
  const eligible = (employee.salaryHistory || []).filter((s) => s.effectiveDate <= to).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  const initial = eligible.filter((s) => s.effectiveDate <= from).at(-1);
  const currencyOf = (raw: string) => {
    const c = (raw || '').trim().toUpperCase();
    return c === 'RMB' ? 'CNY' : c;
  };
  const currency = initial ? currencyOf(initial.currency) : '';
  const monthlySalary = initial ? initial.amount : 0;
  const cents = (x: number) => Math.round((x + Number.EPSILON * Math.max(1, Math.abs(x))) * 100);
  let review = '';
  if (!initial) review = 'No effective salary at the start of this employment period.';
  else if (!currency || !Number.isFinite(monthlySalary) || monthlySalary < 0 || !Number.isSafeInteger(cents(monthlySalary))) review = 'Invalid salary amount or currency.';
  else if (eligible.some((s) => s.effectiveDate >= initial.effectiveDate && (s.amount !== monthlySalary || currencyOf(s.currency) !== currency)))
    review = 'Different salary rates apply in this period. Confirm the split before payment.';
  if (overlapConflict) review = 'Overlapping approved paid and unpaid leave. Check the leave records.';
  if (employee.status === 'Resigned' && !employee.resignationDate) review = 'Resignation date missing. Confirm the last service day.';
  const dailyRate = monthlySalary / 21.75;
  const rawNet = partial ? actualPaidDays * dailyRate : Math.max(0, monthlySalary - (requiredWorkingDays - actualPaidDays) * dailyRate);
  if (!review && !partial && requiredWorkingDays > 0 && !actualPaidDays && monthlySalary > 0) {
    review = 'No paid working days this month. Confirm full-month absence treatment.';
  }
  if (!review && !partial && monthlySalary - (requiredWorkingDays - actualPaidDays) * dailyRate < 0) {
    review = 'Calculated deduction exceeds monthly salary. Confirm absence treatment.';
  }
  const netCents = review ? 0 : cents(rawNet);
  const deductionCents = review ? 0 : Math.max(0, cents(monthlySalary) - netCents);
  return {
    requiredWorkingDays,
    potentialWorkingDays,
    actualPaidDays,
    missingDays: requiredWorkingDays - actualPaidDays,
    monthlySalary,
    currency,
    partial,
    netCents,
    deductionCents,
    netPay: netCents / 100,
    deduction: deductionCents / 100,
    review,
  };
}

export const isValidMonth = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= '0100-01';

/** One line of the monthly payroll sheet, as served by GET /api/payroll (admin only). */
export interface PayrollRow {
  employeeId: string;
  fullName: string;
  projectId: string;
  joiningDate: string;
  status: string;
  payroll: MonthlyPayroll;
}
