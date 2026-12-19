// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importHr2 } from '../src/import';
import { ORIGIN, SALARY, sampleHr2, startHarness, type Harness } from './helpers';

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

const upload = (tok: string, path: string, bytes: Uint8Array | string, type = 'application/octet-stream') =>
  fetch(h.base + path, { method: 'POST', headers: { 'x-auth-token': tok, origin: ORIGIN, 'content-type': type }, body: bytes });

describe('salary stays admin-only in phase 2', () => {
  it('refuses payroll and bulk admin records to a member, before touching data', async () => {
    for (const path of ['/api/payroll?month=2026-06', '/api/payroll?month=bad', '/api/hr/admin-records']) {
      const r = await h.call(member, path);
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('admin_required');
      expect(r.text).not.toContain(String(SALARY));
    }
  });
  it('never sends salary or evaluation data in the member HR endpoints', async () => {
    for (const path of ['/api/hr/records', '/api/hr/calendar', '/api/employees/E1/files']) {
      const r = await h.call(member, path);
      expect(r.status).toBe(200);
      expect(r.text).not.toContain(String(SALARY));
      expect(r.text).not.toContain('secret review text');
      expect(r.text).not.toMatch(/salary|evaluation/i);
    }
    const { records } = (await h.call(member, '/api/hr/records')).body;
    expect(Object.keys(records.E1).sort()).toEqual(['contract', 'leave', 'overtime', 'projectHistory', 'remark']);
    expect(records.E1.leave[0].id).toBe('l1');
  });
  it('gives an admin the payroll, computed on the server', async () => {
    const r = await h.call(admin, '/api/payroll?month=2026-06');
    expect(r.status).toBe(200);
    const row = r.body.rows.find((x: { employeeId: string }) => x.employeeId === 'E1');
    expect(row.payroll).toMatchObject({ monthlySalary: SALARY, currency: 'USD', review: '' });
    expect(r.body.rows.some((x: { employeeId: string }) => x.employeeId === 'E3')).toBe(false); // resigned before June 2026
    expect((await h.call(admin, '/api/payroll?month=2026-13')).status).toBe(400);
    const bulk = (await h.call(admin, '/api/hr/admin-records')).body.records;
    expect(bulk.E1.salary[0].amount).toBe(SALARY);
    expect(bulk.E1.evaluation[0].score).toBe(91);
  });
  it('lets only an admin delete an employee', async () => {
    const created = (await h.call(member, '/api/employees', { method: 'POST', body: { employee: { fullName: 'Temp', department: 'Hull', position: 'Cadet' } } })).body.employee;
    expect((await h.call(member, `/api/employees/${created.id}?version=1`, { method: 'DELETE' })).status).toBe(403);
    expect((await h.call(admin, `/api/employees/${created.id}?version=9`, { method: 'DELETE' })).body.code).toBe('version_conflict');
    expect((await h.call(admin, `/api/employees/${created.id}?version=1`, { method: 'DELETE' })).status).toBe(200);
    expect((await h.call(admin, `/api/employees/${created.id}`)).status).toBe(404);
    expect((await h.call(admin, '/api/audit')).text).toContain('Deleted employee Temp');
  });
});

describe('holiday calendar', () => {
  it('saves with a revision and refuses a stale one', async () => {
    const cal = (await h.call(member, '/api/hr/calendar')).body;
    expect(cal.holidays).toHaveLength(1);
    const next = { revision: cal.revision, holidays: [...cal.holidays, { id: 'cn-2026-sf', startDate: '2026-02-15', endDate: '2026-02-23', name: 'Spring Festival' }], workingDays: cal.workingDays };
    const saved = await h.call(member, '/api/hr/calendar', { method: 'PUT', body: next });
    expect(saved.status).toBe(200);
    expect(saved.body.revision).toBe(cal.revision + 1);
    expect((await h.call(member, '/api/hr/calendar', { method: 'PUT', body: next })).body.code).toBe('calendar_changed');
    expect((await h.call(member, '/api/hr/calendar', { method: 'PUT', body: { ...next, revision: saved.body.revision, holidays: [{ id: 'x', startDate: 'bad', name: 'x' }] } })).status).toBe(422);
    expect((await h.call(member, '/api/audit')).text).toContain('Holiday calendar changed: 1 added');
  });
});

describe('employee files and contract templates', () => {
  it('stores, lists and downloads a résumé', async () => {
    const r = await upload(member, '/api/employees/E2/files?name=' + encodeURIComponent('Li Si CV.pdf'), new TextEncoder().encode('%PDF-1.4 test'));
    expect(r.status).toBe(201);
    const { file } = (await r.json()) as { file: { id: string; url: string } };
    expect(file.url).toBe(`/api/employees/E2/files/${file.id}`);
    const list = (await h.call(member, '/api/employees/E2/files')).body.files;
    expect(list.map((f: { name: string }) => f.name)).toEqual(['Li Si CV.pdf']);
    const got = await fetch(h.base + file.url, { headers: { 'x-auth-token': member } });
    expect(got.headers.get('content-type')).toBe('application/pdf');
    expect(got.headers.get('content-disposition')).toContain("filename*=UTF-8''Li%20Si%20CV.pdf");
    expect(await got.text()).toBe('%PDF-1.4 test');
    // Another employee's file id does not resolve.
    expect((await h.call(member, `/api/employees/E1/files/${file.id}`)).status).toBe(404);
  });
  it('accepts other document and photo types, and deletes a file of the right employee only', async () => {
    const png = await upload(member, '/api/employees/E2/files?name=' + encodeURIComponent('Welding cert.PNG'), 'png');
    expect(png.status).toBe(201);
    const { file } = (await png.json()) as { file: { id: string; url: string } };
    expect((await fetch(h.base + file.url, { headers: { 'x-auth-token': member } })).headers.get('content-type')).toBe('image/png');
    expect((await upload(member, '/api/employees/E2/files?name=sheet.xlsx', 'x')).status).toBe(201);
    expect((await upload(member, '/api/employees/E2/files?name=x.constructor', 'x')).status).toBe(422);
    expect((await h.call(member, `/api/employees/E1/files/${file.id}`, { method: 'DELETE' })).status).toBe(404);
    expect((await h.call(member, `/api/employees/E2/files/${file.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await h.call(member, '/api/employees/E2/files')).body.files.map((f: { name: string }) => f.name)).not.toContain('Welding cert.PNG');
    const audit = JSON.stringify((await h.call(admin, '/api/audit')).body);
    expect(audit).toContain('Deleted file for Li Si: Welding cert.PNG');
  });
  it('refuses bad names, empty bodies, JSON bodies and foreign origins', async () => {
    expect((await upload(member, '/api/employees/E2/files?name=run.exe', 'x')).status).toBe(422);
    expect((await upload(member, '/api/employees/E2/files?name=..%2Fcv.pdf', 'x')).status).toBe(422);
    expect((await upload(member, '/api/employees/E2/files?name=cv.pdf', '')).status).toBe(400);
    expect((await upload(member, '/api/employees/E2/files?name=cv.pdf', '{}', 'application/json')).status).toBe(415);
    const foreign = await fetch(h.base + '/api/employees/E2/files?name=cv.pdf', { method: 'POST', headers: { 'x-auth-token': member, origin: 'https://evil.test', 'content-type': 'application/octet-stream' }, body: 'x' });
    expect(foreign.status).toBe(403);
  });
  it('stores and deletes contract templates (admin only)', async () => {
    expect((await upload(admin, '/api/contract-templates?name=contract.pdf', 'x')).status).toBe(422);
    const refused = await upload(member, '/api/contract-templates?name=contract-local.docx', 'PK fake');
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe('admin_required');
    const r = await upload(admin, '/api/contract-templates?name=contract-local.docx', 'PK fake');
    expect(r.status).toBe(201);
    const { template } = (await r.json()) as { template: { id: string } };
    for (const path of ['/api/contract-templates', `/api/contract-templates/${template.id}`, '/api/contract-templates/missing']) {
      const response = await h.call(member, path);
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('admin_required');
    }
    expect((await (await fetch(h.base + `/api/contract-templates/${template.id}`, { headers: { 'x-auth-token': admin } })).text())).toBe('PK fake');
    const entry = (await h.call(admin, '/api/audit?entity=template')).body.entries[0];
    expect(entry.summary).toContain('contract-local.docx');
    expect((await h.call(member, '/api/audit?entity=template')).body.entries).toEqual([]);
    expect((await h.call(member, `/api/audit/${entry.id}`)).status).toBe(404);
    expect((await h.call(member, `/api/contract-templates/${template.id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await h.call(admin, '/api/contract-templates')).body.templates).toHaveLength(1);
    expect((await h.call(admin, `/api/contract-templates/${template.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await h.call(admin, '/api/contract-templates')).body.templates).toHaveLength(0);
  });
});

describe('import-hr2 phase 2', () => {
  it('brings over résumés and cont*.docx templates from a copy of the WebDAV folder, all or nothing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'hr2-files-'));
    try {
      const davName = 'cv2-2-E2-0f8fad5b-d9cb-469f-a165-70867728950e-Li Si.pdf';
      writeFileSync(join(folder, davName), '%PDF li si');
      writeFileSync(join(folder, 'contract-expat.docx'), 'PK template');
      writeFileSync(join(folder, 'employees.json'), '{}');
      const data = sampleHr2();
      (data.employees[1] as Record<string, unknown>).resumeUrl = 'https://dav.example.test/hr/' + encodeURIComponent(davName);
      (data.employees[2] as Record<string, unknown>).resumeUrl = 'https://dav.example.test/hr/missing.pdf';
      (data.employees[0] as Record<string, unknown>).overtime = [{ id: 'ot9', date: '2025-05-01', days: 1, reason: 'Trial', status: 'Approved' }];

      // A bad holiday aborts everything, files included.
      const broken = { ...data, holidays: [{ id: 'h', startDate: 'nope', name: 'x' }] };
      expect(() => importHr2(h.app.db, broken, { force: true, filesDir: folder })).toThrow(/nothing was imported/);
      expect((h.app.db.prepare("SELECT COUNT(*) AS n FROM hr_files WHERE kind = 'template'").get() as { n: number }).n).toBe(0);

      const report = importHr2(h.app.db, data, { force: true, filesDir: folder });
      expect(report).toMatchObject({ resumes: 1, templates: 1, missingResumes: ['E3: missing.pdf'] });
      expect(report.byKind).toMatchObject({ leave: 1, overtime: 1, contract: 1, remark: 1, salary: 1, evaluation: 1 });
      const e2 = (await h.call(member, '/api/employees/E2')).body.employee;
      expect(e2.resumeUrl).toMatch(/^\/api\/employees\/E2\/files\/cv-/);
      expect(await (await fetch(h.base + e2.resumeUrl, { headers: { 'x-auth-token': member } })).text()).toBe('%PDF li si');
      expect((await h.call(member, '/api/employees/E2/files')).body.files.map((f: { name: string }) => f.name)).toContain('Li Si.pdf');
      const audit = (await h.call(admin, '/api/audit')).text;
      expect(audit).toContain('1 résumés and 1 contract templates from HR2');
      expect(audit).not.toContain(String(SALARY));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
