import { randomUUID } from 'node:crypto';
import {
  calculateMonthlyPayroll,
  documentContentType,
  employeeOverlapsMonth,
  isEmployeeFileName,
  isTemplateName,
  parseCalendar,
  type FileKind,
  type HrCalendar,
  type PayrollRow,
  type StoredFile,
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import { tx, type Db } from './db';
import { getEmployee, listEmployees, readAllAdminRecords, readAllMemberRecords } from './employees';
import { HttpProblem } from './errors';

// ---------------------------------------------------------------- holiday calendar

export function readCalendar(db: Db): HrCalendar & { revision: number } {
  const holidays = (db.prepare('SELECT id, start_date, end_date, name FROM holidays ORDER BY start_date, id').all() as Array<Record<string, string>>).map((r) => ({
    id: r.id,
    startDate: r.start_date,
    endDate: r.end_date,
    name: r.name,
  }));
  const workingDays = (db.prepare('SELECT id, date, name FROM working_days ORDER BY date, id').all() as Array<Record<string, string>>).map((r) => ({ id: r.id, date: r.date, name: r.name }));
  const revision = Number((db.prepare('SELECT revision FROM calendar_meta WHERE id = 1').get() as { revision: number }).revision);
  return { holidays, workingDays, revision };
}

/** Replaces holidays and make-up working days. Call inside a transaction. */
export function replaceCalendarRows(db: Db, calendar: HrCalendar): void {
  db.exec('DELETE FROM holidays; DELETE FROM working_days;');
  const h = db.prepare('INSERT INTO holidays(id, start_date, end_date, name) VALUES (?,?,?,?)');
  for (const x of calendar.holidays) h.run(x.id, x.startDate, x.endDate, x.name);
  const w = db.prepare('INSERT INTO working_days(id, date, name) VALUES (?,?,?)');
  for (const x of calendar.workingDays) w.run(x.id, x.date, x.name);
  db.prepare('UPDATE calendar_meta SET revision = revision + 1 WHERE id = 1').run();
}

export function writeCalendar(db: Db, who: Principal, revision: unknown, raw: unknown): HrCalendar & { revision: number } {
  if (!Number.isInteger(revision)) throw new HttpProblem(428, 'revision_required');
  const next = parseCalendar(raw);
  return tx(db, () => {
    const current = readCalendar(db);
    if (current.revision !== revision) throw new HttpProblem(409, 'calendar_changed');
    const added = next.holidays.filter((h) => !current.holidays.some((c) => c.id === h.id)).length + next.workingDays.filter((w) => !current.workingDays.some((c) => c.id === w.id)).length;
    const removed = current.holidays.filter((h) => !next.holidays.some((c) => c.id === h.id)).length + current.workingDays.filter((w) => !next.workingDays.some((c) => c.id === w.id)).length;
    replaceCalendarRows(db, next);
    audit(db, who, {
      action: 'calendar.update',
      entity: 'calendar',
      summary: `Holiday calendar changed: ${added} added, ${removed} removed (${next.holidays.length} holidays, ${next.workingDays.length} make-up working days)`,
      details: { snapshot: { holidays: current.holidays, workingDays: current.workingDays } },
    });
    return readCalendar(db);
  });
}

// ---------------------------------------------------------------- payroll (admin only; callers check the role)

/** HR2's monthly payroll, computed on the server so salary records never leave it except to admins. */
export function computePayroll(db: Db, month: string): PayrollRow[] {
  const { holidays, workingDays } = readCalendar(db);
  const employees = listEmployees(db).filter((e) => employeeOverlapsMonth(e, month));
  if (employees.length === 0) return [];
  // Two queries for the whole sheet instead of two per employee.
  const member = readAllMemberRecords(db);
  const admin = readAllAdminRecords(db);
  return employees.map((e) => {
    const subject = { ...e, leaves: member[e.id]?.leave ?? [], salaryHistory: admin[e.id]?.salary ?? [] };
    return { employeeId: e.id, fullName: e.fullName, projectId: e.projectId, joiningDate: e.joiningDate, status: e.status, payroll: calculateMonthlyPayroll(subject, month, holidays, workingDays) };
  });
}

// ---------------------------------------------------------------- stored files (résumés, contract templates)

const rowToFile = (r: Record<string, unknown>): StoredFile => ({
  id: String(r.id),
  kind: r.kind as FileKind,
  employeeId: r.employee_id ? String(r.employee_id) : '',
  name: String(r.name),
  contentType: String(r.content_type),
  size: Number(r.size),
  createdAt: String(r.created_at),
  createdBy: String(r.created_by),
});

const META = 'id, kind, employee_id, name, content_type, size, created_at, created_by';

export function listFiles(db: Db, kind: FileKind, employeeId?: string): StoredFile[] {
  const rows =
    kind === 'resume'
      ? db.prepare(`SELECT ${META} FROM hr_files WHERE kind = 'resume' AND employee_id = ? ORDER BY created_at DESC, id`).all(employeeId ?? '')
      : db.prepare(`SELECT ${META} FROM hr_files WHERE kind = 'template' ORDER BY name COLLATE NOCASE, id`).all();
  return (rows as Array<Record<string, unknown>>).map(rowToFile);
}

export function readFile(db: Db, kind: FileKind, id: string, employeeId?: string): { file: StoredFile; data: Uint8Array } {
  const row = db.prepare(`SELECT ${META}, data FROM hr_files WHERE id = ? AND kind = ?`).get(id, kind) as Record<string, unknown> | undefined;
  if (!row || (kind === 'resume' && row.employee_id !== employeeId)) throw new HttpProblem(404, 'file_not_found');
  return { file: rowToFile(row), data: row.data as Uint8Array };
}

/** Stores a file; inside an open transaction (the import) when `inTx` is set. */
export function insertFile(db: Db, who: Principal, kind: FileKind, name: string, data: Uint8Array, employeeId?: string, opts: { inTx?: boolean } = {}): StoredFile {
  if (kind === 'resume' ? !isEmployeeFileName(name) : !isTemplateName(name)) throw new HttpProblem(422, kind === 'resume' ? 'invalid_file_name' : 'invalid_template_name');
  if (!data.length) throw new HttpProblem(400, 'empty_file');
  const run = () => {
    let label = 'contract template';
    if (kind === 'resume') label = `file for ${getEmployee(db, employeeId ?? '').fullName}`;
    const id = (kind === 'resume' ? 'cv-' : 'tpl-') + randomUUID();
    db.prepare('INSERT INTO hr_files(id, kind, employee_id, name, content_type, size, data, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)').run(
      id, kind, kind === 'resume' ? employeeId! : null, name, documentContentType(name), data.length, data, new Date().toISOString(), who.id,
    );
    audit(db, who, { action: kind === 'resume' ? 'file.resume' : 'file.template', entity: kind === 'resume' ? 'employee' : 'template', entityId: kind === 'resume' ? employeeId : id, summary: `Uploaded ${label}: ${name}` });
    return readFile(db, kind, id, employeeId).file;
  };
  return opts.inTx ? run() : tx(db, run);
}

/** Deletes one of an employee's files. */
export function deleteEmployeeFile(db: Db, who: Principal, employeeId: string, id: string): void {
  tx(db, () => {
    const { file } = readFile(db, 'resume', id, employeeId);
    db.prepare("DELETE FROM hr_files WHERE id = ? AND kind = 'resume'").run(id);
    audit(db, who, { action: 'file.resume', entity: 'employee', entityId: employeeId, summary: `Deleted file for ${getEmployee(db, employeeId).fullName}: ${file.name}` });
  });
}

export function deleteTemplate(db: Db, who: Principal, id: string): void {
  tx(db, () => {
    const { file } = readFile(db, 'template', id);
    db.prepare("DELETE FROM hr_files WHERE id = ? AND kind = 'template'").run(id);
    audit(db, who, { action: 'file.template', entity: 'template', entityId: id, summary: `Deleted contract template ${file.name}` });
  });
}

/** Where the web app downloads an employee file from (also what an imported HR2 résumé link is rewritten to). */
export const resumeHref = (employeeId: string, fileId: string) => `/api/employees/${encodeURIComponent(employeeId)}/files/${encodeURIComponent(fileId)}`;
