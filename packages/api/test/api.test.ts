// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db';
import { importBoard, importHr2 } from '../src/import';
import { SALARY, sampleHr2, startHarness, type Harness } from './helpers';

let h: Harness;
let admin: string;
let member: string;
beforeAll(async () => {
  h = await startHarness();
  importHr2(h.app.db, sampleHr2());
  admin = h.token('admin', 'admin-1');
  member = h.token('member', 'member-1');
});
afterAll(() => h.close());

const project = { id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true };
const ship = { id: 's1', projectId: 'p1', hullNumber: 'H9101', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', deliveryDate: '2026-04-01', order: 0 };
const board = (extra: Record<string, unknown> = {}) => ({ version: 3, projects: [project], ships: [ship], assignments: [], ...extra });

describe('authentication', () => {
  it('rejects missing, wrong-audience and unknown-role tokens', async () => {
    expect((await h.call('', '/api/session')).status).toBe(401);
    expect((await h.call(h.token('viewer'), '/api/session')).status).toBe(403);
    const other = (await import('../src/vendor/kjx-auth-client')).createKjxTestSigner();
    expect((await h.call(other.signUser('nbworkshop', { role: 'admin' }, { issuer: 'https://identity.example.test' }), '/api/session')).status).toBe(401);
    expect((await fetch(h.base + '/api/session')).status).toBe(401);
  });
  it('answers /health without a token and nothing else', async () => {
    expect((await fetch(h.base + '/health')).status).toBe(200);
    expect((await fetch(h.base + '/api/employees')).status).toBe(401);
  });
  it('reports the role and whether salary is visible', async () => {
    expect((await h.call(admin, '/api/session')).body).toMatchObject({ user: { id: 'admin-1', role: 'admin' }, canSeeSalary: true });
    expect((await h.call(member, '/api/session')).body).toMatchObject({ user: { id: 'member-1', role: 'member' }, canSeeSalary: false });
  });
  it('refuses writes without the app Origin or from another account', async () => {
    expect((await h.call(member, '/api/board', { method: 'PUT', body: board(), origin: null, headers: { 'if-match': '"b0"' } })).status).toBe(403);
    expect((await h.call(member, '/api/board', { method: 'PUT', body: board(), origin: 'https://evil.test', headers: { 'if-match': '"b0"' } })).status).toBe(403);
    expect((await h.call(member, '/api/employees', { headers: { 'x-nbw-principal': 'someone-else' } })).body.code).toBe('principal_changed');
  });
});

describe('two permission levels', () => {
  it('never sends salary or evaluation data to a member, in any response', async () => {
    const responses = [
      await h.call(member, '/api/employees'),
      await h.call(member, '/api/employees/E1'),
      await h.call(member, '/api/board'),
      await h.call(member, '/api/audit'),
    ];
    for (const r of responses) {
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(String(SALARY));
      expect(r.text).not.toContain('secret review text');
      expect(r.text).not.toMatch(/salary|evaluation/i);
    }
    // The session only says whether salary is visible, never any value.
    expect((await h.call(member, '/api/session')).text).not.toContain(String(SALARY));
    const detail = (await h.call(member, '/api/employees/E1')).body;
    expect(Object.keys(detail.records).sort()).toEqual(['contract', 'leave', 'overtime', 'projectHistory', 'remark']);
  });
  it('lets an admin read salary and evaluations', async () => {
    const { body } = await h.call(admin, '/api/employees/E1');
    expect(body.records.salary[0].amount).toBe(SALARY);
    expect(body.records.evaluation[0].comments).toBe('secret review text');
  });
  it('blocks a member from writing salary or evaluations, before any validation', async () => {
    for (const kind of ['salary', 'evaluation']) {
      const r = await h.call(member, `/api/employees/E1/records/${kind}`, { method: 'PUT', body: { version: 1, records: [] } });
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('admin_required');
    }
    expect((await h.call(admin, '/api/employees/E1')).body.records.salary).toHaveLength(1);
  });
  it('lets a member edit everything else', async () => {
    const detail = (await h.call(member, '/api/employees/E2')).body;
    const e = { ...detail.employee, phone: '123' };
    const r = await h.call(member, '/api/employees/E2', { method: 'PUT', body: { version: detail.employee.version, employee: e } });
    expect(r.status).toBe(200);
    expect(r.body.employee).toMatchObject({ phone: '123', version: detail.employee.version + 1 });
    const remarks = await h.call(member, '/api/employees/E2/records/remark', { method: 'PUT', body: { version: r.body.employee.version, records: [{ id: 'n1', date: '2026-01-01', content: 'hello' }] } });
    expect(remarks.status).toBe(200);
    expect(remarks.body.records.remark).toHaveLength(1);
  });
  it('lets an admin change salary, and keeps the amount out of the audit log', async () => {
    const detail = (await h.call(admin, '/api/employees/E1')).body;
    const newRecords = [...detail.records.salary, { id: 's2', effectiveDate: '2026-01-01', amount: 111222, currency: 'USD', changeReason: 'raise' }];
    const r = await h.call(admin, '/api/employees/E1/records/salary', { method: 'PUT', body: { version: detail.employee.version, records: newRecords } });
    expect(r.status).toBe(200);
    const adminAudit = await h.call(admin, '/api/audit');
    const memberAudit = (await h.call(member, '/api/audit')).text;
    expect(adminAudit.text).toContain('salary records changed (1 → 2: 1 added, 0 removed, 0 edited)');
    expect(adminAudit.text).not.toContain('111222');
    expect(memberAudit).not.toContain('salary');
    const change = adminAudit.body.entries[0];
    expect(change.action).toBe('employee.salary');
    expect((await h.call(member, `/api/audit/${change.id}`)).status).toBe(404);
    expect((await h.call(admin, `/api/audit/${change.id}`)).body.entry.details).toBeNull();
  });
});

describe('employees', () => {
  it('rejects a stale version with 409 and invalid data with 422', async () => {
    const { employee } = (await h.call(member, '/api/employees/E3')).body;
    expect((await h.call(member, '/api/employees/E3', { method: 'PUT', body: { version: employee.version + 5, employee } })).body.code).toBe('version_conflict');
    expect((await h.call(member, '/api/employees/E3', { method: 'PUT', body: { version: employee.version, employee: { ...employee, joiningDate: 'nope' } } })).status).toBe(422);
    expect((await h.call(member, '/api/employees/E3', { method: 'PUT', body: { employee } })).status).toBe(428);
    expect((await h.call(member, '/api/employees/missing')).status).toBe(404);
  });
  it('creates employees with generated ids', async () => {
    const r = await h.call(member, '/api/employees', { method: 'POST', body: { employee: { fullName: 'New Person', department: 'Hull', position: 'Cadet', status: 'Active' } } });
    expect(r.status).toBe(201);
    expect(r.body.employee.id).toMatch(/^emp-/);
    expect((await h.call(member, '/api/employees', { method: 'POST', body: { employee: { fullName: '' } } })).status).toBe(422);
  });
  it('lets members edit leave, overtime and contracts under the attendance rules', async () => {
    const { employee, records } = (await h.call(member, '/api/employees/E1')).body;
    const overlap = [...records.leave, { id: 'l2', type: 'Sick', startDate: '2025-02-03', endDate: '2025-02-03', days: 1, status: 'Approved' }];
    expect((await h.call(member, '/api/employees/E1/records/leave', { method: 'PUT', body: { version: employee.version, records: overlap } })).body.code).toBe('approved_leave_overlap');
    const early = [{ id: 'l3', type: 'Annual', startDate: '2023-06-01', endDate: '2023-06-01', days: 1, status: 'Approved' }];
    expect((await h.call(member, '/api/employees/E1/records/leave', { method: 'PUT', body: { version: employee.version, records: early } })).body.code).toBe('attendance_outside_employment');
    const ok = await h.call(member, '/api/employees/E1/records/overtime', { method: 'PUT', body: { version: employee.version, records: [{ id: 'o1', date: '2025-03-01', days: 0.5, reason: 'Sea trial', status: 'Approved' }] } });
    expect(ok.status).toBe(200);
    expect(ok.body.records.overtime).toHaveLength(1);
    expect(ok.body.records).not.toHaveProperty('salary');
    const after = (await h.call(member, '/api/employees/E1')).body;
    const contract = await h.call(member, '/api/employees/E1/records/contract', { method: 'PUT', body: { version: after.employee.version, records: [...after.records.contract, { id: 'c2', startDate: '2027-01-01', endDate: '2027-12-31', type: 'Local', documentUrl: '' }] } });
    expect(contract.status).toBe(200);
    expect((await h.call(admin, '/api/employees/E1/records/nonsense', { method: 'PUT', body: { version: 1, records: [] } })).status).toBe(404);
  });
  it('refuses moving the joining date past leave on file', async () => {
    const { employee } = (await h.call(member, '/api/employees/E1')).body;
    const r = await h.call(member, '/api/employees/E1', { method: 'PUT', body: { version: employee.version, employee: { ...employee, joiningDate: '2025-02-02' } } });
    expect(r.body.code).toBe('attendance_outside_employment');
  });
});

describe('board', () => {
  it('starts empty, saves with If-Match, and reports every change in the audit log', async () => {
    const first = await h.call(member, '/api/board');
    expect(first.body).toEqual({ version: 3, projects: [], ships: [], assignments: [] });
    const tag0 = first.headers.get('etag')!;
    expect((await h.call(member, '/api/board', { method: 'PUT', body: board() })).status).toBe(428);
    const assignment = { id: 'a1', personId: 'E1', projectId: 'p1', startDate: '2026-01-10', endDate: '2026-03-10', note: '', ignored: 1 };
    const saved = await h.call(member, '/api/board', { method: 'PUT', body: board({ assignments: [assignment] }), headers: { 'if-match': tag0 } });
    expect(saved.status).toBe(200);
    expect(saved.body.assignments[0]).not.toHaveProperty('ignored');
    const tag1 = saved.headers.get('etag')!;
    expect(tag1).not.toBe(tag0);
    const text = (await h.call(admin, '/api/audit')).text;
    expect(text).toContain('Added project VLEC');
    expect(text).toContain('Added ship H9101 to VLEC');
    expect(text).toContain('Assigned Zhang San to VLEC (2026-01-10 to 2026-03-10)');
    // Same content again: no new revision.
    const again = await h.call(member, '/api/board', { method: 'PUT', body: board({ assignments: [assignment] }), headers: { 'if-match': tag1 } });
    expect(again.headers.get('etag')).toBe(tag1);
    // Stale tag.
    const stale = await h.call(member, '/api/board', { method: 'PUT', body: board(), headers: { 'if-match': tag0 } });
    expect(stale.status).toBe(412);
  });
  it('records milestone changes and removals, and tracks who made them', async () => {
    const current = await h.call(member, '/api/board');
    const tag = current.headers.get('etag')!;
    const moved = { ...ship, deliveryDate: '2026-06-30' };
    const r = await h.call(admin, '/api/board', { method: 'PUT', body: board({ ships: [moved], assignments: [] }), headers: { 'if-match': tag } });
    expect(r.status).toBe(200);
    const text = (await h.call(member, '/api/audit')).text;
    expect(text).toContain('Ship H9101: delivery 2026-04-01 → 2026-06-30');
    expect(text).toContain('Removed Zhang San from VLEC');
    const row = h.app.db.prepare('SELECT updated_by FROM ships WHERE id = ?').get('s1') as { updated_by: string };
    expect(row.updated_by).toBe('admin-1');
  });
  it('stores an optional trial date between dock out and delivery', async () => {
    const tag = (await h.call(member, '/api/board')).headers.get('etag')!;
    const withTrial = { ...ship, deliveryDate: '2026-06-30', trialDate: '2026-06-10' };
    const ok = await h.call(member, '/api/board', { method: 'PUT', body: board({ ships: [withTrial], assignments: [] }), headers: { 'if-match': tag } });
    expect(ok.status).toBe(200);
    expect(ok.body.ships[0].trialDate).toBe('2026-06-10');
    expect((await h.call(member, '/api/audit')).text).toContain('Ship H9101: trial none');
    const early = await h.call(member, '/api/board', { method: 'PUT', body: board({ ships: [{ ...withTrial, trialDate: '2026-02-01' }], assignments: [] }), headers: { 'if-match': ok.headers.get('etag')! } });
    expect(early.status).toBe(422);
    const cleared = await h.call(member, '/api/board', { method: 'PUT', body: board({ ships: [{ ...withTrial, trialDate: '' }], assignments: [] }), headers: { 'if-match': ok.headers.get('etag')! } });
    expect(cleared.body.ships[0].trialDate).toBe('');
  });
  it('stores, preserves and clears an independent contract delivery date', async () => {
    const testHarness = await startHarness();
    const db = testHarness.app.db;
    const user = testHarness.token('member', 'contract-date-member');
    try {
      importBoard(db, board());
      // Simulate an existing database at migration 008 while retaining its original ship rows.
      db.exec("ALTER TABLE ships DROP COLUMN contract_delivery_date; DELETE FROM schema_migrations WHERE name='009_ship_contract_delivery_date';");
      expect(migrate(db)).toEqual(['009_ship_contract_delivery_date']);
      expect(migrate(db)).toEqual([]);
      const old = await testHarness.call(user, '/api/board');
      expect(old.body.ships[0]).toMatchObject({ deliveryDate: ship.deliveryDate, contractDeliveryDate: '' });
      const withContractDate = { ...ship, contractDeliveryDate: '2026-03-25' };
      const put = (record: typeof withContractDate | typeof ship, tag: string) =>
        testHarness.call(user, '/api/board', { method: 'PUT', body: board({ ships: [record], assignments: [] }), headers: { 'if-match': tag } });
      const saved = await put(withContractDate, old.headers.get('etag')!);
      expect(saved.status).toBe(200);
      expect(saved.body.ships[0]).toMatchObject({ deliveryDate: ship.deliveryDate, contractDeliveryDate: '2026-03-25' });
      expect((await testHarness.call(user, '/api/board')).body.ships[0].contractDeliveryDate).toBe('2026-03-25');
      expect((await testHarness.call(user, '/api/audit')).text).toContain('contract delivery none → 2026-03-25');
      const invalid = await put({ ...withContractDate, contractDeliveryDate: '2026-02-30' }, saved.headers.get('etag')!);
      expect(invalid.status).toBe(422);
      const oldClient = await put(ship, saved.headers.get('etag')!);
      expect(oldClient.body.ships[0].contractDeliveryDate).toBe('2026-03-25');
      const cleared = await put({ ...withContractDate, contractDeliveryDate: '' }, oldClient.headers.get('etag')!);
      expect(cleared.body.ships[0]).toMatchObject({ deliveryDate: ship.deliveryDate, contractDeliveryDate: '' });
    } finally {
      await testHarness.close();
    }
  });
  it('rejects invalid boards and unknown people', async () => {
    const tag = (await h.call(member, '/api/board')).headers.get('etag')!;
    const bad = await h.call(member, '/api/board', { method: 'PUT', body: board({ ships: [{ ...ship, deliveryDate: '2020-01-01' }] }), headers: { 'if-match': tag } });
    expect(bad.status).toBe(422);
    const ghost = { id: 'a9', personId: 'nobody', projectId: 'p1', startDate: '2026-01-10', endDate: '2026-03-10', note: '' };
    const r = await h.call(member, '/api/board', { method: 'PUT', body: board({ assignments: [ghost] }), headers: { 'if-match': tag } });
    expect(r.body.code).toBe('unknown_person');
  });
});

describe('web app', () => {
  it('serves index.html for the root and client-side routes, but not arbitrary files', async () => {
    const root = await fetch(h.base + '/', { headers: { 'x-auth-token': member } });
    expect(root.status).toBe(200);
    expect(root.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await root.text()).toContain('<title>nbw</title>');
    const route = await fetch(h.base + '/directory/E1', { headers: { 'x-auth-token': member } });
    expect(await route.text()).toContain('<title>nbw</title>');
    expect((await fetch(h.base + '/assets/app.js', { headers: { 'x-auth-token': member } })).status).toBe(200);
    expect((await fetch(h.base + '/package.json', { headers: { 'x-auth-token': member } })).status).toBe(404);
    expect((await fetch(h.base + '/assets/..%2f..%2fsecret.js', { headers: { 'x-auth-token': member } })).status).toBe(404);
    expect((await fetch(h.base + '/', { headers: { 'x-auth-token': member } })).headers.get('x-frame-options')).toBe('DENY');
  });
});

describe('import', () => {
  it('keeps unknown fields, loads holidays, and refuses to overwrite without --force', () => {
    const extra = h.app.db.prepare('SELECT extra FROM employees WHERE id = ?').get('E1') as { extra: string };
    expect(JSON.parse(extra.extra)).toEqual({ futureField: 'kept' });
    expect((h.app.db.prepare('SELECT COUNT(*) AS n FROM holidays').get() as { n: number }).n).toBe(1);
    expect(() => importHr2(h.app.db, sampleHr2())).toThrow(/already has/);
  });
  it('aborts the whole import when one record is invalid', () => {
    const data = sampleHr2();
    (data.employees[1] as Record<string, unknown>).joiningDate = '2024-99-99';
    expect(() => importHr2(h.app.db, data, { force: true })).toThrow(/nothing was imported/);
    expect((h.app.db.prepare('SELECT COUNT(*) AS n FROM employees WHERE id = ?').get('E2') as { n: number }).n).toBe(1);
    expect((h.app.db.prepare('SELECT phone FROM employees WHERE id = ?').get('E2') as { phone: string }).phone).toBe('123'); // untouched by the failed run
  });
  it('maps an old standalone board export to employees', () => {
    const file = {
      version: 2,
      projects: [project],
      ships: [ship],
      people: [{ id: 'old1', name: 'x', hrEmployeeId: 'E2' }, { id: 'old2', name: 'Unknown Guy' }],
      assignments: [
        { id: 'o1', personId: 'old1', projectId: 'p1', startDate: '2026-01-05', endDate: '2026-02-01', note: '' },
        { id: 'o2', personId: 'old2', projectId: 'p1', startDate: '2026-01-05', endDate: '2026-02-01', note: '' },
      ],
    };
    const report = importBoard(h.app.db, file);
    expect(report).toMatchObject({ assignments: 1, droppedAssignments: 1, unmatchedPeople: ['Unknown Guy'] });
    expect((h.app.db.prepare('SELECT person_id FROM assignments').get() as { person_id: string }).person_id).toBe('E2');
  });
});
