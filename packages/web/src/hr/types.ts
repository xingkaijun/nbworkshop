// The HR pages are ported from HR2. These names keep HR2's vocabulary (types.ts) on top of the shared model.
import { DEPARTMENTS, POSITIONS, type EmployeeRow, type HrEmployee } from '@nbw/shared'
export type { ContractRecord, EvaluationRecord, Holiday, LeaveRecord, OvertimeRecord, ProjectHistoryRecord, RemarkRecord, SalaryRecord, WorkingDay } from '@nbw/shared'

/** `account` is the sign-in account kept by the server (read-only here). */
export type Employee = HrEmployee & Pick<EmployeeRow, 'version' | 'updatedAt' | 'updatedBy' | 'account'> & Partial<Pick<EmployeeRow, 'employeeNumber'>>

/** HR2's three UI roles. NB Workbench has two app roles: admin → ADMIN, member → OPERATOR (members edit everything but salary). */
export enum Role {
  VIEWER = 'VIEWER',
  OPERATOR = 'OPERATOR',
  ADMIN = 'ADMIN',
}

export const EmployeeStatus = { ACTIVE: 'Active', RESIGNED: 'Resigned' } as const
export const DEPARTMENT_OPTIONS: readonly string[] = DEPARTMENTS
export const POSITION_OPTIONS: readonly string[] = POSITIONS

export const APP_NAME = 'PG SHIPMANAGEMENT PTE. LTD.'
export const APP_LOGO_URL = '/pg-logo.jpg'
