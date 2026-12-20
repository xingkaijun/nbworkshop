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
const longHull = 'Q'.repeat(100);
const ships = [
  // Trial not planned yet: left out of the milestones.
  { id: 's1', projectId: 'p1', hullNumber: 'H2401', startDate: '2026-01-01', dockInDate: '2026-02-01', dockOutDate: '2026-03-01', trialDate: '', deliveryDate: '2026-05-01', order: 0 },
  { id: 's2', projectId: 'p1', hullNumber: 'H2402', startDate: '2026-02-01', dockInDate: '2026-03-01', dockOutDate: '2026-04-01', trialDate: '2026-05-01', deliveryDate: '2026-06-01', contractDeliveryDate: '2026-06-15', order: 1 },
  { id: 's3', projectId: 'p2', hullNumber: 'H1901', startDate: '2019-01-01', dockInDate: '2019-02-01', dockOutDate: '2019-03-01', trialDate: '2019-04-01', deliveryDate: '2019-05-01', order: 0 },
  { id: 's4', projectId: 'p1', hullNumber: 'H7777', startDate: '2026-07-01', dockInDate: '2026-08-01', dockOutDate: '2026-09-01', trialDate: '', deliveryDate: '2026-10-01', order: 2 },
  { id: 's5', projectId: 'p1', hullNumber: 'h-7777', startDate: '2026-08-01', dockInDate: '2026-09-01', dockOutDate: '2026-10-01', trialDate: '', deliveryDate: '2026-11-01', order: 3 },
  { id: 's6', projectId: 'p1', hullNumber: longHull, startDate: '2027-01-01', dockInDate: '2027-02-01', dockOutDate: '2027-03-01', trialDate: '', deliveryDate: '2027-04-01', order: 4 },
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
const workCalendar = '/api/service/work-calendar';
const schedules = '/api/service/ship-schedules';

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
    for (const scope of ['directory:read', 'calendar:read', 'ship-schedules:read']) {
      const wrongScope = await get(milestones + '?hull=H2401', bearer(h.serviceToken(scope)));
      expect(wrongScope.status, scope).toBe(403);
      expect((await json(wrongScope)).code, scope).toBe('insufficient_scope');
    }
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

describe('GET /api/service/work-calendar', () => {
  const ask = (token = h.serviceToken('calendar:read')) => get(workCalendar, bearer(token));

  it('returns the calendar revision and rows only, with no employee data', async () => {
    // An employee exists so the assertion below checks the complete response, not merely an empty database.
    const secretName = 'Private Calendar Employee';
    const created = await h.call(member, '/api/employees', {
      method: 'POST',
      body: { employee: { fullName: secretName, department: 'Hull', position: 'Inspector' } },
    });
    expect(created.status).toBe(201);

    const initial = (await h.call(member, '/api/hr/calendar')).body;
    const next = {
      revision: initial.revision,
      holidays: [
        { id: 'cn-2026-sf', name: 'Spring Festival', startDate: '2026-02-15', endDate: '2026-02-23' },
        { id: 'cn-2026-nd', name: 'National Day', startDate: '2026-10-01', endDate: '2026-10-07' },
      ],
      workingDays: [{ id: 'wd-2026-sf', name: 'Make-up day', date: '2026-02-14' }],
    };
    const saved = await h.call(member, '/api/hr/calendar', { method: 'PUT', body: next });
    expect(saved.status).toBe(200);

    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json(res);
    expect(body).toEqual({
      revision: saved.body.revision,
      holidays: [
        { id: 'cn-2026-sf', name: 'Spring Festival', startDate: '2026-02-15', endDate: '2026-02-23' },
        { id: 'cn-2026-nd', name: 'National Day', startDate: '2026-10-01', endDate: '2026-10-07' },
      ],
      workingDays: [{ id: 'wd-2026-sf', name: 'Make-up day', date: '2026-02-14' }],
    });
    expect(Object.keys(body)).toEqual(['revision', 'holidays', 'workingDays']);
    expect(Object.keys(body.holidays[0])).toEqual(['id', 'name', 'startDate', 'endDate']);
    expect(Object.keys(body.workingDays[0])).toEqual(['id', 'name', 'date']);
    expect(res.text).not.toContain(secretName);
    expect(res.text).not.toContain('"employees"');

    // The signed-in HR endpoint and its permission are unchanged.
    const memberView = await h.call(member, '/api/hr/calendar');
    expect(memberView.status).toBe(200);
    expect(memberView.body).toEqual(saved.body);
  });

  it('requires a service token with calendar:read', async () => {
    const wrongScope = await get(workCalendar, bearer(h.serviceToken('ships:read ship-schedules:read')));
    expect(wrongScope.status).toBe(403);
    expect((await json(wrongScope)).code).toBe('insufficient_scope');
    expect((await get(workCalendar)).status).toBe(401);
    expect((await get(workCalendar, bearer(h.token('admin', 'admin-1')))).status).toBe(401);
    expect((await get(workCalendar, { 'x-auth-token': h.token('admin', 'admin-1') })).status).toBe(401);
    expect((await get(workCalendar, bearer(h.serviceToken('calendar:read', { aud: 'pahub' })))).status).toBe(401);
  });

  it('is GET only and does not make service tokens valid on user routes', async () => {
    const token = h.serviceToken('calendar:read');
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await get(workCalendar, bearer(token), method)).status).toBe(405);
    for (const path of ['/api/session', '/api/hr/calendar', '/api/employees']) {
      expect((await get(path, bearer(token))).status, path).toBe(401);
    }
  });
});

describe('GET /api/service/ship-schedules', () => {
  const askRaw = (query: string, token = h.serviceToken('ship-schedules:read')) => get(schedules + query, bearer(token));
  const askHull = (hull: string, token = h.serviceToken('ship-schedules:read')) => askRaw('?hull=' + encodeURIComponent(hull), token);
  const askId = (shipId: string, token = h.serviceToken('ship-schedules:read')) => askRaw('?shipId=' + encodeURIComponent(shipId), token);

  it('returns one exact ship payload with explicit empty optional dates and no extra fields', async () => {
    const res = await askHull('H2401');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await json(res);
    expect(body).toEqual({
      ships: [
        {
          shipId: 's1',
          hullNumber: 'H2401',
          startDate: '2026-01-01',
          dockInDate: '2026-02-01',
          dockOutDate: '2026-03-01',
          trialDate: '',
          deliveryDate: '2026-05-01',
          contractDeliveryDate: '',
        },
      ],
    });
    expect(Object.keys(body)).toEqual(['ships']);
    expect(Object.keys(body.ships[0])).toEqual([
      'shipId',
      'hullNumber',
      'startDate',
      'dockInDate',
      'dockOutDate',
      'trialDate',
      'deliveryDate',
      'contractDeliveryDate',
    ]);

    const filled = await askId('s2');
    expect(filled.status).toBe(200);
    expect((await json(filled)).ships).toEqual([
      {
        shipId: 's2',
        hullNumber: 'H2402',
        startDate: '2026-02-01',
        dockInDate: '2026-03-01',
        dockOutDate: '2026-04-01',
        trialDate: '2026-05-01',
        deliveryDate: '2026-06-01',
        contractDeliveryDate: '2026-06-15',
      },
    ]);
  });

  it('normalizes hull case, whitespace and a leading H / H-, and returns duplicate hulls together', async () => {
    const token = h.serviceToken('ship-schedules:read other:scope');
    for (const hull of ['H7777', 'h7777', 'H-7777', '7777', 'h 7777', 'h-7777', ' H7777', 'h - 7777']) {
      const res = await askHull(hull, token);
      expect(res.status, JSON.stringify(hull)).toBe(200);
      const body = await json(res);
      expect(body.ships.map((ship: { shipId: string }) => ship.shipId), hull).toEqual(['s4', 's5']);
      expect(body.ships.map((ship: { hullNumber: string }) => ship.hullNumber), hull).toEqual(['H7777', 'h-7777']);
    }
    expect((await json(askHull('9999'))).ships).toEqual([]);
    // H and H- normalize to nothing and must never become a fleet-wide listing.
    expect((await json(askHull('H'))).ships).toEqual([]);
    expect((await json(askHull('H-'))).ships).toEqual([]);
  });

  it('supports a real hull number of 100 characters and refuses 101', async () => {
    const allowed = await askHull(longHull);
    expect(allowed.status).toBe(200);
    expect((await json(allowed)).ships[0]).toMatchObject({ shipId: 's6', hullNumber: longHull });

    const refused = await askHull(longHull + 'Q');
    expect(refused.status).toBe(400);
    expect((await json(refused)).code).toBe('invalid_hull');
  });

  it('matches shipId exactly and returns an empty array when nothing matches', async () => {
    for (const shipId of ['S2', 's2 ', 's', 's20']) {
      expect((await json(askId(shipId))).ships, JSON.stringify(shipId)).toEqual([]);
    }
    expect((await json(askHull('9999'))).ships).toEqual([]);
  });

  it('requires exactly one non-empty, non-repeated hull or shipId selector', async () => {
    const cases: Array<[string, string]> = [
      [`${schedules}`, 'invalid_query'],
      [`${schedules}?hull=`, 'invalid_hull'],
      [`${schedules}?hull=%20%20`, 'invalid_hull'],
      [`${schedules}?shipId=`, 'invalid_query'],
      [`${schedules}?shipId=%20%20`, 'invalid_query'],
      [`${schedules}?hull=H2401&shipId=s1`, 'invalid_query'],
      [`${schedules}?hull=&shipId=s1`, 'invalid_query'],
      [`${schedules}?hull=H2401&shipId=`, 'invalid_query'],
      [`${schedules}?hull=H2401&hull=H2402`, 'invalid_query'],
      [`${schedules}?shipId=s1&shipId=s2`, 'invalid_query'],
    ];
    const token = h.serviceToken('ship-schedules:read');
    for (const [url, code] of cases) {
      const res = await get(url, bearer(token));
      expect(res.status, url).toBe(400);
      expect((await json(res)).code, url).toBe(code);
    }
  });

  it('requires ship-schedules:read, GET only, and the service token on no other route', async () => {
    for (const scope of ['ships:read', 'calendar:read', 'ships:read calendar:read']) {
      const res = await get(schedules + '?hull=H2401', bearer(h.serviceToken(scope)));
      expect(res.status, scope).toBe(403);
      expect((await json(res)).code).toBe('insufficient_scope');
    }
    expect((await get(schedules + '?hull=H2401')).status).toBe(401);
    expect((await get(schedules + '?hull=H2401', bearer(h.token('admin', 'admin-1')))).status).toBe(401);
    expect((await get(schedules + '?hull=H2401', { 'x-auth-token': h.token('admin', 'admin-1') })).status).toBe(401);
    expect((await get(schedules + '?hull=H2401', bearer(h.serviceToken('ship-schedules:read', { exp: Math.floor(Date.now() / 1000) - 10 })))).status).toBe(401);

    const token = h.serviceToken('ship-schedules:read');
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await get(schedules + '?hull=H2401', bearer(token), method)).status).toBe(405);
    for (const path of ['/api/session', '/api/board', '/api/hr/calendar']) {
      expect((await get(path, bearer(token))).status, path).toBe(401);
    }
  });

  it('reflects a hull rename immediately and stops finding the old hull', async () => {
    const before = await h.call(member, '/api/board');
    expect(before.status).toBe(200);
    const renamedBoard = {
      ...before.body,
      ships: before.body.ships.map((ship: { id: string }) => (ship.id === 's2' ? { ...ship, hullNumber: 'H-2402R' } : ship)),
    };
    const renamed = await h.call(member, '/api/board', {
      method: 'PUT',
      headers: { 'if-match': before.headers.get('etag') ?? '' },
      body: renamedBoard,
    });
    expect(renamed.status).toBe(200);
    try {
      expect((await json(askHull('H2402'))).ships).toEqual([]);
      expect((await json(askHull('h 2402r'))).ships).toEqual([
        expect.objectContaining({ shipId: 's2', hullNumber: 'H-2402R' }),
      ]);
    } finally {
      const restoredBoard = {
        ...renamed.body,
        ships: renamed.body.ships.map((ship: { id: string }) => (ship.id === 's2' ? { ...ship, hullNumber: 'H2402' } : ship)),
      };
      const restored = await h.call(member, '/api/board', {
        method: 'PUT',
        headers: { 'if-match': renamed.headers.get('etag') ?? '' },
        body: restoredBoard,
      });
      expect(restored.status).toBe(200);
    }
    expect((await json(askHull('H2402'))).ships.map((ship: { shipId: string }) => ship.shipId)).toEqual(['s2']);
  });
});
