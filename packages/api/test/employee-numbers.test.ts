// @vitest-environment node
import { expect, it } from 'vitest';
import { migrate } from '../src/db';
import { importBoard, importHr2, SYSTEM_USER } from '../src/import';
import { deleteEmployee, getEmployee } from '../src/employees';
import { sampleHr2, startHarness } from './helpers';

const existingId = 'emp-cb9d7705-2d9e-4a70-9cd9-06ec5494df55';
const otherId = 'emp-0ab56332-17ac-4871-9519-aee7a518d23c';
const draft = (name: string) => ({ fullName: name, department: 'Hull', position: 'Supervisor', status: 'Active' });

it('restores the EMP sequence from legacy records and deleted codes without changing linked data', async () => {
  const h = await startHarness();
  try {
    const db = h.app.db;
    const seed = sampleHr2();
    const people = seed.employees.map((e, i) => ({ ...e, id: [existingId, 'EMP-055', otherId][i] }));
    importHr2(db, { ...seed, employees: people });
    importBoard(db, {
      version: 3,
      projects: [{ id: 'p1', name: 'Test', color: '#2A78D6', order: 0, active: true }],
      ships: [],
      assignments: [{ id: 'a1', projectId: 'p1', personId: existingId, startDate: '2026-01-05', endDate: '2026-02-01', note: '' }],
    });
    db.prepare("UPDATE employees SET created_at='2025-12-01', auth_user_id='synthetic-auth-link', auth_username='sample-user' WHERE id=?").run(existingId);
    db.prepare("UPDATE employees SET created_at='2026-01-01' WHERE id=?").run(otherId);
    db.exec("INSERT INTO audit_log(at,user_id,user_name,role,action,entity,entity_id,summary) VALUES ('2026-01-01','a','Admin','admin','employee.delete','employee','EMP-056','old deletion');");
    const linkedBefore = db.prepare('SELECT * FROM assignments WHERE person_id=?').all(existingId);
    const recordsBefore = db.prepare('SELECT * FROM employee_records WHERE employee_id=? ORDER BY kind').all(existingId);
    expect(recordsBefore.map(r => r.kind)).toEqual(expect.arrayContaining(['contract', 'leave']));
    const before = db.prepare('SELECT * FROM employees WHERE id=?').get(existingId);
    // Model the schema and data just before migration 008.
    db.exec("DROP TABLE employee_numbers; DELETE FROM schema_migrations WHERE name='008_employee_numbers';");
    expect(migrate(db)).toEqual(['008_employee_numbers']);
    expect(migrate(db)).toEqual([]);
    expect(getEmployee(db, 'EMP-055').employeeNumber).toBe('EMP-055');
    expect(getEmployee(db, existingId).employeeNumber).toBe('EMP-057');
    expect(getEmployee(db, otherId).employeeNumber).toBe('EMP-058');
    expect(db.prepare('SELECT * FROM employees WHERE id=?').get(existingId)).toEqual(before);
    expect(db.prepare('SELECT * FROM assignments WHERE person_id=?').all(existingId)).toEqual(linkedBefore);
    expect(db.prepare('SELECT * FROM employee_records WHERE employee_id=? ORDER BY kind').all(existingId)).toEqual(recordsBefore);

    const admin = h.token('admin');
    const create = (name: string) => h.call(admin, '/api/employees', { method: 'POST', body: { employee: { ...draft(name), employeeNumber: 'EMP-001' } } });
    const results = await Promise.all([create('Test A'), create('Test B')]);
    expect(results.map(r => r.status)).toEqual([201, 201]);
    expect(results.map(r => r.body.employee.employeeNumber).sort()).toEqual(['EMP-059', 'EMP-060']);
    const last = results.find(r => r.body.employee.employeeNumber === 'EMP-060')!.body.employee;
    expect(last.id).toMatch(/^emp-[0-9a-f-]{36}$/);
    deleteEmployee(db, SYSTEM_USER, last.id, last.version);
    expect((await create('Next test')).body.employee.employeeNumber).toBe('EMP-061');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { await h.close(); }
});

it('allocates after all imported legacy numbers and keeps codes fixed on forced re-import', async () => {
  const h = await startHarness();
  try {
    const db = h.app.db;
    const people = [{ ...draft('Prior UUID'), id: existingId }, { ...draft('Prior short ID'), id: 'EMP-099' }];
    importHr2(db, { employees: people });
    expect(getEmployee(db, 'EMP-099').employeeNumber).toBe('EMP-099');
    expect(getEmployee(db, existingId).employeeNumber).toBe('EMP-100');
    importHr2(db, { employees: [{ ...people[0], fullName: 'Renamed' }, { ...draft('Imported'), id: 'EMP-150' }, { ...draft('Another'), id: otherId }] }, { force: true });
    expect(getEmployee(db, existingId)).toMatchObject({ fullName: 'Renamed', employeeNumber: 'EMP-100' });
    expect(getEmployee(db, otherId).employeeNumber).toBe('EMP-151');
  } finally { await h.close(); }
});
