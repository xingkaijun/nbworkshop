// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { importHr2, importParticulars } from '../src/import';
import { sampleHr2, startHarness, type Harness } from './helpers';

let h: Harness;
let admin: string;
let member: string;
const ship = { id: 's1', projectId: 'p1', hullNumber: 'H9101', startDate: '2027-01-01', dockInDate: '2027-02-01', dockOutDate: '2027-03-01', deliveryDate: '2027-04-01', order: 0 };
const board = { version: 3, projects: [{ id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true }], ships: [ship], assignments: [] };

beforeAll(async () => {
  h = await startHarness();
  importHr2(h.app.db, sampleHr2());
  admin = h.token('admin', 'admin-1');
  member = h.token('member', 'member-1');
  const tag = (await h.call(admin, '/api/board')).headers.get('etag')!;
  expect((await h.call(admin, '/api/board', { method: 'PUT', body: board, headers: { 'if-match': tag } })).status).toBe(200);
});
afterAll(() => h.close());

const put = (tok: string, version: unknown, particulars: unknown, origin?: string | null) =>
  h.call(tok, '/api/ships/s1/particulars', { method: 'PUT', body: { version, particulars }, origin });

describe('ship particulars', () => {
  it('starts empty at version 0 and 404s for an unknown ship', async () => {
    expect((await h.call(member, '/api/ships/s1/particulars')).body.particulars).toEqual({ shipId: 's1', version: 0, fields: {}, custom: [] });
    expect((await h.call(member, '/api/ships/nope/particulars')).status).toBe(404);
    expect((await put(member, 0, { values: {} })).status).toBe(200);
    expect((await h.call(member, '/api/ships/nope/particulars', { method: 'PUT', body: { version: 0, particulars: { values: {} } } })).status).toBe(404);
  });

  it('lets a member edit, stamps each changed item with time and editor, and trims values', async () => {
    const r = await put(member, 0, { values: { shipName: ' Ocean Star ', imoNumber: '9876543' }, custom: [{ id: 'c1', label: 'Yard no.', value: 'S-101' }] });
    expect(r.status).toBe(200);
    const p = r.body.particulars;
    expect(p.version).toBe(1);
    expect(p.fields.shipName).toMatchObject({ value: 'Ocean Star', updatedBy: 'member-1', updatedByName: 'User member-1' });
    expect(Date.parse(p.fields.shipName.updatedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect(p.custom[0]).toMatchObject({ id: 'c1', label: 'Yard no.', value: 'S-101', updatedBy: 'member-1' });
  });

  it('only re-stamps items that changed', async () => {
    const before = (await h.call(admin, '/api/ships/s1/particulars')).body.particulars;
    await new Promise((r) => setTimeout(r, 5));
    const r = await put(admin, before.version, { values: { shipName: 'Ocean Star', imoNumber: '9876544' }, custom: [{ id: 'c1', label: 'Yard no.', value: 'S-101' }] });
    const p = r.body.particulars;
    expect(p.version).toBe(2);
    expect(p.fields.shipName).toEqual(before.fields.shipName);
    expect(p.custom[0]).toEqual(before.custom[0]);
    expect(p.fields.imoNumber).toMatchObject({ value: '9876544', updatedBy: 'admin-1' });
    expect(p.fields.imoNumber.updatedAt > before.fields.imoNumber.updatedAt).toBe(true);
  });

  it('keeps items that were not sent, does not bump the version when nothing changed', async () => {
    const before = (await h.call(admin, '/api/ships/s1/particulars')).body.particulars;
    const r = await put(admin, before.version, { values: { classSociety: 'ABS' }, custom: before.custom.map(({ id, label, value }: any) => ({ id, label, value })) });
    expect(r.body.particulars.fields.shipName.value).toBe('Ocean Star');
    const same = await put(admin, r.body.particulars.version, { values: { classSociety: 'ABS' }, custom: before.custom.map(({ id, label, value }: any) => ({ id, label, value })) });
    expect(same.body.particulars.version).toBe(r.body.particulars.version);
  });

  it('rejects a stale version, unknown keys, oversized values and missing version', async () => {
    expect((await put(member, 0, { values: { shipName: 'x' } })).body.code).toBe('version_conflict');
    const v = (await h.call(member, '/api/ships/s1/particulars')).body.particulars.version;
    expect((await put(member, v, { values: { salary: '1' } })).body.code).toBe('unknown_particular');
    expect((await put(member, v, { values: { shipName: 'x'.repeat(2001) } })).status).toBe(422);
    expect((await put(member, v, { values: {}, custom: [{ id: 'a', label: '', value: '' }] })).status).toBe(422);
    expect((await put(member, v, { values: {}, custom: [{ id: 'a', label: 'A', value: '' }, { id: 'a', label: 'B', value: '' }] })).status).toBe(422);
    expect((await put(member, undefined, { values: {} })).status).toBe(428);
    expect((await put(member, v, { values: {} }, 'https://evil.test')).status).toBe(403);
  });

  it('writes one audit entry per save, naming the items but readable by members', async () => {
    const text = (await h.call(member, '/api/audit?entity=ship')).text;
    expect(text).toContain('Ship H9101 particulars: Ship Name, IMO No., Yard no.');
    expect(text).toContain('Ship H9101 particulars: IMO No.');
    expect(text).toContain('Ship H9101 particulars: Classification Society (IACS only)');
  });

  it('keeps particulars when a ship is deleted and restored with the same id', async () => {
    let tag = (await h.call(admin, '/api/board')).headers.get('etag')!;
    tag = (await h.call(admin, '/api/board', { method: 'PUT', body: { ...board, ships: [] }, headers: { 'if-match': tag } })).headers.get('etag')!;
    expect((await h.call(admin, '/api/ships/s1/particulars')).status).toBe(404);
    await h.call(admin, '/api/board', { method: 'PUT', body: board, headers: { 'if-match': tag } });
    expect((await h.call(admin, '/api/ships/s1/particulars')).body.particulars.fields.shipName.value).toBe('Ocean Star');
  });

  it('imports ship values by hull number, keeping values already entered', () => {
    const file = { ships: JSON.parse(readFileSync(resolve(__dirname, '../../../data/example-particulars.json'), 'utf8')).ships };
    const report = importParticulars(h.app.db, file);
    expect(report.updated).toEqual(['H9101']);
    expect(report.unknownHulls).toHaveLength(0);
    // H9101 already had "Ocean Star" and an IMO number from the tests above: kept.
    expect(report.kept.map((k) => k.key).sort()).toEqual(['imoNumber', 'shipName']);
    const p = readParticularsVia();
    expect(p.fields.loa.value).toBe('200');
    expect(p.fields.dwtSsw.value).toBe('50000.5');
    expect(p.fields.loa.updatedByName).toBe('CLI import');
    expect(p.fields.shipName.value).toBe('Ocean Star');
    const again = importParticulars(h.app.db, file, { overwrite: true });
    expect(again.updated).toEqual(['H9101']);
    expect(readParticularsVia().fields.shipName.value).toBe('EXAMPLE STAR');
    expect(importParticulars(h.app.db, file, { overwrite: true }).unchanged).toEqual(['H9101']);
  });
});

describe('fleet-wide Manager & DPA', () => {
  const fleetPut = (tok: string, version: unknown, particulars: unknown) =>
    h.call(tok, '/api/fleet/particulars', { method: 'PUT', body: { version, particulars } });

  it('is one record any signed-in user can edit, kept apart from ship items', async () => {
    expect((await h.call(member, '/api/fleet/particulars')).body.particulars.version).toBe(0);
    const r = await fleetPut(member, 0, { values: { dpaName: 'Alex Tan' } });
    expect(r.status).toBe(200);
    expect(r.body.particulars.fields.dpaName).toMatchObject({ value: 'Alex Tan', updatedBy: 'member-1' });
    expect((await fleetPut(member, 1, { values: { shipName: 'x' } })).body.code).toBe('unknown_particular');
    expect((await fleetPut(member, 1, { values: {}, custom: [{ id: 'a', label: 'A', value: '' }] })).status).toBe(422);
    const v = (await h.call(member, '/api/ships/s1/particulars')).body.particulars.version;
    expect((await put(member, v, { values: { dpaName: 'x' } })).body.code).toBe('unknown_particular');
    expect((await fleetPut(member, 0, { values: { dpaName: 'y' } })).body.code).toBe('version_conflict');
  });
  it('cannot be reached through the ship path, and no ship may take its id', async () => {
    expect((await h.call(member, '/api/ships/*fleet*/particulars')).status).toBe(404);
    expect((await h.call(member, '/api/ships/%2Afleet%2A/particulars')).status).toBe(404);
    const tag = (await h.call(admin, '/api/board')).headers.get('etag')!;
    const bad = { ...board, ships: [{ ...ship, id: '*fleet*' }] };
    expect((await h.call(admin, '/api/board', { method: 'PUT', body: bad, headers: { 'if-match': tag } })).status).toBe(422);
  });
  it('audits fleet changes as "All ships"', async () => {
    expect((await h.call(member, '/api/audit?entity=fleet')).text).toContain("All ships particulars: DPA's Name");
  });
  it('imports the Manager & DPA part of a file', () => {
    const file = { fleet: JSON.parse(readFileSync(resolve(__dirname, '../../../data/example-particulars.json'), 'utf8')).fleet };
    const report = importParticulars(h.app.db, file);
    expect(report.fleet).toBe('updated');
    expect(report.kept).toEqual([]); // same DPA name as entered above
    const fleet = JSON.parse((h.app.db.prepare('SELECT data FROM ship_particulars WHERE ship_id = ?').get('*fleet*') as { data: string }).data);
    expect(fleet.fields.postCode.value).toBe('012345');
    expect(fleet.fields.managerImoNumber.value).toBe('1234567');
    expect(importParticulars(h.app.db, file).fleet).toBe('unchanged');
  });
});

function readParticularsVia() {
  const row = h.app.db.prepare('SELECT data FROM ship_particulars WHERE ship_id = ?').get('s1') as { data: string };
  return JSON.parse(row.data);
}

describe('importParticulars atomicity and hull checks', () => {
  it('rolls back fleet and earlier ships when a later ship fails', async () => {
    const h2 = await startHarness();
    try {
      const admin2 = h2.token('admin', 'admin-1');
      const ship2 = { ...ship, id: 's2', hullNumber: 'H9102', order: 1 };
      const tag = (await h2.call(admin2, '/api/board')).headers.get('etag')!;
      expect((await h2.call(admin2, '/api/board', { method: 'PUT', body: { ...board, ships: [ship, ship2] }, headers: { 'if-match': tag } })).status).toBe(200);

      // 构造第 2 艘船字段超长以触发校验失败，验证整批导入回滚
      const payload = {
        fleet: { values: { dpaName: 'Rollback DPA' } },
        ships: [
          { hullNumber: 'H9101', values: { shipName: 'First Ship' } },
          { hullNumber: 'H9102', values: { shipName: 'x'.repeat(2001) } },
        ],
      };
      expect(() => importParticulars(h2.app.db, payload)).toThrow();
      const rows = h2.app.db.prepare('SELECT ship_id FROM ship_particulars').all() as Array<{ ship_id: string }>;
      expect(rows).toEqual([]);
      const audits = h2.app.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('fleet.particulars', 'ship.particulars')").get() as { n: number };
      expect(audits.n).toBe(0);
    } finally {
      await h2.close();
    }
  });

  it('rejects duplicate hull numbers case-insensitively before writing', async () => {
    const h2 = await startHarness();
    try {
      const now = new Date().toISOString();
      h2.app.db.prepare('INSERT INTO projects(id, name, color, sort_order, active, updated_at, updated_by) VALUES (?,?,?,?,?,?,?)').run('p1', 'VLEC', '#2A78D6', 0, 1, now, 'test');
      const insertShip = h2.app.db.prepare(
        'INSERT INTO ships(id, project_id, hull_number, start_date, dock_in_date, dock_out_date, delivery_date, sort_order, updated_at, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
      );
      insertShip.run('s1', 'p1', 'H9101', '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', 0, now, 'test');
      insertShip.run('s2', 'p1', 'h9101', '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', 1, now, 'test');

      expect(() => importParticulars(h2.app.db, { ships: [{ hullNumber: 'H9101', values: { shipName: 'Dup' } }] })).toThrow(/h9101/i);
      expect(h2.app.db.prepare('SELECT ship_id FROM ship_particulars').all()).toEqual([]);
    } finally {
      await h2.close();
    }
  });
});
