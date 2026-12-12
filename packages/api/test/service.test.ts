// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeHull } from '../src/board';
import { createKjxTestSigner, SERVICE_TOKEN_TYP } from '../src/vendor/kjx-auth-client';
import { ISSUER, startHarness, type Harness } from './helpers';

let h: Harness;
let member: string;

const projects = [
  { id: 'p1', name: 'VLEC', color: '#2A78D6', order: 0, active: true },
  { id: 'p2', name: 'Old LNG', color: '#999999', order: 1, active: false },
];
const ships = [
  // Trial not planned yet: left out of the milestones.
  { id: 's1', projectId: 'p1', hullNumber: 'H2401', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', trialDate: '', deliveryDate: '2026-05-01', order: 0 },
  { id: 's2', projectId: 'p1', hullNumber: 'H2402', startDate: '2026-02-01', dockInDate: '2026-03-01', dockOutDate: '2026-04-01', trialDate: '2026-05-01', deliveryDate: '2026-06-01', order: 1 },
  { id: 's3', projectId: 'p2', hullNumber: 'H1901', startDate: '2019-01-01', dockInDate: '2019-02-01', dockOutDate: '2019-03-01', trialDate: '2019-04-01', deliveryDate: '2019-05-01', order: 0 },
];

beforeAll(async () => {
  h = await startHarness();
  member = h.token('member', 'member-1');
  const first = await h.call(member, '/api/board');
  const res = await h.call(member, '/api/board', {
    method: 'PUT',
    body: { version: 3, projects, ships, assignments: [] },
    headers: { 'if-match': first.headers.get('etag') ?? '' },
  });
  expect(res.status).toBe(200);
});
afterAll(() => h.close());

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') => fetch(h.base + path, { method, headers });
const json = async (res: Response | Promise<Response>): Promise<any> => (await res).json();
const bearer = (token: string) => ({ authorization: 'Bearer ' + token });
const milestones = '/api/service/ship-milestones';

describe('GET /api/service/ship-milestones', () => {
  const ask = (hull: string, token = h.serviceToken('ships:read')) => get(`${milestones}?hull=${encodeURIComponent(hull)}`, bearer(token));

  it('answers a service token with scope ships:read: the hull number and its dates in order, empty dates left out', async () => {
    const res = await ask('H2401');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json(res);
    // Only the hull number and the milestones: nothing about the project.
    expect(body).toEqual({
      ships: [
        {
          hullNumber: 'H2401',
          milestones: [
            { key: 'start', label: 'Start', date: '2026-01-01' },
            { key: 'dockIn', label: 'Dock in', date: '2026-02-01' },
            { key: 'dockOut', label: 'Dock out', date: '2026-03-01' },
            { key: 'delivery', label: 'Delivery', date: '2026-05-01' },
          ],
        },
      ],
    });
    const second = await json(ask('H2402'));
    expect(second.ships[0].milestones.map((m: { key: string }) => m.key)).toEqual(['start', 'dockIn', 'dockOut', 'trial', 'delivery']);
    expect(second.ships[0].milestones[3]).toEqual({ key: 'trial', label: 'Sea trial', date: '2026-05-01' });
  });

  it('matches the hull without case, inner spaces or a leading H / H-', async () => {
    const token = h.serviceToken('ships:read other:scope');
    for (const hull of ['H2401', 'h2401', 'H-2401', '2401', 'h 2401', 'h-2401']) {
      const body = await json(ask(hull, token));
      expect(body.ships.map((s: { hullNumber: string }) => s.hullNumber), hull).toEqual(['H2401']);
    }
    expect((await json(ask('9999', token))).ships).toEqual([]);
    // An asked-for hull is found even when its project is hidden; the project is still not named.
    const hidden = await json(ask('h1901', token));
    expect(hidden.ships).toEqual([expect.objectContaining({ hullNumber: 'H1901' })]);
    expect(Object.keys(hidden.ships[0])).toEqual(['hullNumber', 'milestones']);
    expect(normalizeHull('H-2401')).toBe('2401');
  });

  it('requires a hull of letters, digits, spaces, dashes and underscores (400 invalid_hull)', async () => {
    const token = h.serviceToken('ships:read');
    const noHull = await get(milestones, bearer(token));
    expect(noHull.status).toBe(400);
    expect((await json(noHull)).code).toBe('invalid_hull');
    for (const hull of ['', ' h2401', '-2401', 'H2401;', '../H2401', 'H2401%', 'H\u00e92401', 'A'.repeat(33), 'H2401\n']) {
      const res = await ask(hull, token);
      expect(res.status, JSON.stringify(hull)).toBe(400);
      expect((await json(res)).code).toBe('invalid_hull');
    }
    expect((await ask('A'.repeat(32), token)).status).toBe(200);
  });

  it('refuses a token without the scope (403) and anything that is not a valid service token (401)', async () => {
    const wrongScope = await get(milestones + '?hull=H2401', bearer(h.serviceToken('directory:read')));
    expect(wrongScope.status).toBe(403);
    expect((await json(wrongScope)).code).toBe('insufficient_scope');
    expect((await get(milestones)).status).toBe(401);
    // A user token, as X-Auth-Token (what nginx forwards) or as a bearer token.
    expect((await get(milestones, { 'x-auth-token': h.token('admin', 'admin-1') })).status).toBe(401);
    expect((await get(milestones, bearer(h.token('admin', 'admin-1')))).status).toBe(401);
    // Addressed to another app, from an unknown key, expired, or not a client.
    expect((await get(milestones, bearer(h.serviceToken('ships:read', { aud: 'pahub' })))).status).toBe(401);
    expect((await get(milestones, bearer(h.serviceToken('ships:read', { sub: 'user-1' })))).status).toBe(401);
    expect((await get(milestones, bearer(h.serviceToken('ships:read', { exp: Math.floor(Date.now() / 1000) - 10 })))).status).toBe(401);
    const other = createKjxTestSigner();
    const iat = Math.floor(Date.now() / 1000);
    const foreign = other.sign({ iss: ISSUER, aud: 'nbworkshop', sub: 'client:nbins', scope: 'ships:read', iat, exp: iat + 60 }, { typ: SERVICE_TOKEN_TYP });
    expect((await get(milestones, bearer(foreign))).status).toBe(401);
    expect((await get(milestones, { authorization: 'Basic abc' })).status).toBe(401);
  });

  it('is GET only, and unknown service paths are 404', async () => {
    const token = h.serviceToken('ships:read');
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await get(milestones, bearer(token), method)).status).toBe(405);
    expect((await get('/api/service/other', bearer(token))).status).toBe(404);
  });

  it('does not accept service tokens anywhere else', async () => {
    const token = h.serviceToken('ships:read');
    for (const path of ['/api/session', '/api/employees', '/api/board', '/api/audit', '/api/ship-names', '/']) {
      expect((await get(path, bearer(token))).status, path).toBe(401);
      expect((await get(path, { 'x-auth-token': token })).status, path).toBe(401);
    }
  });
});
