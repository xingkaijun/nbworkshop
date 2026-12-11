// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { importBoard, importHr2 } from '../src/import';
import { sampleHr2, startHarness, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(() => h.close());

it('re-imports HR2 employees with --force while assignments point at them, keeping edits to fields HR2 does not have', async () => {
  importHr2(h.app.db, sampleHr2());
  const project = { id: 'p1', name: 'Series A', color: '#2A78D6', order: 0, active: true };
  const ship = { id: 's1', projectId: 'p1', hullNumber: 'H9101', startDate: '2027-01-01', dockInDate: '2027-02-01', dockOutDate: '2027-03-01', deliveryDate: '2027-04-01', order: 0 };
  importBoard(h.app.db, { version: 3, projects: [project], ships: [ship], assignments: [{ id: 'a1', personId: 'E1', projectId: 'p1', startDate: '2027-01-05', endDate: '2027-02-01', note: '' }] });

  const next = sampleHr2();
  next.employees[0].fullName = 'Zhang San (renamed in HR2)';
  (next.employees[0] as Record<string, unknown>).salaryHistory = [];
  expect(() => importHr2(h.app.db, next, { force: true })).not.toThrow();

  const row = h.app.db.prepare('SELECT full_name, version FROM employees WHERE id = ?').get('E1') as { full_name: string; version: number };
  expect(row.full_name).toBe('Zhang San (renamed in HR2)');
  expect(row.version).toBeGreaterThan(1); // open edit dialogs see a version conflict instead of overwriting
  expect((h.app.db.prepare('SELECT COUNT(*) AS n FROM assignments WHERE person_id = ?').get('E1') as { n: number }).n).toBe(1);
  expect((h.app.db.prepare("SELECT COUNT(*) AS n FROM employee_admin_records WHERE employee_id = 'E1' AND kind = 'salary'").get() as { n: number }).n).toBe(0);
  expect((h.app.db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length).toBe(0);
});
