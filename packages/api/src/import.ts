import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  FLEET_PARTICULARS_ID,
  isAdminKind,
  parseBoardFile,
  parseEmployeeCore,
  parseRecords,
  recordRange,
  ValidationError,
  type RecordKind,
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import { readBoard, writeBoard } from './board';
import { tx, type Db } from './db';
import { readParticulars, writeParticularsInTx } from './particulars';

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

export interface Hr2ImportResult {
  employees: number;
  records: number;
  holidays: number;
  workingDays: number;
}

/**
 * Imports HR2 employees (with salary and evaluations), holidays and make-up working days. Employee ids are kept, so
 * assignments and links stay valid. Refuses to touch a database that already has employees unless `force` is set;
 * with `force`, employees with the same id are overwritten. Any invalid record aborts the whole import.
 */
export function importHr2(db: Db, payload: unknown, opts: { force?: boolean } = {}): Hr2ImportResult {
  const data = obj(payload);
  const employees = data.employees;
  if (!Array.isArray(employees)) throw new Error('The file has no employees list. Pass an HR2 backup or hr2.sqlite.');
  const holidays = Array.isArray(data.holidays) ? data.holidays : [];
  const workingDays = Array.isArray(data.workingDays) ? data.workingDays : [];
  const existing = Number((db.prepare('SELECT COUNT(*) AS n FROM employees').get() as { n: number }).n);
  if (existing > 0 && !opts.force) throw new Error(`The database already has ${existing} employees. Use --force to overwrite employees with the same id.`);

  return tx(db, () => {
    const problems: string[] = [];
    const now = new Date().toISOString();
    let records = 0;
    const seen = new Set<string>();
    for (const raw of employees) {
      const e = obj(raw);
      const id = typeof e.id === 'string' ? e.id : '';
      try {
        if (!id || id.length > 100) throw new ValidationError('invalid_id');
        if (seen.has(id)) throw new ValidationError('duplicate_employee_id');
        seen.add(id);
        const core = parseEmployeeCore(e, id);
        const extra = Object.fromEntries(Object.entries(e).filter(([key]) => !CORE_FIELDS.has(key)));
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
    db.exec('DELETE FROM holidays; DELETE FROM working_days;');
    for (const h of holidays) {
      const r = obj(h);
      db.prepare('INSERT OR REPLACE INTO holidays(id, start_date, end_date, name) VALUES (?,?,?,?)').run(String(r.id), String(r.startDate), String(r.endDate ?? r.startDate), String(r.name ?? ''));
    }
    for (const w of workingDays) {
      const r = obj(w);
      db.prepare('INSERT OR REPLACE INTO working_days(id, date, name) VALUES (?,?,?)').run(String(r.id), String(r.date), String(r.name ?? ''));
    }
    audit(db, SYSTEM_USER, {
      action: 'import.hr2',
      entity: 'import',
      summary: `Imported ${employees.length} employees, ${holidays.length} holidays and ${workingDays.length} working days from HR2`,
    });
    return { employees: employees.length, records, holidays: holidays.length, workingDays: workingDays.length };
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
