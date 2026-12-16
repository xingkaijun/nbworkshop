import { randomUUID } from 'node:crypto';
import {
  ADMIN_KINDS,
  DISABLE_STATUSES,
  checkAttendance,
  MEMBER_KINDS,
  isAdminKind,
  parseEmployeeCore,
  parseRecords,
  recordRange,
  type EmployeeCore,
  type EmployeeRow,
  type LeaveRecord,
  type OvertimeRecord,
  type RecordKind,
  type RecordKinds,
  type DisableStatus,
} from '@nbw/shared';
import { audit, type FieldChange, type Principal } from './audit';
import { tx, type Db } from './db';
import { HttpProblem } from './errors';
import { assignNewEmployeeNumber } from './employee-numbers';

type Row = Record<string, string | number | null>;

const rowToEmployee = (r: Row): EmployeeRow => ({
  id: String(r.id),
  employeeNumber: String(r.employee_number ?? r.id),
  fullName: String(r.full_name),
  photoUrl: String(r.photo_url),
  phone: String(r.phone),
  email: String(r.email),
  personalEmail: String(r.personal_email),
  birthday: String(r.birthday),
  address: String(r.address),
  doorCardNumber: String(r.door_card_number),
  idNumber: String(r.id_number),
  passport: String(r.passport),
  annualLeaveEntitlement: Number(r.annual_leave_entitlement),
  projectId: String(r.project_id),
  department: String(r.department),
  position: String(r.position),
  status: r.status === 'Resigned' ? 'Resigned' : 'Active',
  joiningDate: String(r.joining_date),
  resignationDate: String(r.resignation_date),
  employmentBreaks: JSON.parse(String(r.employment_breaks)),
  resumeUrl: String(r.resume_url),
  version: Number(r.version),
  updatedAt: String(r.updated_at),
  updatedBy: String(r.updated_by),
  account: {
    userId: String(r.auth_user_id ?? ''),
    username: String(r.auth_username ?? ''),
    disableStatus: (DISABLE_STATUSES as readonly string[]).includes(String(r.auth_disable_status ?? '')) ? (String(r.auth_disable_status ?? '') as DisableStatus) : '',
  },
});

export function listEmployees(db: Db): EmployeeRow[] {
  return (db.prepare('SELECT e.*, n.code AS employee_number FROM employees e LEFT JOIN employee_numbers n ON n.employee_id=e.id ORDER BY e.full_name COLLATE NOCASE, e.id').all() as Row[]).map(rowToEmployee);
}

export function getEmployee(db: Db, id: string): EmployeeRow {
  const row = db.prepare('SELECT e.*, n.code AS employee_number FROM employees e LEFT JOIN employee_numbers n ON n.employee_id=e.id WHERE e.id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpProblem(404, 'employee_not_found');
  return rowToEmployee(row);
}

const writeCore = (db: Db, e: EmployeeCore, extra: { version: number; updatedAt: string; updatedBy: string; createdAt?: string; extraJson?: string }, insert: boolean) => {
  const args = [
    e.fullName,
    e.photoUrl,
    e.phone,
    e.email,
    e.personalEmail,
    e.birthday,
    e.address,
    e.doorCardNumber,
    e.idNumber,
    e.passport,
    e.annualLeaveEntitlement,
    e.projectId,
    e.department,
    e.position,
    e.status,
    e.joiningDate,
    e.resignationDate,
    JSON.stringify(e.employmentBreaks),
    e.resumeUrl,
  ];
  if (insert) {
    db.prepare(
      `INSERT INTO employees (full_name, photo_url, phone, email, personal_email, birthday, address, door_card_number, id_number, passport,
        annual_leave_entitlement, project_id, department, position, status, joining_date, resignation_date, employment_breaks, resume_url,
        id, extra, version, created_at, updated_at, updated_by) VALUES (${new Array(25).fill('?').join(',')})`,
    ).run(...args, e.id, extra.extraJson ?? '{}', extra.version, extra.createdAt ?? extra.updatedAt, extra.updatedAt, extra.updatedBy);
  } else {
    db.prepare(
      `UPDATE employees SET full_name=?, photo_url=?, phone=?, email=?, personal_email=?, birthday=?, address=?, door_card_number=?, id_number=?, passport=?,
        annual_leave_entitlement=?, project_id=?, department=?, position=?, status=?, joining_date=?, resignation_date=?, employment_breaks=?, resume_url=?,
        version=?, updated_at=?, updated_by=? WHERE id=?`,
    ).run(...args, extra.version, extra.updatedAt, extra.updatedBy, e.id);
  }
};

export function createEmployee(db: Db, who: Principal, raw: unknown): EmployeeRow {
  const id = 'emp-' + randomUUID();
  const core = parseEmployeeCore(raw, id);
  return tx(db, () => {
    const now = new Date().toISOString();
    writeCore(db, core, { version: 1, updatedAt: now, updatedBy: who.id }, true);
    assignNewEmployeeNumber(db, id);
    audit(db, who, { action: 'employee.create', entity: 'employee', entityId: id, summary: `Added employee ${core.fullName}` });
    return getEmployee(db, id);
  });
}

/** Fields compared on update, in the order the change log lists them. */
const FIELDS: Array<[keyof EmployeeCore, string]> = [
  ['fullName', 'name'],
  ['department', 'department'],
  ['position', 'position'],
  ['status', 'status'],
  ['projectId', 'project'],
  ['joiningDate', 'joining date'],
  ['resignationDate', 'resignation date'],
  ['phone', 'phone'],
  ['email', 'email'],
  ['passport', 'passport'],
  ['idNumber', 'ID number'],
  ['doorCardNumber', 'door card'],
  ['employmentBreaks', 'employment breaks'],
  ['birthday', 'birthday'],
  ['address', 'address'],
  ['personalEmail', 'personal email'],
  ['annualLeaveEntitlement', 'annual leave entitlement'],
  ['photoUrl', 'photo'],
  ['resumeUrl', 'résumé link'],
];

/** ID card and passport numbers: the change log keeps only the last four characters. */
const MASKED = new Set<keyof EmployeeCore>(['idNumber', 'passport']);

export const maskId = (value: string) => (value ? '****' + value.slice(-4) : '');

const fieldText = (key: keyof EmployeeCore, value: EmployeeCore[keyof EmployeeCore]): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return MASKED.has(key) ? maskId(text) : text;
};

/** The fields that differ between two versions of an employee, with masked before and after values. */
export function employeeChanges(before: EmployeeCore, after: EmployeeCore): FieldChange[] {
  return FIELDS.flatMap(([key, field]) => {
    const from = fieldText(key, before[key]);
    const to = fieldText(key, after[key]);
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) return [];
    return [{ field, before: from, after: to }];
  });
}

const short = (text: string) => (text === '' ? '(empty)' : text.length > 40 ? text.slice(0, 39) + '…' : text);

/** Saves the employee; returns the saved row and the row as it was before (the same row when nothing changed). */
export function updateEmployee(db: Db, who: Principal, id: string, version: unknown, raw: unknown): { employee: EmployeeRow; before: EmployeeRow } {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  const core = parseEmployeeCore(raw, id);
  return tx(db, () => {
    const current = getEmployee(db, id);
    if (current.version !== version) throw new HttpProblem(409, 'version_conflict');
    const changes = employeeChanges(current, core);
    if (changes.length === 0) return { employee: current, before: current };
    // A changed employment period must still cover the leave and overtime on file (HR2's server rule).
    const leaves = readRecords(db, id, 'leave');
    const overtime = readRecords(db, id, 'overtime');
    checkAttendance({ ...current, leaves, overtime }, { ...core, leaves, overtime });
    writeCore(db, core, { version: current.version + 1, updatedAt: new Date().toISOString(), updatedBy: who.id }, false);
    audit(db, who, {
      action: 'employee.update',
      entity: 'employee',
      entityId: id,
      summary: `Updated ${core.fullName}: ${changes.map((c) => `${c.field} ${short(c.before)} → ${short(c.after)}`).join('; ')}`,
      details: { changes },
    });
    return { employee: getEmployee(db, id), before: current };
  });
}

// ---------------------------------------------------------------- child records

const recordsTable = (kind: RecordKind) => (isAdminKind(kind) ? 'employee_admin_records' : 'employee_records');

export function readRecords<K extends RecordKind>(db: Db, employeeId: string, kind: K): RecordKinds[K][] {
  const rows = db
    .prepare(`SELECT data FROM ${recordsTable(kind)} WHERE employee_id = ? AND kind = ? ORDER BY date_from, id`)
    .all(employeeId, kind) as Array<{ data: string }>;
  return rows.map((r) => JSON.parse(r.data));
}

/** Records the caller is allowed to see, keyed by kind. Admin kinds are only read for admins. */
export function readAllRecords(db: Db, who: Principal, employeeId: string): Partial<{ [K in RecordKind]: RecordKinds[K][] }> {
  const out: Record<string, unknown[]> = {};
  for (const kind of MEMBER_KINDS) out[kind] = readRecords(db, employeeId, kind);
  if (who.role === 'admin') for (const kind of ADMIN_KINDS) out[kind] = readRecords(db, employeeId, kind);
  return out as Partial<{ [K in RecordKind]: RecordKinds[K][] }>;
}


const KIND_LABEL: Record<RecordKind, string> = {
  contract: 'contract',
  leave: 'leave',
  overtime: 'overtime',
  projectHistory: 'project history',
  remark: 'remark',
  salary: 'salary',
  evaluation: 'evaluation',
};

export function replaceRecords(db: Db, who: Principal, employeeId: string, kind: RecordKind, version: unknown, raw: unknown): { employee: EmployeeRow } {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  const records = parseRecords(kind, raw);
  const table = recordsTable(kind);
  return tx(db, () => {
    const current = getEmployee(db, employeeId);
    if (current.version !== version) throw new HttpProblem(409, 'version_conflict');
    const previous = readRecords(db, employeeId, kind);
    const before = previous.length;
    if (kind === 'leave' || kind === 'overtime') {
      // Overlapping approved leave, more than one day of overtime per date, or records outside employment are refused.
      const leaves = readRecords(db, employeeId, 'leave');
      const overtime = readRecords(db, employeeId, 'overtime');
      checkAttendance(
        { ...current, leaves, overtime },
        { ...current, leaves: kind === 'leave' ? (records as LeaveRecord[]) : leaves, overtime: kind === 'overtime' ? (records as OvertimeRecord[]) : overtime },
      );
    }
    db.prepare(`DELETE FROM ${table} WHERE employee_id = ? AND kind = ?`).run(employeeId, kind);
    const insert = db.prepare(`INSERT INTO ${table}(employee_id, kind, id, date_from, date_to, data) VALUES (?,?,?,?,?,?)`);
    for (const record of records) {
      const range = recordRange(kind, record);
      insert.run(employeeId, kind, (record as { id: string }).id, range.from, range.to, JSON.stringify(record));
    }
    db.prepare('UPDATE employees SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = ?').run(new Date().toISOString(), who.id, employeeId);
    const oldById = new Map(previous.map((r) => [(r as { id: string }).id, JSON.stringify(r)]));
    const newIds = new Set(records.map((r) => (r as { id: string }).id));
    const added = records.filter((r) => !oldById.has((r as { id: string }).id)).length;
    const removed = [...oldById.keys()].filter((key) => !newIds.has(key)).length;
    const edited = records.filter((r) => {
      const old = oldById.get((r as { id: string }).id);
      return old !== undefined && old !== JSON.stringify(r);
    }).length;
    // Counts only for salary and evaluations: their values never go into the audit log. Other kinds keep a copy of
    // the list as it was, so a mistaken edit can be compared and put back.
    audit(db, who, {
      action: `employee.${kind}`,
      entity: 'employee',
      entityId: employeeId,
      adminOnly: isAdminKind(kind),
      summary: `${current.fullName}: ${KIND_LABEL[kind]} records changed (${before} → ${records.length}: ${added} added, ${removed} removed, ${edited} edited)`,
      ...(isAdminKind(kind) ? {} : { details: { snapshot: previous } }),
    });
    return { employee: getEmployee(db, employeeId) };
  });
}

type RecordsById = Record<string, Partial<{ [K in RecordKind]: RecordKinds[K][] }>>;

/** Records of the given kinds for every employee, keyed by employee id (each kind present, possibly empty). */
function readAllOf(db: Db, kinds: readonly RecordKind[], table: 'employee_records' | 'employee_admin_records'): RecordsById {
  const out: Record<string, Record<string, unknown[]>> = {};
  for (const { id } of db.prepare('SELECT id FROM employees').all() as Array<{ id: string }>) {
    out[id] = Object.fromEntries(kinds.map((k) => [k, []]));
  }
  const rows = db.prepare(`SELECT employee_id, kind, data FROM ${table} ORDER BY date_from, id`).all() as Array<{ employee_id: string; kind: string; data: string }>;
  for (const r of rows) out[r.employee_id]?.[r.kind]?.push(JSON.parse(r.data));
  return out as RecordsById;
}

/** Member-visible records of every employee, keyed by employee id. Never reads the admin table. */
export const readAllMemberRecords = (db: Db): RecordsById => readAllOf(db, MEMBER_KINDS, 'employee_records');

/** Salary and evaluations of every employee. Callers must check the admin role first. */
export const readAllAdminRecords = (db: Db): RecordsById => readAllOf(db, ADMIN_KINDS, 'employee_admin_records');

/** Deletes an employee with all records and files. Refused while the board still assigns the person. */
/** Deletes the employee and returns the row as it was (its linked sign-in account is dealt with afterwards). */
export function deleteEmployee(db: Db, who: Principal, id: string, version: unknown): EmployeeRow {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  return tx(db, () => {
    const current = getEmployee(db, id);
    if (current.version !== version) throw new HttpProblem(409, 'version_conflict');
    const assigned = Number((db.prepare('SELECT COUNT(*) AS n FROM assignments WHERE person_id = ?').get(id) as { n: number }).n);
    if (assigned > 0) throw new HttpProblem(409, 'employee_has_assignments');
    db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    audit(db, who, { action: 'employee.delete', entity: 'employee', entityId: id, summary: `Deleted employee ${current.fullName}` });
    return current;
  });
}
