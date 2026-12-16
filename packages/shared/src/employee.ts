import { isValidIsoDate } from './dates';

export class ValidationError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export const DEPARTMENTS = ['Hull', 'Coating', 'Machinery', 'Electric', 'CCS', 'Outfitting', 'HSE', 'HR', 'Management', 'Admin', 'CHS'] as const;
export const POSITIONS = [
  'Site Manager',
  'Deputy Site Manager',
  'SEC',
  'Senior Supervisor',
  'Supervisor',
  'Document Controller',
  'Cadet',
  'Specialist',
] as const;
export const EMPLOYEE_STATUSES = ['Active', 'Resigned'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export interface EmploymentBreak {
  lastDay: string;
  returnDate: string;
}

/** Everything about an employee that both roles may see. Salary and evaluations are separate records. */
export interface EmployeeCore {
  id: string;
  fullName: string;
  photoUrl: string;
  phone: string;
  email: string;
  personalEmail: string;
  birthday: string;
  address: string;
  doorCardNumber: string;
  idNumber: string;
  passport: string;
  annualLeaveEntitlement: number;
  projectId: string;
  department: string;
  position: string;
  status: EmployeeStatus;
  joiningDate: string;
  resignationDate: string;
  employmentBreaks: EmploymentBreak[];
  resumeUrl: string;
}

/**
 * Where the request to disable a leaver's kjx-auth account stands. '' = never asked. `not_linked`: the employee has
 * no linked account, so nothing was sent (an admin checks Auth by hand). `account_disabled`: re-employed, but the
 * account is disabled in Auth (an admin re-enables it).
 */
export const DISABLE_STATUSES = ['', 'requested', 'already_disabled', 'failed', 'withdrawn', 'not_linked', 'account_disabled'] as const;
export type DisableStatus = (typeof DISABLE_STATUSES)[number];

/**
 * The employee's kjx-auth sign-in account, kept by the server. Read-only for clients: parseEmployeeCore ignores it,
 * and changing it never bumps the employee version.
 */
export interface EmployeeAccount {
  /** kjx-auth user id; '' while no account is linked. */
  userId: string;
  username: string;
  disableStatus: DisableStatus;
}

export interface EmployeeRow extends EmployeeCore {
  /** Server-assigned display code; id remains the immutable record key. */
  employeeNumber: string;
  version: number;
  updatedAt: string;
  updatedBy: string;
  account: EmployeeAccount;
}

/**
 * Result of creating a sign-in account (POST /api/employees and POST /api/employees/:id/account). The temporary
 * password is in this response only; the server never stores it.
 */
export type AccountProvision =
  /**
   * `replayed`: kjx-auth had already created this account for this employee (an earlier attempt whose answer was
   * lost); the password is a new one and the earlier one no longer works. `linkSaved: false`: the account exists but
   * NB Workbench could not store the link; creating the account again replays safely and saves it.
   */
  | { status: 'created'; username: string; tempPassword: string; roles: Record<string, string>; replayed: boolean; linkSaved: boolean }
  /**
   * The account kjx-auth created earlier for this employee was already used (first sign-in done) or is disabled: it
   * is linked now, and no password is issued.
   */
  | { status: 'linked_existing'; username: string; accountDisabled: boolean; linkSaved: boolean }
  /** e.g. username_taken, invalid_username, email_domain_not_allowed, rate_limited, unavailable */
  | { status: 'failed'; error: string }
  /** Only active employees get an account. */
  | { status: 'skipped'; reason: 'not_active' }
  /** The server has no kjx-auth service client configured. */
  | { status: 'disabled' };

/** What the account request was about: a resignation, a re-employment, or a deleted employee record. */
export type AccountAction = 'disable' | 'withdraw' | 'delete';

/**
 * What happened to the sign-in account after a resignation (`disable`), a re-employment (`withdraw`) or a deletion
 * (`delete`), returned by PUT /api/employees/:id when the status changed, by DELETE /api/employees/:id and by
 * POST /api/employees/:id/account/disable-request.
 */
export type AccountDisableOutcome =
  | { action: 'disable' | 'delete'; status: 'requested' | 'already_disabled'; username: string }
  | { action: 'withdraw'; status: 'withdrawn'; username: string; withdrawn: boolean }
  /** Re-employed, but the account is disabled in Auth: an admin has to re-enable it. */
  | { action: 'withdraw'; status: 'account_disabled'; username: string; withdrawn: boolean }
  /** No linked account: nothing was sent to Auth. */
  | { action: AccountAction; status: 'not_linked' }
  | { action: AccountAction; status: 'failed'; username: string; error: string }
  | { action: AccountAction; status: 'disabled' };

/** kjx-auth's username rule. */
export const AUTH_USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;

/** Company email domains that get a sign-in account, unless the server is configured otherwise. */
export const DEFAULT_ACCOUNT_EMAIL_DOMAINS: readonly string[] = ['pgnewbuilding.com'];

export type AccountUsername = { ok: true; username: string } | { ok: false; error: 'invalid_username' | 'email_domain_not_allowed' };

/**
 * The sign-in username for a company email: the part before `@`, lowercased. The domain must be one of `domains`
 * (case-insensitive), and the username must fit kjx-auth's rule.
 */
export const accountUsername = (email: string, domains: readonly string[] = DEFAULT_ACCOUNT_EMAIL_DOMAINS): AccountUsername => {
  const value = email.trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return { ok: false, error: 'invalid_username' };
  const domain = value.slice(at + 1);
  if (!domains.some((d) => d.toLowerCase() === domain)) return { ok: false, error: 'email_domain_not_allowed' };
  const local = value.slice(0, at);
  return AUTH_USERNAME.test(local) ? { ok: true, username: local } : { ok: false, error: 'invalid_username' };
};

/** Like accountUsername, or '' when the email gives no username. */
export const usernameFromEmail = (email: string, domains: readonly string[] = DEFAULT_ACCOUNT_EMAIL_DOMAINS): string => {
  const result = accountUsername(email, domains);
  return result.ok ? result.username : '';
};

// ---------------------------------------------------------------- field helpers

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown, field: string, max: number, required = false): string => {
  if (value === undefined || value === null) {
    if (required) throw new ValidationError('invalid_' + field);
    return '';
  }
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new ValidationError('invalid_' + field);
  return value;
};

const date = (value: unknown, field: string, required = false): string => {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ValidationError('invalid_' + field);
    return '';
  }
  if (!isValidIsoDate(value)) throw new ValidationError('invalid_' + field);
  return value;
};

const num = (value: unknown, field: string, min: number, max: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new ValidationError('invalid_' + field);
  return value;
};

const oneOf = <T extends string>(value: unknown, field: string, allowed: readonly T[]): T => {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new ValidationError('invalid_' + field);
  return value as T;
};

const recordId = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 100) throw new ValidationError('invalid_record_id');
  return value;
};

// ---------------------------------------------------------------- employee core

export const parseEmployeeCore = (raw: unknown, id: string): EmployeeCore => {
  const e = obj(raw);
  const breaks = e.employmentBreaks === undefined ? [] : e.employmentBreaks;
  if (!Array.isArray(breaks) || breaks.length > 100) throw new ValidationError('invalid_employmentBreaks');
  const employmentBreaks = breaks.map((item) => {
    const b = obj(item);
    const lastDay = date(b.lastDay, 'employmentBreaks', true);
    const returnDate = date(b.returnDate, 'employmentBreaks', true);
    if (returnDate <= lastDay) throw new ValidationError('invalid_employmentBreaks');
    return { lastDay, returnDate };
  });
  const status = oneOf(e.status ?? 'Active', 'status', EMPLOYEE_STATUSES);
  const joiningDate = date(e.joiningDate, 'joiningDate');
  const resignationDate = date(e.resignationDate, 'resignationDate');
  if (joiningDate && resignationDate && resignationDate < joiningDate) throw new ValidationError('invalid_resignationDate');
  return {
    id,
    fullName: text(e.fullName, 'fullName', 200, true).trim(),
    photoUrl: text(e.photoUrl, 'photoUrl', 2000),
    phone: text(e.phone, 'phone', 60),
    email: text(e.email, 'email', 200),
    personalEmail: text(e.personalEmail, 'personalEmail', 200),
    birthday: date(e.birthday, 'birthday'),
    address: text(e.address, 'address', 500),
    doorCardNumber: text(e.doorCardNumber, 'doorCardNumber', 100),
    idNumber: text(e.idNumber, 'idNumber', 100),
    passport: text(e.passport, 'passport', 100),
    // 仅在未传值（undefined）时使用默认值 12，显式传 null 应校验失败
    annualLeaveEntitlement: num(e.annualLeaveEntitlement === undefined ? 12 : e.annualLeaveEntitlement, 'annualLeaveEntitlement', 0, 366),
    projectId: text(e.projectId, 'projectId', 200),
    department: text(e.department, 'department', 60, true),
    position: text(e.position, 'position', 60, true),
    status,
    joiningDate,
    resignationDate,
    employmentBreaks,
    resumeUrl: text(e.resumeUrl, 'resumeUrl', 2000),
  };
};

// ---------------------------------------------------------------- child records

export const LEAVE_TYPES = ['Annual', 'Sick', 'Unpaid', 'Casual', 'Other'] as const;
export const APPROVAL_STATUSES = ['Approved', 'Pending'] as const;
/** Half of a working day: morning or afternoon. */
export const DAY_HALVES = ['AM', 'PM'] as const;
export type DayHalf = (typeof DAY_HALVES)[number];

export interface ContractRecord { id: string; startDate: string; endDate: string; type: string; documentUrl: string }
export interface LeaveRecord {
  id: string;
  type: (typeof LEAVE_TYPES)[number];
  startDate: string;
  endDate: string;
  days: number;
  status: (typeof APPROVAL_STATUSES)[number];
  /** Half-day leave (a single date, counted as 0.5 day). Absent for whole days. */
  half?: DayHalf;
}
export interface OvertimeRecord { id: string; date: string; days: number; reason: string; status: (typeof APPROVAL_STATUSES)[number] }
export interface ProjectHistoryRecord { id: string; projectId: string; startDate: string; endDate: string; notes: string }
export interface RemarkRecord { id: string; date: string; content: string; updatedAt: string }
export interface SalaryRecord { id: string; effectiveDate: string; amount: number; currency: string; changeReason: string }
export interface EvaluationRecord { id: string; year: number; score: number; comments: string; evaluator: string }

export interface RecordKinds {
  contract: ContractRecord;
  leave: LeaveRecord;
  overtime: OvertimeRecord;
  projectHistory: ProjectHistoryRecord;
  remark: RemarkRecord;
  salary: SalaryRecord;
  evaluation: EvaluationRecord;
}
export type RecordKind = keyof RecordKinds;

/** Kinds only an admin may read or write. They live in a separate table on the server. */
export const ADMIN_KINDS = ['salary', 'evaluation'] as const satisfies readonly RecordKind[];
export const MEMBER_KINDS = ['contract', 'leave', 'overtime', 'projectHistory', 'remark'] as const satisfies readonly RecordKind[];
export const isAdminKind = (kind: string): kind is (typeof ADMIN_KINDS)[number] => (ADMIN_KINDS as readonly string[]).includes(kind);
export const isRecordKind = (kind: string): kind is RecordKind => isAdminKind(kind) || (MEMBER_KINDS as readonly string[]).includes(kind);

const parsers: { [K in RecordKind]: (raw: Record<string, unknown>) => RecordKinds[K] } = {
  contract: (r) => {
    const startDate = date(r.startDate, 'contract', true);
    const endDate = date(r.endDate, 'contract', true);
    if (endDate < startDate) throw new ValidationError('invalid_contract');
    return { id: recordId(r.id), startDate, endDate, type: text(r.type, 'contract', 100), documentUrl: text(r.documentUrl, 'contract', 2000) };
  },
  leave: (r) => {
    const startDate = date(r.startDate, 'leave', true);
    const endDate = date(r.endDate, 'leave', true);
    if (endDate < startDate) throw new ValidationError('invalid_leave');
    const leave: LeaveRecord = {
      id: recordId(r.id),
      type: oneOf(r.type, 'leave', LEAVE_TYPES),
      startDate,
      endDate,
      days: num(r.days, 'leave', 0, 366),
      status: oneOf(r.status, 'leave', APPROVAL_STATUSES),
    };
    if (r.half !== undefined && r.half !== null && r.half !== '') {
      // A half day is one date; its length is fixed at 0.5 whatever the client sent.
      if (startDate !== endDate) throw new ValidationError('invalid_leave');
      leave.half = oneOf(r.half, 'leave', DAY_HALVES);
      leave.days = 0.5;
    }
    return leave;
  },
  overtime: (r) => ({
    id: recordId(r.id),
    date: date(r.date, 'overtime', true),
    days: num(r.days, 'overtime', 0, 1),
    reason: text(r.reason, 'overtime', 1000),
    status: oneOf(r.status, 'overtime', APPROVAL_STATUSES),
  }),
  projectHistory: (r) => {
    const startDate = date(r.startDate, 'projectHistory', true);
    const endDate = date(r.endDate, 'projectHistory');
    if (endDate && endDate < startDate) throw new ValidationError('invalid_projectHistory');
    return { id: recordId(r.id), projectId: text(r.projectId, 'projectHistory', 200, true), startDate, endDate, notes: text(r.notes, 'projectHistory', 2000) };
  },
  remark: (r) => ({
    id: recordId(r.id),
    date: date(r.date, 'remark', true),
    content: text(r.content, 'remark', 5000, true),
    updatedAt: text(r.updatedAt, 'remark', 40),
  }),
  salary: (r) => ({
    id: recordId(r.id),
    effectiveDate: date(r.effectiveDate, 'salary', true),
    amount: num(r.amount, 'salary', 0, 1e9),
    currency: text(r.currency, 'salary', 10, true),
    changeReason: text(r.changeReason, 'salary', 500),
  }),
  evaluation: (r) => ({
    id: recordId(r.id),
    year: num(r.year, 'evaluation', 1990, 2200),
    score: num(r.score, 'evaluation', 0, 100),
    comments: text(r.comments, 'evaluation', 5000),
    evaluator: text(r.evaluator, 'evaluation', 200),
  }),
};

export const MAX_RECORDS_PER_KIND = 3000;

export const parseRecords = <K extends RecordKind>(kind: K, raw: unknown): RecordKinds[K][] => {
  if (!Array.isArray(raw) || raw.length > MAX_RECORDS_PER_KIND) throw new ValidationError('invalid_' + kind);
  const parse = parsers[kind] as (r: Record<string, unknown>) => RecordKinds[K];
  const list = raw.map((item) => parse(obj(item)));
  if (new Set(list.map((r) => (r as { id: string }).id)).size !== list.length) throw new ValidationError('duplicate_record_id');
  return list;
};

/** Start and end date of a record, used for indexed range queries. Empty when the record has no date range. */
export const recordRange = (kind: RecordKind, record: RecordKinds[RecordKind]): { from: string; to: string } => {
  const r = record as unknown as Record<string, string>;
  switch (kind) {
    case 'contract':
    case 'leave':
    case 'projectHistory':
      return { from: r.startDate ?? '', to: r.endDate || r.startDate || '' };
    case 'overtime':
    case 'remark':
      return { from: r.date ?? '', to: r.date ?? '' };
    case 'salary':
      return { from: r.effectiveDate ?? '', to: r.effectiveDate ?? '' };
    default:
      return { from: '', to: '' };
  }
};
