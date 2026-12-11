import type {
  ContractRecord,
  EmployeeCore,
  EvaluationRecord,
  LeaveRecord,
  OvertimeRecord,
  ProjectHistoryRecord,
  RemarkRecord,
  SalaryRecord,
} from '../employee';

/**
 * An employee with all of its records, in the shape HR2 used (`Employee` in HR2's types.ts).
 * The HR pages work on this shape; `salaryHistory` and `evaluations` are always empty for members,
 * because the server never sends those records to them.
 */
export interface HrEmployee extends EmployeeCore {
  contracts: ContractRecord[];
  leaves: LeaveRecord[];
  overtime: OvertimeRecord[];
  projectHistory: ProjectHistoryRecord[];
  remarks: RemarkRecord[];
  salaryHistory: SalaryRecord[];
  evaluations: EvaluationRecord[];
}

export interface Holiday {
  id: string;
  startDate: string;
  endDate: string;
  name: string;
}

export interface WorkingDay {
  id: string;
  date: string;
  name: string;
}

/** The parts of an employee the calendar rules need. */
export type CalendarEmployee = Pick<HrEmployee, 'joiningDate' | 'resignationDate' | 'employmentBreaks' | 'leaves'>;
