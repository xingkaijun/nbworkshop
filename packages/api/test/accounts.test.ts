// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readConfig } from '../src/config';
import { createKjxAccounts, type AccountResult, type CreatedUser, type CreateUserInput, type DisableInput, type KjxAccounts, type WithdrawInput } from '../src/kjx-accounts';
import { ISSUER, ORIGIN, startHarness, type Harness } from './helpers';

const PASSWORD = 'Tmp-Secret-7f3k9QzX';

/** Records every call; answers are set per test. */
interface Fake {
  calls: { create: CreateUserInput[]; disable: DisableInput[]; withdraw: WithdrawInput[] };
  createResult: AccountResult<CreatedUser> | null;
  disableResult: Awaited<ReturnType<KjxAccounts['requestDisable']>> | null;
  withdrawResult: Awaited<ReturnType<KjxAccounts['withdrawDisable']>> | null;
  reset(): void;
  accounts: KjxAccounts;
}

function fakeAccounts(): Fake {
  const calls: Fake['calls'] = { create: [], disable: [], withdraw: [] };
  const fake: Fake = {
    calls,
    createResult: null,
    disableResult: null,
    withdrawResult: null,
    reset() {
      calls.create.length = 0;
      calls.disable.length = 0;
      calls.withdraw.length = 0;
      fake.createResult = null;
      fake.disableResult = null;
      fake.withdrawResult = null;
    },
    accounts: {
      async createUser(input) {
        calls.create.push(input);
        return (
          fake.createResult ?? {
            ok: true,
            value: { user: { id: 'u-' + input.username, username: input.username, name: input.displayName }, roles: { nbins: 'inspector' }, skippedRoles: {}, tempPassword: PASSWORD },
          }
        );
      },
      async requestDisable(input) {
        calls.disable.push(input);
        return (
          fake.disableResult ?? {
            ok: true,
            value: { request: { id: 'dr-1', userId: input.userId ?? 'u-x', username: input.username ?? 'x', status: 'pending', createdAt: '2026-01-01T00:00:00Z' }, alreadyDisabled: false },
          }
        );
      },
      async withdrawDisable(input) {
        calls.withdraw.push(input);
        return fake.withdrawResult ?? { ok: true, value: { withdrawn: true } };
      },
    },
  };
  return fake;
}

const fake = fakeAccounts();
let h: Harness;
let member: string;
let admin: string;

beforeAll(async () => {
  h = await startHarness({ accounts: fake.accounts });
  member = h.token('member', 'member-1');
  admin = h.token('admin', 'admin-1');
});
afterAll(() => h.close());
beforeEach(() => fake.reset());

const draft = (extra: Record<string, unknown> = {}) => ({ fullName: 'John Doe', email: 'john.doe@pgnewbuilding.com', department: 'Hull', position: 'Supervisor', joiningDate: '2025-01-01', ...extra });
const create = (extra: Record<string, unknown> = {}, token = member) => h.call(token, '/api/employees', { method: 'POST', body: { employee: draft(extra) } });

/** Everything SQLite holds, as text (employees, audit log, everything). */
const dump = () => {
  const tables = (h.app.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
  return tables.map((t) => JSON.stringify(h.app.db.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
};
const auditActions = (id: string) =>
  (h.app.db.prepare('SELECT action, summary FROM audit_log WHERE entity_id = ? ORDER BY id').all(id) as Array<{ action: string; summary: string }>);

describe('account provisioning on create', () => {
  it('lets a member create the employee and the account; the password is returned once and stored nowhere', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.account).toEqual({ status: 'created', username: 'john.doe', tempPassword: PASSWORD, roles: { nbins: 'inspector' } });
    const id = res.body.employee.id;
    expect(res.body.employee.account).toEqual({ userId: 'u-john.doe', username: 'john.doe', disableStatus: '' });
    expect(res.body.employee.version).toBe(1);
    expect(fake.calls.create).toEqual([
      { username: 'john.doe', displayName: 'John Doe', title: 'Supervisor', requestedBy: { id: 'member-1', name: 'User member-1' }, externalRef: 'nbworkshop:' + id },
    ]);
    // No roles are sent: kjx-auth decides (NBINS inspector).
    expect(Object.keys(fake.calls.create[0])).not.toContain('roles');
    expect(auditActions(id).map((a) => a.action)).toEqual(['employee.create', 'account.provision']);
    expect(auditActions(id)[1].summary).toBe('Created sign-in account john.doe for John Doe');
    expect(dump()).not.toContain(PASSWORD);
    // Not repeated anywhere else.
    expect((await h.call(member, '/api/employees/' + id)).text).not.toContain(PASSWORD);
    expect((await h.call(member, '/api/employees')).text).not.toContain(PASSWORD);
    expect((await h.call(member, '/api/audit')).text).not.toContain(PASSWORD);
  });

  it('keeps the employee when kjx-auth fails, and reports the error code', async () => {
    fake.createResult = { ok: false, error: 'username_taken' };
    const res = await create({ fullName: 'Jane Taken', email: 'jane@pgnewbuilding.com' });
    expect(res.status).toBe(201);
    expect(res.body.account).toEqual({ status: 'failed', error: 'username_taken' });
    expect(res.body.employee.account).toEqual({ userId: '', username: '', disableStatus: '' });
    const stored = await h.call(member, '/api/employees/' + res.body.employee.id);
    expect(stored.body.employee.fullName).toBe('Jane Taken');
    expect(auditActions(res.body.employee.id).map((a) => a.action)).toEqual(['employee.create', 'account.provision_failed']);
    expect(auditActions(res.body.employee.id)[1].summary).toContain('username_taken');
  });

  it('does not call kjx-auth when the email local part is not a valid username', async () => {
    for (const email of ['', '.bad@pgnewbuilding.com', 'x@pgnewbuilding.com', 'ab cd@pgnewbuilding.com']) {
      const res = await create({ fullName: 'Bad Email ' + email, email });
      expect(res.status).toBe(201);
      expect(res.body.account).toEqual({ status: 'failed', error: 'invalid_username' });
    }
    expect(fake.calls.create).toEqual([]);
  });

  it('retries with POST /:id/account, and refuses when an account is linked', async () => {
    fake.createResult = { ok: false, error: 'unavailable' };
    const first = await create({ fullName: 'Retry Me', email: 'retry.me@pgnewbuilding.com' });
    const id = first.body.employee.id;
    expect(first.body.account).toEqual({ status: 'failed', error: 'unavailable' });
    fake.createResult = null;
    const retry = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.status).toBe(200);
    expect(retry.body.account).toMatchObject({ status: 'created', username: 'retry.me', tempPassword: PASSWORD });
    expect(retry.body.employee.account.username).toBe('retry.me');
    expect(retry.body.employee.version).toBe(1);
    const again = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('account_exists');
    expect(fake.calls.create).toHaveLength(2);
    expect(dump()).not.toContain(PASSWORD);
  });

  it('does not link an existing account when the username is taken', async () => {
    const res = await create({ fullName: 'Taken Again', email: 'taken.again@pgnewbuilding.com' });
    const id = res.body.employee.id;
    h.app.db.prepare("UPDATE employees SET auth_user_id = '', auth_username = '' WHERE id = ?").run(id);
    fake.createResult = { ok: false, error: 'username_taken' };
    const retry = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.body.account).toEqual({ status: 'failed', error: 'username_taken' });
    expect(retry.body.employee.account.userId).toBe('');
  });

  it('ignores account fields sent by clients', async () => {
    const res = await create({ fullName: 'Sneaky', email: 'sneaky@pgnewbuilding.com', account: { userId: 'someone', username: 'admin', disableStatus: 'requested' } });
    expect(res.body.employee.account).toEqual({ userId: 'u-sneaky', username: 'sneaky', disableStatus: '' });
    const id = res.body.employee.id;
    const put = await h.call(member, '/api/employees/' + id, {
      method: 'PUT',
      body: { version: 1, employee: { ...draft({ fullName: 'Sneaky', email: 'sneaky@pgnewbuilding.com' }), account: { userId: 'other', username: 'other', disableStatus: 'withdrawn' } } },
    });
    expect(put.status).toBe(200);
    expect(put.body.employee.account).toEqual({ userId: 'u-sneaky', username: 'sneaky', disableStatus: '' });
    expect(put.body.employee.version).toBe(1); // nothing changed
  });

  it('refuses callers without an app role before kjx-auth is called', async () => {
    const res = await h.call(h.token('viewer'), '/api/employees', { method: 'POST', body: { employee: draft() } });
    expect(res.status).toBe(403);
    expect(fake.calls.create).toEqual([]);
  });
});

describe('resign and re-employ', () => {
  let id: string;
  let version: number;
  const save = async (extra: Record<string, unknown>) => {
    const res = await h.call(member, '/api/employees/' + id, { method: 'PUT', body: { version, employee: draft({ fullName: 'Leaver One', email: 'leaver.one@pgnewbuilding.com', ...extra }) } });
    if (res.status === 200) version = res.body.employee.version;
    return res;
  };

  beforeAll(async () => {
    const res = await create({ fullName: 'Leaver One', email: 'leaver.one@pgnewbuilding.com' });
    id = res.body.employee.id;
    version = res.body.employee.version;
  });

  it('asks admins to disable the account after a resignation, without bumping the version', async () => {
    const res = await save({ status: 'Resigned', resignationDate: '2026-02-28' });
    expect(res.status).toBe(200);
    expect(res.body.account).toEqual({ action: 'disable', status: 'requested', username: 'leaver.one' });
    expect(res.body.employee.account.disableStatus).toBe('requested');
    expect(res.body.employee.version).toBe(2); // the HR update only
    expect(fake.calls.disable).toEqual([
      {
        userId: 'u-leaver.one',
        reason: 'Resigned in NB Workbench',
        effectiveDate: '2026-02-28',
        requestedBy: { id: 'member-1', name: 'User member-1' },
        externalRef: 'nbworkshop:' + id,
      },
    ]);
    expect(auditActions(id).at(-1)).toEqual({ action: 'account.disable_request', summary: 'Asked admins to disable sign-in account leaver.one of Leaver One (resigned 2026-02-28)' });
    // The same version still saves: the status write did not cause a conflict.
    const edit = await save({ status: 'Resigned', resignationDate: '2026-02-28', phone: '+65 1' });
    expect(edit.status).toBe(200);
    expect(edit.body.account).toBeUndefined();
    expect(fake.calls.disable).toHaveLength(1);
  });

  it('withdraws the request after a re-employment', async () => {
    const res = await save({ status: 'Active', resignationDate: '', phone: '+65 1' });
    expect(res.status).toBe(200);
    expect(res.body.account).toEqual({ action: 'withdraw', status: 'withdrawn', username: 'leaver.one', withdrawn: true });
    expect(res.body.employee.account.disableStatus).toBe('withdrawn');
    expect(fake.calls.withdraw).toEqual([{ userId: 'u-leaver.one', requestedBy: { id: 'member-1', name: 'User member-1' }, externalRef: 'nbworkshop:' + id }]);
    expect(auditActions(id).at(-1)?.action).toBe('account.disable_withdraw');
  });

  it('records a failure without blocking the update, and retries with POST /:id/account/disable-request', async () => {
    fake.disableResult = { ok: false, error: 'unavailable' };
    const res = await save({ status: 'Resigned', resignationDate: '2026-03-31', phone: '+65 1' });
    expect(res.status).toBe(200);
    expect(res.body.employee.status).toBe('Resigned');
    expect(res.body.account).toEqual({ action: 'disable', status: 'failed', username: 'leaver.one', error: 'unavailable' });
    expect(res.body.employee.account.disableStatus).toBe('failed');
    expect(auditActions(id).at(-1)?.action).toBe('account.disable_request_failed');
    const before = res.body.employee.version;

    fake.disableResult = null;
    const retry = await h.call(member, `/api/employees/${id}/account/disable-request`, { method: 'POST' });
    expect(retry.status).toBe(200);
    expect(retry.body.account).toEqual({ action: 'disable', status: 'requested', username: 'leaver.one' });
    expect(retry.body.employee.account.disableStatus).toBe('requested');
    expect(retry.body.employee.version).toBe(before);
    expect(fake.calls.disable.at(-1)).toMatchObject({ userId: 'u-leaver.one', effectiveDate: '2026-03-31' });

    fake.disableResult = { ok: true, value: { request: null, alreadyDisabled: true } };
    const done = await h.call(member, `/api/employees/${id}/account/disable-request`, { method: 'POST' });
    expect(done.body.account).toEqual({ action: 'disable', status: 'already_disabled', username: 'leaver.one' });
    expect(done.body.employee.account.disableStatus).toBe('already_disabled');
  });

  it('uses the email local part for an employee without a linked account', async () => {
    fake.createResult = { ok: false, error: 'unavailable' };
    const res = await create({ fullName: 'Unlinked', email: 'un.linked@pgnewbuilding.com' });
    const uid = res.body.employee.id;
    const put = await h.call(member, '/api/employees/' + uid, {
      method: 'PUT',
      body: { version: 1, employee: draft({ fullName: 'Unlinked', email: 'un.linked@pgnewbuilding.com', status: 'Resigned', resignationDate: '2026-01-31' }) },
    });
    expect(put.body.account).toEqual({ action: 'disable', status: 'requested', username: 'un.linked' });
    expect(fake.calls.disable.at(-1)).toMatchObject({ username: 'un.linked' });
    expect(fake.calls.disable.at(-1)).not.toHaveProperty('userId');
  });

  it('refuses a retry for an active employee with nothing to retry', async () => {
    const res = await create({ fullName: 'Still Here', email: 'still.here@pgnewbuilding.com' });
    const retry = await h.call(member, `/api/employees/${res.body.employee.id}/account/disable-request`, { method: 'POST' });
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe('no_disable_request');
  });

  it('lets an admin do the same', async () => {
    const res = await create({ fullName: 'Admin Made', email: 'admin.made@pgnewbuilding.com' }, admin);
    expect(res.body.account.status).toBe('created');
    expect(fake.calls.create.at(-1)?.requestedBy).toEqual({ id: 'admin-1', name: 'User admin-1' });
  });
});

describe('feature switched off', () => {
  let off: Harness;
  beforeAll(async () => {
    off = await startHarness();
  });
  afterAll(() => off.close());

  it('creates employees and reports the account as disabled', async () => {
    const token = off.token('member', 'm');
    const res = await off.call(token, '/api/employees', { method: 'POST', body: { employee: draft() } });
    expect(res.status).toBe(201);
    expect(res.body.account).toEqual({ status: 'disabled' });
    expect(res.body.employee.account).toEqual({ userId: '', username: '', disableStatus: '' });
    const id = res.body.employee.id;
    const put = await off.call(token, '/api/employees/' + id, { method: 'PUT', body: { version: 1, employee: draft({ status: 'Resigned', resignationDate: '2026-01-31' }) } });
    expect(put.body.account).toEqual({ action: 'disable', status: 'disabled' });
    expect(put.body.employee.account.disableStatus).toBe('');
    expect((await off.call(token, `/api/employees/${id}/account`, { method: 'POST' })).body.account).toEqual({ status: 'disabled' });
  });
});

describe('configuration', () => {
  const root = mkdtempSync(join(tmpdir(), 'nbw-config-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const base = { NBW_ORIGIN: ORIGIN, KJX_ISSUER: ISSUER, KJX_JWKS_URL: 'http://127.0.0.1:8090/.well-known/jwks.json', NBW_DATA_DIR: join(root, 'data'), NBW_DIST_DIR: '.' };
  it('is off without a client, and needs both id and secret', () => {
    expect(readConfig(base).kjxService).toBeUndefined();
    expect(() => readConfig({ ...base, NBW_KJX_CLIENT_ID: 'nbworkshop' })).toThrow(/both/);
    expect(() => readConfig({ ...base, NBW_KJX_CLIENT_ID: 'nbworkshop', NBW_KJX_CLIENT_SECRET: 's' })).toThrow(/KJX_SERVICE_URL/);
    expect(() => readConfig({ ...base, NBW_KJX_CLIENT_ID: 'a', NBW_KJX_CLIENT_SECRET: 's', KJX_SERVICE_URL: 'http://auth.example.test' })).toThrow(/HTTPS/);
    expect(readConfig({ ...base, NBW_KJX_CLIENT_ID: 'a', NBW_KJX_CLIENT_SECRET: 's', KJX_SERVICE_URL: 'http://127.0.0.1:8090' }).kjxService).toEqual({
      tokenUrl: 'http://127.0.0.1:8090/oauth/token',
      serviceUrl: 'http://127.0.0.1:8090',
      clientId: 'a',
      clientSecret: 's',
    });
  });
});

describe('kjx-accounts client', () => {
  const cfg = { tokenUrl: 'http://127.0.0.1:8090/oauth/token', serviceUrl: 'http://127.0.0.1:8090', clientId: 'nbworkshop', clientSecret: 'client-secret' };
  type Reply = { status: number; body: unknown };
  function fakeFetch(replies: Record<string, Reply[]>) {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    let tokenN = 0;
    const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      seen.push({ url, init });
      if (url === cfg.tokenUrl) {
        tokenN++;
        return new Response(JSON.stringify({ access_token: 'tok-' + tokenN, expires_in: 3600 }), { status: 200 });
      }
      const list = replies[new URL(url).pathname] ?? [];
      const reply = list.shift() ?? { status: 500, body: {} };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }) as typeof fetch;
    return { f, seen, calls: (path: string) => seen.filter((s) => s.url.endsWith(path)) };
  }
  const input = { username: 'john.doe', displayName: 'John Doe', requestedBy: { id: 'm', name: 'M' } };

  it('creates a user, never retries, and drops the token on 401', async () => {
    const ok = { status: 201, body: { user: { id: 'u1', username: 'john.doe', name: 'John Doe' }, roles: { nbins: 'inspector' }, skippedRoles: {}, tempPassword: PASSWORD } };
    const net = fakeFetch({ '/api/service/users': [{ status: 401, body: { error: 'invalid_token', message: 'x' } }, ok] });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    expect(await client.createUser(input)).toEqual({ ok: false, error: 'invalid_token' });
    expect(net.calls('/api/service/users')).toHaveLength(1);
    const result = await client.createUser(input);
    expect(result).toMatchObject({ ok: true, value: { user: { id: 'u1' }, tempPassword: PASSWORD } });
    // A new token after the 401.
    const auth = net.calls('/api/service/users').map((c) => (c.init.headers as Record<string, string>).authorization);
    expect(auth).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    for (const c of net.seen) expect(c.init.redirect).toBe('error');
    for (const c of net.seen) expect(c.init.signal).toBeInstanceOf(AbortSignal);
    const token = net.seen.find((c) => c.url === cfg.tokenUrl)!;
    expect(String(token.init.body)).toContain('audience=kjx-auth');
    expect(JSON.parse(String(net.calls('/api/service/users')[0].init.body))).toEqual(input);
  });

  it('passes kjx-auth error codes through and maps the rest to unavailable', async () => {
    const net = fakeFetch({
      '/api/service/users': [
        { status: 409, body: { error: 'username_taken' } },
        { status: 429, body: { error: 'rate_limited' } },
        { status: 400, body: { error: 'invalid_username' } },
        { status: 502, body: 'bad gateway' },
        { status: 201, body: { user: { id: 'u1' } } },
      ],
    });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    const errors = [];
    for (let i = 0; i < 5; i++) errors.push(await client.createUser(input));
    expect(errors.map((e) => (e.ok ? 'ok' : e.error))).toEqual(['username_taken', 'rate_limited', 'invalid_username', 'unavailable', 'unavailable']);
    const down = createKjxAccounts(cfg, { fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
    expect(await down.createUser(input)).toEqual({ ok: false, error: 'unavailable' });
  });

  it('retries a disable request once on 401 and reads both answers', async () => {
    const net = fakeFetch({
      '/api/service/disable-requests': [
        { status: 401, body: { error: 'invalid_token' } },
        { status: 201, body: { request: { id: 'r1', userId: 'u1', username: 'john.doe', status: 'pending', createdAt: 'now' } } },
        { status: 200, body: { request: null, alreadyDisabled: true } },
        { status: 404, body: { error: 'user_not_found' } },
      ],
      '/api/service/disable-requests/withdraw': [{ status: 200, body: { withdrawn: false } }],
    });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    const by = { id: 'm', name: 'M' };
    expect(await client.requestDisable({ userId: 'u1', requestedBy: by, reason: 'r', effectiveDate: '2026-01-31' })).toMatchObject({ ok: true, value: { request: { id: 'r1' }, alreadyDisabled: false } });
    expect(net.calls('/api/service/disable-requests')).toHaveLength(2);
    expect(await client.requestDisable({ username: 'john.doe', requestedBy: by })).toEqual({ ok: true, value: { request: null, alreadyDisabled: true } });
    expect(await client.requestDisable({ username: 'nobody', requestedBy: by })).toEqual({ ok: false, error: 'user_not_found' });
    expect(await client.withdrawDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: true, value: { withdrawn: false } });
    expect(JSON.parse(String(net.calls('/api/service/disable-requests')[1].init.body))).toEqual({ userId: 'u1', reason: 'r', effectiveDate: '2026-01-31', requestedBy: by });
  });
});
