import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FLEET_PARTICULARS_ID,
  isAdminKind,
  parseBoardFile,
  isEmployeeFileName,
  MAX_EMPLOYEE_FILE_BYTES,
  MAX_TEMPLATE_BYTES,
  parseCalendar,
  parseEmployeeCore,
  parseRecords,
  recordRange,
  ValidationError,
  type RecordKind,
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import { readBoard, writeBoard } from './board';
import { tx, type Db } from './db';
import { listEmployees, readAllAdminRecords, readAllMemberRecords } from './employees';
import { insertFile, readCalendar, replaceCalendarRows, resumeHref } from './hr';
import { readParticulars, writeParticularsInTx } from './particulars';
import type { StatusChange } from './employee-accounts';

export const SYSTEM_USER: Principal = { id: 'system', sid: 'cli', name: 'CLI import', role: 'admin' };
const IMPORT_USER = SYSTEM_USER;

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Reads an HR2 dataset from a JSON backup, or straight from HR2's SQLite file (`hr_state` row). */
export function loadHr2Source(path: string): unknown {
  if (/\.(sqlite|db)$/i.test(path)) {
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      const row = source.prepare('SELECT payload FROM hr_state WHERE id = 1').get() as { payload?: string } | undefined;
      if (!row?.payload) throw new Error('No HR data found in ' + path);
      return JSON.parse(row.payload);
    } finally {
      source.close();
    }
  }
  return JSON.parse(readFileSync(path, 'utf8'));
}

const CHILD_FIELDS: Array<[string, RecordKind]> = [
  ['contracts', 'contract'],
  ['leaves', 'leave'],
  ['overtime', 'overtime'],
  ['projectHistory', 'projectHistory'],
  ['remarks', 'remark'],
  ['salaryHistory', 'salary'],
  ['evaluations', 'evaluation'],
];
const CORE_FIELDS = new Set([
  'id', 'fullName', 'photoUrl', 'phone', 'email', 'personalEmail', 'birthday', 'address', 'doorCardNumber', 'idNumber', 'passport',
  'annualLeaveEntitlement', 'projectId', 'department', 'position', 'status', 'joiningDate', 'resignationDate', 'employmentBreaks', 'resumeUrl',
  ...CHILD_FIELDS.map(([field]) => field),
]);

/**
 * The whole HR dataset in HR2's JSON backup shape (employees with all seven record lists, holidays, make-up days),
 * like HR2's "Export Data to JSON". `import-hr2 <file> --force` reads it back. Includes salary and evaluations, so
 * callers must check the admin role. Stored files (résumés, templates) are not included; résumé links keep pointing
 * at the stored copies, which the database backup (`cli.mjs backup`) carries.
 */
export function exportHr2(db: Db, who: Principal): { format: 'nbworkshop-hr2'; exportedAt: string; employees: unknown[]; holidays: unknown[]; workingDays: unknown[] } {
  const rows = db.prepare('SELECT id, extra FROM employees').all() as Array<{ id: string; extra: string | null }>;
  const extraById = new Map(rows.map((r) => [r.id, obj(r.extra ? JSON.parse(r.extra) : {})]));
  const member = readAllMemberRecords(db);
  const admin = readAllAdminRecords(db);
  const employees = listEmployees(db).map((e) => {
    // Server-only metadata (version, updatedAt, updatedBy, account) is left out: HR2 never had it.
    const { version: _v, updatedAt: _u, updatedBy: _b, account: _a, ...core } = e;
    const records = { ...member[e.id], ...admin[e.id] };
    return {
      ...extraById.get(e.id),
      ...core,
      ...Object.fromEntries(CHILD_FIELDS.map(([field, kind]) => [field, records[kind] ?? []])),
    };
  });
  const { holidays, workingDays } = readCalendar(db);
  audit(db, who, {
    action: 'export.hr2',
    entity: 'import',
    summary: `Exported the HR data as JSON (${employees.length} employees, ${holidays.length} holidays, ${workingDays.length} working days)`,
  });
  return { format: 'nbworkshop-hr2', exportedAt: new Date().toISOString(), employees, holidays, workingDays };
}

export interface Hr2ImportResult {
  employees: number;
  records: number;
  /** Imported records per kind (contract, leave, overtime, projectHistory, remark, salary, evaluation). */
  byKind: Record<string, number>;
  holidays: number;
  workingDays: number;
  /** Résumé files found in the --files folder and stored; their employees now link to the stored copy. */
  resumes: number;
  /** Résumé links whose file was not in the --files folder (left as they were). */
  missingResumes: string[];
  /** Contract templates (cont*.docx) stored from the --files folder. */
  templates: number;
  /** Employees already in the database whose status the import changed (Active ↔ Resigned). */
  statusChanges: StatusChange[];
}

/** The original file name inside HR2's WebDAV attachment name (cv2-<len>-<id>-<uuid>-<name>). */
export function resumeDisplayName(fileName: string, employeeId: string): string {
  const prefix = 'cv2-' + employeeId.length + '-' + employeeId + '-';
  if (fileName.startsWith(prefix)) {
    const rest = fileName.slice(prefix.length);
    if (/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}-/i.test(rest)) return rest.slice(37);
  }
  return fileName;
}

const baseName = (url: string): string => {
  try {
    return decodeURIComponent(new URL(url, 'https://hr2.invalid/').pathname.split('/').pop() ?? '');
  } catch {
    return '';
  }
};

/**
 * Imports HR2 employees (with salary and evaluations), holidays and make-up working days. Employee ids are kept, so
 * assignments and links stay valid. Refuses to touch a database that already has employees unless `force` is set;
 * with `force`, employees with the same id are overwritten. Any invalid record aborts the whole import.
 */
export function importHr2(db: Db, payload: unknown, opts: { force?: boolean; filesDir?: string } = {}): Hr2ImportResult {
  const data = obj(payload);
  const employees = data.employees;
  if (!Array.isArray(employees)) throw new Error('The file has no employees list. Pass an HR2 backup or hr2.sqlite.');
  // Holidays and make-up days are checked up front too: a bad one aborts the whole import.
  let calendar: ReturnType<typeof parseCalendar>;
  try {
    calendar = parseCalendar({ holidays: Array.isArray(data.holidays) ? data.holidays : [], workingDays: Array.isArray(data.workingDays) ? data.workingDays : [] });
  } catch (error) {
    throw new Error(`The holiday calendar is invalid (${error instanceof ValidationError ? error.code : 'error'}); nothing was imported.`);
  }
  const { holidays, workingDays } = calendar;
  const filesDir = opts.filesDir;
  if (filesDir && (!existsSync(filesDir) || !lstatSync(filesDir).isDirectory())) throw new Error('--files must be a folder: ' + filesDir);
  const folderFiles = filesDir ? new Set(readdirSync(filesDir).filter((name) => lstatSync(join(filesDir, name)).isFile())) : new Set<string>();
  const existing = Number((db.prepare('SELECT COUNT(*) AS n FROM employees').get() as { n: number }).n);
  if (existing > 0 && !opts.force) throw new Error(`The database already has ${existing} employees. Use --force to overwrite employees with the same id.`);

  return tx(db, () => {
    const problems: string[] = [];
    const now = new Date().toISOString();
    let records = 0;
    const byKind: Record<string, number> = {};
    let resumes = 0;
    const missingResumes: string[] = [];
    const seen = new Set<string>();
    const statusChanges: StatusChange[] = [];
    const statusOf = db.prepare('SELECT status FROM employees WHERE id = ?');
    for (const raw of employees) {
      const e = obj(raw);
      const id = typeof e.id === 'string' ? e.id : '';
      try {
        if (!id || id.length > 100) throw new ValidationError('invalid_id');
        if (seen.has(id)) throw new ValidationError('duplicate_employee_id');
        seen.add(id);
        const core = parseEmployeeCore(e, id);
        const extra = Object.fromEntries(Object.entries(e).filter(([key]) => !CORE_FIELDS.has(key)));
        const before = (statusOf.get(id) as { status?: string } | undefined)?.status;
        if ((before === 'Active' || before === 'Resigned') && before !== core.status) statusChanges.push({ id, fullName: core.fullName, from: before, to: core.status });
        // Upsert, never delete: assignments refer to the employee id, and deleting would break them.
        // A re-import replaces the HR2 fields and bumps the version, so an edit open in the browser
        // gets a version conflict instead of silently overwriting the imported values.
        db.prepare(
          `INSERT INTO employees (id, full_name, photo_url, phone, email, personal_email, birthday, address, door_card_number, id_number, passport,
            annual_leave_entitlement, project_id, department, position, status, joining_date, resignation_date, employment_breaks, resume_url,
            extra, version, created_at, updated_at, updated_by) VALUES (${new Array(25).fill('?').join(',')})
           ON CONFLICT(id) DO UPDATE SET full_name=excluded.full_name, photo_url=excluded.photo_url, phone=excluded.phone, email=excluded.email,
             personal_email=excluded.personal_email, birthday=excluded.birthday, address=excluded.address, door_card_number=excluded.door_card_number,
             id_number=excluded.id_number, passport=excluded.passport, annual_leave_entitlement=excluded.annual_leave_entitlement,
             project_id=excluded.project_id, department=excluded.department, position=excluded.position, status=excluded.status,
             joining_date=excluded.joining_date, resignation_date=excluded.resignation_date, employment_breaks=excluded.employment_breaks,
             resume_url=excluded.resume_url, extra=excluded.extra, version=employees.version + 1, updated_at=excluded.updated_at,
             updated_by=excluded.updated_by`,
        ).run(
          id, core.fullName, core.photoUrl, core.phone, core.email, core.personalEmail, core.birthday, core.address, core.doorCardNumber, core.idNumber,
          core.passport, core.annualLeaveEntitlement, core.projectId, core.department, core.position, core.status, core.joiningDate, core.resignationDate,
          JSON.stringify(core.employmentBreaks), core.resumeUrl, JSON.stringify(extra), 1, now, now, SYSTEM_USER.id,
        );
        db.prepare('DELETE FROM employee_records WHERE employee_id = ?').run(id);
        db.prepare('DELETE FROM employee_admin_records WHERE employee_id = ?').run(id);
        for (const [field, kind] of CHILD_FIELDS) {
          const list = parseRecords(kind, e[field] ?? []);
          const table = isAdminKind(kind) ? 'employee_admin_records' : 'employee_records';
          const insert = db.prepare(`INSERT INTO ${table}(employee_id, kind, id, date_from, date_to, data) VALUES (?,?,?,?,?,?)`);
          for (const record of list) {
            const range = recordRange(kind, record);
            insert.run(id, kind, (record as { id: string }).id, range.from, range.to, JSON.stringify(record));
            records += 1;
            byKind[kind] = (byKind[kind] ?? 0) + 1;
          }
        }
        // Résumés lived in HR2's WebDAV folder. With --files <folder> (a copy of that folder), the file is stored
        // here and the employee's résumé link points at the stored copy.
        if (filesDir && core.resumeUrl && !/^\/api\//.test(core.resumeUrl)) {
          const fileName = baseName(core.resumeUrl);
          if (fileName && folderFiles.has(fileName)) {
            const bytes = readFileSync(join(filesDir, fileName));
            const display = resumeDisplayName(fileName, id);
            if (bytes.length > MAX_EMPLOYEE_FILE_BYTES || !isEmployeeFileName(display)) throw new ValidationError('invalid_resume_file');
            db.prepare("DELETE FROM hr_files WHERE kind = 'resume' AND employee_id = ? AND name = ?").run(id, display);
            const stored = insertFile(db, SYSTEM_USER, 'resume', display, new Uint8Array(bytes), id, { inTx: true });
            db.prepare('UPDATE employees SET resume_url = ? WHERE id = ?').run(resumeHref(id, stored.id), id);
            resumes += 1;
          } else {
            missingResumes.push(`${id}: ${fileName || core.resumeUrl}`);
          }
        }
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        problems.push(`${id || '(no id)'} ${typeof e.fullName === 'string' ? e.fullName : ''}: ${error.code}`);
      }
    }
    if (problems.length) {
      throw new Error(`${problems.length} employee record(s) are invalid; nothing was imported:\n  ` + problems.slice(0, 20).join('\n  '));
    }
    replaceCalendarRows(db, calendar);
    let templates = 0;
    if (filesDir) {
      for (const name of [...folderFiles].filter((n) => /^cont[^/\\]*\.docx$/i.test(n)).sort()) {
        const bytes = readFileSync(join(filesDir, name));
        if (!bytes.length || bytes.length > MAX_TEMPLATE_BYTES) throw new Error(`Contract template ${name} is empty or larger than 10 MB; nothing was imported.`);
        db.prepare("DELETE FROM hr_files WHERE kind = 'template' AND name = ?").run(name);
        insertFile(db, SYSTEM_USER, 'template', name, new Uint8Array(bytes), undefined, { inTx: true });
        templates += 1;
      }
    }
    // Counts only: never salary or evaluation values.
    const counts = ['contract', 'leave', 'overtime', 'projectHistory', 'remark'].map((k) => `${byKind[k] ?? 0} ${k}`).join(', ');
    audit(db, SYSTEM_USER, {
      action: 'import.hr2',
      entity: 'import',
      summary: `Imported ${employees.length} employees (${counts}), ${holidays.length} holidays, ${workingDays.length} working days, ${resumes} résumés and ${templates} contract templates from HR2`,
    });
    return { employees: employees.length, records, byKind, holidays: holidays.length, workingDays: workingDays.length, resumes, missingResumes, templates, statusChanges };
  });
}

export interface BoardImportReport {
  projects: number;
  ships: number;
  assignments: number;
  droppedAssignments: number;
  unmatchedPeople: string[];
}

/** Replaces the board with an export from the old standalone board (or a current export). */
export function importBoard(db: Db, payload: unknown): BoardImportReport {
  const people = (db.prepare('SELECT id, full_name FROM employees').all() as Array<{ id: string; full_name: string }>).map((r) => ({ id: r.id, fullName: r.full_name }));
  const result = parseBoardFile(payload, people);
  const current = readBoard(db);
  writeBoard(db, SYSTEM_USER, current.tag, result.data);
  return {
    projects: result.data.projects.length,
    ships: result.data.ships.length,
    assignments: result.data.assignments.length,
    droppedAssignments: result.droppedAssignments,
    unmatchedPeople: result.unmatchedPeople,
  };
}

export interface ParticularsImportReport {
  /** Whether the fleet-wide record (Manager & DPA) changed; null when the file has no fleet part. */
  fleet: 'updated' | 'unchanged' | null;
  updated: string[];
  unchanged: string[];
  /** Hull numbers in the file with no ship on the board. */
  unknownHulls: string[];
  /** Items left alone because the sheet already had a different value (use overwrite to replace). */
  kept: Array<{ hullNumber: string; key: string }>;
}

/**
 * Fills ship particulars from a JSON file: { ships: [{ hullNumber, values: { key: value } }] }. Ships are
 * matched by hull number (case-insensitive). Empty items are filled; items that already hold a different
 * value are kept unless `overwrite` is set. Every change is stamped "CLI import" and audited.
 */
export function importParticulars(db: Db, payload: unknown, opts: { overwrite?: boolean } = {}): ParticularsImportReport {
  const file = obj(payload);
  const list = file.ships ?? [];
  if (!Array.isArray(list) || (!list.length && !file.fleet)) throw new Error('The file has no ships list and no fleet values.');
  const ships = db.prepare('SELECT id, hull_number FROM ships').all() as Array<{ id: string; hull_number: string }>;
  // 检查 ships 表是否存在大小写不敏感重复船号，防止 Map 静默覆盖导致导入错误目标
  const byHull = new Map<string, string>();
  const duplicateHulls: string[] = [];
  for (const s of ships) {
    const trimmed = s.hull_number.trim();
    const key = trimmed.toLowerCase();
    if (byHull.has(key)) {
      duplicateHulls.push(trimmed);
    } else {
      byHull.set(key, s.id);
    }
  }
  if (duplicateHulls.length) {
    throw new Error('Duplicate hull numbers in ships table: ' + [...new Set(duplicateHulls)].join(', '));
  }
  // 将 fleet 与所有 ships 写入放在单个事务内，保证整体原子性
  return tx(db, () => {
    const report: ParticularsImportReport = { fleet: null, updated: [], unchanged: [], unknownHulls: [], kept: [] };
    const pick = (raw: unknown, current: Record<string, { value: string }>, label: string) => {
      const values: Record<string, string> = {};
      for (const [key, v] of Object.entries(obj(raw))) {
        const value = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
        if (!value) continue;
        const existing = current[key]?.value ?? '';
        if (existing && existing !== value && !opts.overwrite) {
          report.kept.push({ hullNumber: label, key });
          continue;
        }
        values[key] = value;
      }
      return values;
    };
    if (file.fleet) {
      const current = readParticulars(db, FLEET_PARTICULARS_ID);
      const saved = writeParticularsInTx(db, IMPORT_USER, FLEET_PARTICULARS_ID, current.version, { values: pick(obj(file.fleet).values, current.fields, 'fleet'), custom: [] });
      report.fleet = saved.version === current.version ? 'unchanged' : 'updated';
    }
    for (const item of list) {
      const entry = obj(item);
      const hull = typeof entry.hullNumber === 'string' ? entry.hullNumber.trim() : '';
      const shipId = byHull.get(hull.toLowerCase());
      if (!shipId) {
        report.unknownHulls.push(hull || '(no hull no.)');
        continue;
      }
      const current = readParticulars(db, shipId);
      const values = pick(entry.values, current.fields, hull);
      const custom = current.custom.map(({ id, label, value }) => ({ id, label, value }));
      const saved = writeParticularsInTx(db, IMPORT_USER, shipId, current.version, { values, custom });
      (saved.version === current.version ? report.unchanged : report.updated).push(hull);
    }
    return report;
  });
}
