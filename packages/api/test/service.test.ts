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
  it('answers a service token with scope ships:read: active-project ships, dates in order, empty dates left out', async () => {
    const res = await get(milestones, bearer(h.serviceToken('ships:read')));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json(res);
    expect(body.ships.map((s: { hullNumber: string }) => s.hullNumber)).toEqual(['H2401', 'H2402']);
    expect(body.ships[0]).toEqual({
      hullNumber: 'H2401',
      projectId: 'p1',
      projectName: 'VLEC',
      milestones: [
        { key: 'start', label: 'Start', date: '2026-01-01' },
        { key: 'dockIn', label: 'Dock in', date: '2026-02-01' },
        { key: 'dockOut', label: 'Dock out', date: '2026-03-01' },
        { key: 'delivery', label: 'Delivery', date: '2026-05-01' },
      ],
    });
    expect(body.ships[1].milestones.map((m: { key: string }) => m.key)).toEqual(['start', 'dockIn', 'dockOut', 'trial', 'delivery']);
    expect(body.ships[1].milestones[3]).toEqual({ key: 'trial', label: 'Sea trial', date: '2026-05-01' });
  });

  it('matches the hull without case, whitespace or a leading H / H-', async () => {
    const token = h.serviceToken('ships:read other:scope');
    for (const hull of ['H2401', 'h2401', 'H-2401', '2401', ' h 2401 ', 'h-2401']) {
      const body = await json(get(`${milestones}?hull=${encodeURIComponent(hull)}`, bearer(token)));
      expect(body.ships.map((s: { hullNumber: string }) => s.hullNumber), hull).toEqual(['H2401']);
    }
    expect((await json(get(`${milestones}?hull=9999`, bearer(token)))).ships).toEqual([]);
    expect((await json(get(`${milestones}?hull=`, bearer(token)))).ships).toEqual([]);
    // An asked-for hull is found even when its project is hidden.
    expect((await json(get(`${milestones}?hull=h1901`, bearer(token)))).ships[0].projectName).toBe('Old LNG');
    expect(normalizeHull('H-2401')).toBe('2401');
  });

  it('refuses a token without the scope (403) and anything that is not a valid service token (401)', async () => {
    const wrongScope = await get(milestones, bearer(h.serviceToken('directory:read')));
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
