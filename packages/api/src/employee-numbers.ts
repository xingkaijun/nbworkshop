import type { Db } from './db';

const LEGACY_CODE = /^EMP-([0-9]+)$/i;
const legacyNumber = (id: string): { code: string; sequence: number } | undefined => {
  const match = LEGACY_CODE.exec(id);
  const sequence = Number(match?.[1]);
  if (!match || !Number.isSafeInteger(sequence) || sequence >= Number.MAX_SAFE_INTEGER) return undefined;
  return { code: 'EMP-' + match[1], sequence };
};

/** Keep ID and display number separate. This table deliberately keeps numbers after employee deletion. */
function numberStore(db: Db) {
  const put = db.prepare('INSERT OR IGNORE INTO employee_numbers (employee_id, code, sequence) VALUES (?, ?, ?)');
  const highest = db.prepare('SELECT COALESCE(MAX(sequence), 0) AS n FROM employee_numbers');
  return {
    reserve(id: string) {
      const legacy = legacyNumber(id);
      if (legacy) put.run(id, legacy.code, legacy.sequence);
    },
    allocate(id: string) {
      const n = (highest.get() as { n: number }).n + 1;
      if (!Number.isSafeInteger(n)) throw Error('Employee number sequence exhausted.');
      const code = 'EMP-' + String(n).padStart(3, '0');
      if (put.run(id, code, n).changes !== 1) throw Error('Could not allocate the next employee number.');
    },
  };
}

/** Caller holds the same write transaction that inserts the employee. */
export function assignNewEmployeeNumber(db: Db, id: string): void {
  numberStore(db).allocate(id);
}

/** Run inside the migration/import transaction. First reserve every historical EMP number, then fill unnumbered rows. */
export function fillEmployeeNumbers(db: Db, includeDeleted = false): void {
  const store = numberStore(db);
  const missing = () => db.prepare(
    'SELECT e.id FROM employees e LEFT JOIN employee_numbers n ON n.employee_id=e.id WHERE n.employee_id IS NULL ORDER BY e.created_at, e.id',
  ).all() as Array<{ id: string }>;
  for (const { id } of missing()) store.reserve(id);
  if (includeDeleted) {
    const deleted = db.prepare(
      "SELECT DISTINCT entity_id AS id FROM audit_log WHERE entity='employee' AND action='employee.delete' ORDER BY id",
    ).all() as Array<{ id: string }>;
    for (const { id } of deleted) store.reserve(id);
  }
  for (const { id } of missing()) store.allocate(id);
}
