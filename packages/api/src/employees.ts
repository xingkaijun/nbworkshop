import { randomUUID } from 'node:crypto';
import {
  ADMIN_KINDS,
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
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import { tx, type Db } from './db';
import { HttpProblem } from './errors';

type Row = Record<string, string | number | null>;

const rowToEmployee = (r: Row): EmployeeRow => ({
  id: String(r.id),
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
});

export function listEmployees(db: Db): EmployeeRow[] {
  return (db.prepare('SELECT * FROM employees ORDER BY full_name COLLATE NOCASE, id').all() as Row[]).map(rowToEmployee);
}

export function getEmployee(db: Db, id: string): EmployeeRow {
  const row = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as Row | undefined;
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
    audit(db, who, { action: 'employee.create', entity: 'employee', entityId: id, summary: `Added employee ${core.fullName}` });
    return getEmployee(db, id);
  });
}

const FIELD_LABELS: Array<[keyof EmployeeCore, string]> = [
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
];

export function updateEmployee(db: Db, who: Principal, id: string, version: unknown, raw: unknown): EmployeeRow {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  const core = parseEmployeeCore(raw, id);
  return tx(db, () => {
    const current = getEmployee(db, id);
    if (current.version !== version) throw new HttpProblem(409, 'version_conflict');
    const changed = FIELD_LABELS.filter(([key]) => current[key] !== core[key]).map(([, label]) => label);
    if (JSON.stringify(current.employmentBreaks) !== JSON.stringify(core.employmentBreaks)) changed.push('employment breaks');
    if (current.birthday !== core.birthday || current.address !== core.address || current.personalEmail !== core.personalEmail) changed.push('personal details');
    if (current.annualLeaveEntitlement !== core.annualLeaveEntitlement) changed.push('annual leave entitlement');
    if (current.photoUrl !== core.photoUrl || current.resumeUrl !== core.resumeUrl) changed.push('files');
    if (changed.length === 0) return current;
    // A changed employment period must still cover the leave and overtime on file (HR2's server rule).
    const leaves = readRecords(db, id, 'leave');
    const overtime = readRecords(db, id, 'overtime');
    checkAttendance({ ...current, leaves, overtime }, { ...core, leaves, overtime });
    writeCore(db, core, { version: current.version + 1, updatedAt: new Date().toISOString(), updatedBy: who.id }, false);
    audit(db, who, {
      action: 'employee.update',
      entity: 'employee',
      entityId: id,
      summary: `Updated ${core.fullName}: ${changed.join(', ')}`,
    });
    return getEmployee(db, id);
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
    // Counts only: salary and evaluation values never go into the audit log.
    audit(db, who, {
      action: `employee.${kind}`,
      entity: 'employee',
      entityId: employeeId,
      adminOnly: isAdminKind(kind),
      summary: `${current.fullName}: ${KIND_LABEL[kind]} records changed (${before} → ${records.length})`,
    });
    return { employee: getEmployee(db, employeeId) };
  });
}

/** Member-visible records of every employee, keyed by employee id. Never reads the admin table. */
export function readAllMemberRecords(db: Db): Record<string, Partial<{ [K in RecordKind]: RecordKinds[K][] }>> {
  const out: Record<string, Record<string, unknown[]>> = {};
  for (const id of (db.prepare('SELECT id FROM employees').all() as Array<{ id: string }>).map((r) => r.id)) {
    out[id] = Object.fromEntries(MEMBER_KINDS.map((k) => [k, []]));
  }
  const rows = db.prepare('SELECT employee_id, kind, data FROM employee_records ORDER BY date_from, id').all() as Array<{ employee_id: string; kind: string; data: string }>;
  for (const r of rows) {
    if (!(MEMBER_KINDS as readonly string[]).includes(r.kind) || !out[r.employee_id]) continue;
    out[r.employee_id][r.kind].push(JSON.parse(r.data));
  }
  return out as Record<string, Partial<{ [K in RecordKind]: RecordKinds[K][] }>>;
}

/** Salary and evaluations of every employee. Callers must check the admin role first. */
export function readAllAdminRecords(db: Db): Record<string, Partial<{ [K in RecordKind]: RecordKinds[K][] }>> {
  const out: Record<string, Record<string, unknown[]>> = {};
  for (const id of (db.prepare('SELECT id FROM employees').all() as Array<{ id: string }>).map((r) => r.id)) {
    out[id] = Object.fromEntries(ADMIN_KINDS.map((k) => [k, []]));
  }
  const rows = db.prepare('SELECT employee_id, kind, data FROM employee_admin_records ORDER BY date_from, id').all() as Array<{ employee_id: string; kind: string; data: string }>;
  for (const r of rows) {
    if (!(ADMIN_KINDS as readonly string[]).includes(r.kind) || !out[r.employee_id]) continue;
    out[r.employee_id][r.kind].push(JSON.parse(r.data));
  }
  return out as Record<string, Partial<{ [K in RecordKind]: RecordKinds[K][] }>>;
}

/** Deletes an employee with all records and files. Refused while the board still assigns the person. */
export function deleteEmployee(db: Db, who: Principal, id: string, version: unknown): void {
  if (!Number.isInteger(version)) throw new HttpProblem(428, 'version_required');
  tx(db, () => {
    const current = getEmployee(db, id);
    if (current.version !== version) throw new HttpProblem(409, 'version_conflict');
    const assigned = Number((db.prepare('SELECT COUNT(*) AS n FROM assignments WHERE person_id = ?').get(id) as { n: number }).n);
    if (assigned > 0) throw new HttpProblem(409, 'employee_has_assignments');
    db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    audit(db, who, { action: 'employee.delete', entity: 'employee', entityId: id, summary: `Deleted employee ${current.fullName}` });
  });
}
