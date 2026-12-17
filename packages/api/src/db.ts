import { chmodSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fillEmployeeNumbers } from './employee-numbers';

export type Db = DatabaseSync;

const MIGRATIONS: Array<{ name: string; sql: string; backfill?: (db: Db) => void }> = [
  {
    name: '001_initial',
    sql: `
CREATE TABLE employees (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  photo_url TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  personal_email TEXT NOT NULL DEFAULT '',
  birthday TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  door_card_number TEXT NOT NULL DEFAULT '',
  id_number TEXT NOT NULL DEFAULT '',
  passport TEXT NOT NULL DEFAULT '',
  annual_leave_entitlement REAL NOT NULL DEFAULT 12,
  project_id TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL,
  position TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Active','Resigned')),
  joining_date TEXT NOT NULL DEFAULT '',
  resignation_date TEXT NOT NULL DEFAULT '',
  employment_breaks TEXT NOT NULL DEFAULT '[]',
  resume_url TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_employees_status ON employees(status);

-- Contracts, leave, overtime, project history, remarks: readable and editable by every signed-in user.
CREATE TABLE employee_records (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  date_from TEXT NOT NULL DEFAULT '',
  date_to TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  PRIMARY KEY (employee_id, kind, id)
);
CREATE INDEX idx_employee_records_range ON employee_records(kind, date_from, date_to);

-- Salary and evaluations: a separate table so that no member-level query can ever touch it.
CREATE TABLE employee_admin_records (
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  date_from TEXT NOT NULL DEFAULT '',
  date_to TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  PRIMARY KEY (employee_id, kind, id)
);

CREATE TABLE holidays (id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL, name TEXT NOT NULL);
CREATE TABLE working_days (id TEXT PRIMARY KEY, date TEXT NOT NULL, name TEXT NOT NULL);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  sort_order REAL NOT NULL,
  active INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE TABLE ships (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  hull_number TEXT NOT NULL,
  start_date TEXT NOT NULL,
  dock_in_date TEXT NOT NULL,
  dock_out_date TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  sort_order REAL NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_ships_project ON ships(project_id);
CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  person_id TEXT NOT NULL REFERENCES employees(id),
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  confirmed_window TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_assignments_person ON assignments(person_id);
CREATE INDEX idx_assignments_project ON assignments(project_id);
CREATE TABLE board_meta (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL);
INSERT INTO board_meta(id, revision) VALUES (1, 0);

-- Who changed what. Summaries never contain salary or evaluation values.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  admin_only INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL
);
CREATE INDEX idx_audit_at ON audit_log(id DESC);
`,
  },
  {
    name: '002_ship_particulars',
    // No foreign key to ships on purpose: deleting a ship on the board and undoing it brings back the same
    // ship id, and its particulars must come back with it.
    sql: `
CREATE TABLE ship_particulars (
  ship_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT ''
);
`,
  },
  {
    name: '003_hr_phase2',
    // Phase 2 (attendance, yearly records, payroll, contracts): leave, overtime and contracts already live in
    // employee_records. New here: a revision for the holiday calendar, and stored files (résumés, contract templates)
    // that HR2 kept in WebDAV.
    sql: `
CREATE TABLE calendar_meta (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL);
INSERT INTO calendar_meta(id, revision) VALUES (1, 0);
CREATE TABLE hr_files (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('resume','template')),
  employee_id TEXT REFERENCES employees(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_hr_files_employee ON hr_files(kind, employee_id);
`,
  },
  {
    name: '004_ship_trial_date',
    // Sea trial date. '' means "not planned yet", so ships that already exist stay valid.
    sql: `ALTER TABLE ships ADD COLUMN trial_date TEXT NOT NULL DEFAULT '';`,
  },
  {
    name: '005_audit_details',
    // What a change replaced, so a mistaken edit can be compared and put back: field values before and after
    // (ID and passport numbers masked to their last four characters), or a copy of a record list before it was
    // replaced. JSON; '' when there is nothing to keep.
    sql: `ALTER TABLE audit_log ADD COLUMN details TEXT NOT NULL DEFAULT '';`,
  },
  {
    name: '006_auth_accounts',
    // The employee's kjx-auth sign-in account (created from here, or '' when none is linked) and where the request to
    // disable it after a resignation stands: '' | 'requested' | 'already_disabled' | 'failed' | 'withdrawn'.
    // Written with their own UPDATE that leaves the employee version alone. Never holds a password.
    sql: `
ALTER TABLE employees ADD COLUMN auth_user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN auth_username TEXT NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN auth_disable_status TEXT NOT NULL DEFAULT '';
`,
  },
  {
    name: '007_auth_provision_claim',
    // When a request started creating the employee's sign-in account (ISO time), '' when none is running. Claimed
    // with a conditional UPDATE so two clicks cannot create two accounts; a claim older than a minute is stale.
    // Written with its own UPDATE that leaves the employee version alone.
    sql: `ALTER TABLE employees ADD COLUMN auth_provision_started_at TEXT NOT NULL DEFAULT '';`,
  },
  {
    name: '008_employee_numbers',
    // No foreign key: a former employee's issued display number is never reused.
    sql: `
CREATE TABLE employee_numbers (
  employee_id TEXT PRIMARY KEY,
  code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  sequence INTEGER NOT NULL CHECK (sequence >= 0)
);
CREATE INDEX idx_employee_numbers_sequence ON employee_numbers(sequence);
`,
    backfill: (db) => fillEmployeeNumbers(db, true),
  },
  {
    name: '009_ship_contract_delivery_date',
    sql: `ALTER TABLE ships ADD COLUMN contract_delivery_date TEXT NOT NULL DEFAULT '';`,
  },
];

export function openDb(directory: string, fileName = 'nbworkshop.sqlite'): Db {
  if (!isAbsolute(directory)) throw Error('Data directory must be absolute.');
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const stat = lstatSync(directory);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    realpathSync(directory) !== directory ||
    (process.platform !== 'win32' && stat.mode & 0o077)
  ) {
    throw Error('Data directory must be a private directory (0700), not a symlink.');
  }
  const file = join(directory, fileName);
  const existing = lstatSync(file, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw Error('Database must be a regular file.');
  const db = new DatabaseSync(file);
  if (process.platform !== 'win32') chmodSync(file, 0o600);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
  migrate(db);
  return db;
}

export function migrate(db: Db): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((db.prepare('SELECT name FROM schema_migrations').all() as Array<{ name: string }>).map((r) => r.name));
  const applied: string[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.name)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      m.backfill?.(db);
      db.prepare('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)').run(m.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    applied.push(m.name);
  }
  return applied;
}

/** Runs `fn` in an immediate transaction; rolls back if it throws. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
