import { describe, expect, it } from 'vitest';
import type { LeaveRecord, SalaryRecord } from './employee';
import {
  annualLeaveBalance,
  calculateMonthlyPayroll,
  checkAttendance,
  employeeOverlapsMonth,
  findApprovedLeaveOnDate,
  isEffectiveOffDay,
  isEmployeeActiveOnDate,
  isHoliday,
  isSpecialWorkingDay,
  mapContractDataToFields,
  parseCalendar,
  reactivateEmployee,
  validateContractData,
  attendanceCsvName,
  isEmployeeFileName,
  CALENDAR_PRESETS,
  type PayrollEmployee,
} from './hr';

const base = { joiningDate: '2026-02-10', resignationDate: '', employmentBreaks: [] as { lastDay: string; returnDate: string }[] };
const employee = {
  ...base,
  leaves: [
    { id: 'L-1', type: 'Annual', startDate: '2026-03-10', endDate: '2026-03-12', days: 3, status: 'Approved' },
    { id: 'L-2', type: 'Sick', startDate: '2026-03-20', endDate: '2026-03-20', days: 1, status: 'Pending' },
  ] as LeaveRecord[],
};

describe('calendar (ported from HR2)', () => {
  it('checks employment ranges', () => {
    expect(isEmployeeActiveOnDate(employee, '2026-02-09')).toBe(false);
    expect(isEmployeeActiveOnDate(employee, '2026-02-10')).toBe(true);
    const resigned = { ...employee, resignationDate: '2026-04-15' };
    expect(isEmployeeActiveOnDate(resigned, '2026-04-15')).toBe(true);
    expect(isEmployeeActiveOnDate(resigned, '2026-04-16')).toBe(false);
    expect(employeeOverlapsMonth(employee, '2026-01')).toBe(false);
    expect(employeeOverlapsMonth(employee, '2026-02')).toBe(true);
  });
  it('keeps the time away out of employment after a re-employment', () => {
    const back = reactivateEmployee({ ...base, status: 'Resigned', resignationDate: '2026-04-30' }, '2026-06-01');
    expect(back).toMatchObject({ status: 'Active', resignationDate: '', employmentBreaks: [{ lastDay: '2026-04-30', returnDate: '2026-06-01' }] });
    expect(isEmployeeActiveOnDate(back, '2026-05-15')).toBe(false);
    expect(isEmployeeActiveOnDate(back, '2026-06-01')).toBe(true);
    expect(() => reactivateEmployee({ ...base, status: 'Active' })).toThrow();
  });
  it('handles holidays, weekends and make-up days', () => {
    const holidays = [{ id: 'H-1', name: 'Holiday', startDate: '2026-05-01', endDate: '2026-05-03' }];
    const workingDays = [{ id: 'W-1', name: 'Make-up Day', date: '2026-05-02' }];
    expect(isHoliday(new Date(2026, 4, 1), holidays)).toBe(true);
    expect(isSpecialWorkingDay(new Date(2026, 4, 2), workingDays)).toBe(true);
    expect(isEffectiveOffDay(new Date(2026, 4, 1), holidays, workingDays)).toBe(true);
    expect(isEffectiveOffDay(new Date(2026, 4, 2), holidays, workingDays)).toBe(false);
  });
  it('finds only approved leave', () => {
    expect(findApprovedLeaveOnDate(employee, '2026-03-11')?.type).toBe('Annual');
    expect(findApprovedLeaveOnDate(employee, '2026-03-20')).toBeUndefined();
  });
  it('counts annual leave working days against the entitlement', () => {
    // 10–12 March 2026 are Tuesday to Thursday.
    expect(annualLeaveBalance({ ...employee, annualLeaveEntitlement: 12 }, 2026, [], [])).toBe(9);
    expect(annualLeaveBalance({ ...employee, annualLeaveEntitlement: 12 }, 2025, [], [])).toBe(12);
  });
  it('ships the CN presets', () => {
    expect(CALENDAR_PRESETS[2026].holidays.find((h) => h.id === 'cn-2026-sf')).toMatchObject({ startDate: '2026-02-15', endDate: '2026-02-23' });
  });
});

const rate = (date: string, amount: number, currency = 'CNY'): SalaryRecord => ({ id: date, effectiveDate: date, amount, currency, changeReason: '' });
const payEmployee = (patch: Partial<PayrollEmployee> = {}): PayrollEmployee => ({
  joiningDate: '2025-01-01', resignationDate: '', employmentBreaks: [], status: 'Active', leaves: [], salaryHistory: [rate('2025-01-01', 2175)], ...patch,
});
const absence = (type: LeaveRecord['type'], start: string, end = start, status: LeaveRecord['status'] = 'Approved'): LeaveRecord => ({ id: type + start, startDate: start, endDate: end, days: 1, status, type });
const run = (patch: Partial<PayrollEmployee> = {}, month = '2026-06') => calculateMonthlyPayroll(payEmployee(patch), month, [], []);

describe('monthly payroll (HR2 cases)', () => {
  it('respects effective dates', () => {
    expect(run({ salaryHistory: [rate('2026-07-01', 4500, 'USD'), rate('2026-01-01', 2175, 'RMB')] })).toMatchObject({ netPay: 2175, currency: 'CNY', review: '' });
    expect(run({ salaryHistory: [rate('2026-07-01', 4500)] }).review).toContain('No effective salary');
  });
  it('prorates a partial month and does not pay unpaid leave', () => {
    expect(run({ joiningDate: '2026-06-29', salaryHistory: [rate('2026-06-29', 2175)], leaves: [absence('Unpaid', '2026-06-29')] })).toMatchObject({ partial: true, actualPaidDays: 1, netPay: 100, review: '' });
  });
  it('flags rate splits, missing resignation dates and overlaps', () => {
    expect(run({ salaryHistory: [rate('2025-01-01', 2175), rate('2026-06-20', 2200)] }).review).toMatch(/split/);
    expect(run({ status: 'Resigned' }).review).toMatch(/Resignation date/);
    expect(run({ leaves: [absence('Annual', '2026-06-10'), absence('Unpaid', '2026-06-10')] }).review).toContain('Overlapping');
    expect(run({ leaves: [absence('Unpaid', '2026-06-01', '2026-06-30')] }).review).toContain('No paid');
  });
  it('keeps annual and sick paid, only on working days', () => {
    const r = calculateMonthlyPayroll(
      payEmployee({ leaves: [absence('Annual', '2026-06-01'), absence('Sick', '2026-06-02'), absence('Unpaid', '2026-06-03', '2026-06-03', 'Pending'), absence('Other', '2026-06-04'), absence('Casual', '2026-06-05'), absence('Unpaid', '2026-06-06')] }),
      '2026-06',
      [{ id: 'h', name: 'holiday', startDate: '2026-06-04', endDate: '2026-06-04' }],
      [{ id: 'w', name: 'work', date: '2026-06-06' }],
    );
    expect(r).toMatchObject({ missingDays: 2, netPay: 1975, deduction: 200 });
  });
  it('uses integer cents', () => {
    expect(run({ joiningDate: '2026-06-30', salaryHistory: [rate('2025-01-01', 100)] })).toMatchObject({ netCents: 460, netPay: 4.6, deductionCents: 9540 });
  });
});

describe('attendance rules (HR2 server checks)', () => {
  const subject = { ...base, leaves: [] as LeaveRecord[], overtime: [] as { id: string; date: string; days: number; reason: string; status: 'Approved' | 'Pending' }[] };
  it('refuses new leave outside employment and overlapping approved leave', () => {
    expect(() => checkAttendance(subject, { ...subject, leaves: [absence('Annual', '2026-01-05')] })).toThrow('attendance_outside_employment');
    const one = { ...subject, leaves: [absence('Annual', '2026-03-02', '2026-03-04')] };
    expect(() => checkAttendance(subject, one)).not.toThrow();
    expect(() => checkAttendance(one, { ...one, leaves: [...one.leaves, { ...absence('Sick', '2026-03-04'), id: 'x' }] })).toThrow('approved_leave_overlap');
  });
  it('limits approved overtime to one day per date', () => {
    const ot = (id: string, days: number) => ({ id, date: '2026-03-02', days, reason: '', status: 'Approved' as const });
    expect(() => checkAttendance(subject, { ...subject, overtime: [ot('a', 0.5), ot('b', 0.5)] })).not.toThrow();
    expect(() => checkAttendance(subject, { ...subject, overtime: [ot('a', 1), ot('b', 0.5)] })).toThrow('approved_overtime_limit');
  });
  it('does not block unrelated edits over existing problems', () => {
    const legacy = { ...subject, leaves: [absence('Annual', '2025-01-05')] };
    expect(() => checkAttendance(legacy, { ...legacy, overtime: [] })).not.toThrow();
  });
  it('refuses moving the joining date past existing leave', () => {
    const one = { ...subject, leaves: [absence('Annual', '2026-03-02')] };
    expect(() => checkAttendance(one, { ...one, joiningDate: '2026-03-10' })).toThrow('attendance_outside_employment');
  });
});

describe('calendar data, contracts and files', () => {
  it('validates holidays and make-up days', () => {
    expect(parseCalendar({ holidays: [{ id: 'h', startDate: '2026-01-01', name: 'NY' }], workingDays: [] }).holidays[0].endDate).toBe('2026-01-01');
    expect(() => parseCalendar({ holidays: [{ id: 'h', startDate: '2026-01-02', endDate: '2026-01-01', name: 'x' }], workingDays: [] })).toThrow();
    expect(() => parseCalendar({ holidays: [], workingDays: [{ id: 'w', date: 'bad', name: 'x' }] })).toThrow();
  });
  it('maps contract fields like HR2', () => {
    const data = { employee: { fullName: 'Li Si', idNumber: 'ID1' }, startDate: '2026-01-01', endDate: '2026-12-31', position: 'Supervisor', department: 'Hull', salary: 12000, currency: 'RMB', allowance: 500, project: 'VLEC', signingDate: '2025-12-20' };
    expect(validateContractData(data)).toBeNull();
    expect(validateContractData({ ...data, endDate: '2025-01-01' })).toMatch(/End date/);
    const f = mapContractDataToFields(data, new Date(2026, 0, 2));
    expect(f).toMatchObject({ name: 'Li Si', salary: '12,000', totalSalary: '12,500', holiday: '12', shipyard: 'Jiangnan', signingDate: 'December 20, 2025', today: 'January 2, 2026' });
  });
  it('accepts an omitted or cleared contract end date and still checks dates when supplied', () => {
    const data = { employee: { fullName: 'Li Si' }, startDate: '2026-01-01', position: 'Supervisor', department: 'Hull', salary: 12000, currency: 'RMB', project: 'VLEC' };
    expect(validateContractData(data)).toBeNull();
    expect(validateContractData({ ...data, endDate: '' })).toBeNull();
    expect(mapContractDataToFields(data).endDate).toBe('');
    expect(mapContractDataToFields({ ...data, endDate: '' }).endDate).toBe('');
    expect(mapContractDataToFields({ ...data, endDate: '2026-12-31' }).endDate).toBe('2026-12-31');
    expect(validateContractData({ ...data, startDate: '' })).toMatch(/start date/);
    expect(validateContractData({ ...data, endDate: '2026-02-30' })).toMatch(/valid end date/);
    expect(validateContractData({ ...data, endDate: '2025-12-31' })).toMatch(/on or after start date/);
  });
  it('escapes CSV formulas and checks résumé names', () => {
    expect(attendanceCsvName('=cmd')).toBe(`"'=cmd"`);
    expect(attendanceCsvName('A "B"')).toBe('"A ""B"""');
    expect(isEmployeeFileName('cv.pdf')).toBe(true);
    expect(isEmployeeFileName('../cv.pdf')).toBe(false);
    expect(isEmployeeFileName('cv.exe')).toBe(false);
  });
});
