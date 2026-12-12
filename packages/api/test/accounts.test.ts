// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountUsername, usernameFromEmail } from '@nbw/shared';
import { readConfig } from '../src/config';
import {
  createKjxAccounts,
  KJX_BUDGET_MS,
  type CreateUserInput,
  type CreateUserResult,
  type DisableInput,
  type KjxAccounts,
  type WithdrawInput,
} from '../src/kjx-accounts';
import { ISSUER, ORIGIN, startHarness, type Harness } from './helpers';

const PASSWORD = 'Tmp-Secret-7f3k9QzX';

/** Records every call; answers are set per test. */
interface Fake {
  calls: { create: CreateUserInput[]; disable: DisableInput[]; withdraw: WithdrawInput[] };
  createResult: CreateUserResult | null;
  /** Runs before createUser answers (to hold it open, or to break the database meanwhile). */
  createHook: ((input: CreateUserInput) => unknown) | null;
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
    createHook: null,
    disableResult: null,
    withdrawResult: null,
    reset() {
      calls.create.length = 0;
      calls.disable.length = 0;
      calls.withdraw.length = 0;
      fake.createResult = null;
      fake.createHook = null;
      fake.disableResult = null;
      fake.withdrawResult = null;
    },
    accounts: {
      async createUser(input) {
        calls.create.push(input);
        await fake.createHook?.(input);
        return (
          fake.createResult ?? {
            ok: true,
            value: {
              user: { id: 'u-' + input.username, username: input.username, name: input.displayName },
              roles: { nbins: 'inspector' },
              skippedRoles: {},
              tempPassword: PASSWORD,
              replayed: false,
            },
          }
        );
      },
      async requestDisable(input) {
        calls.disable.push(input);
        return (
          fake.disableResult ?? {
            ok: true,
            value: { request: { id: 'dr-1', userId: input.userId, username: 'x', status: 'pending', createdAt: '2026-01-01T00:00:00Z' }, alreadyDisabled: false },
          }
        );
      },
      async withdrawDisable(input) {
        calls.withdraw.push(input);
        return fake.withdrawResult ?? { ok: true, value: { withdrawn: true, userActive: true } };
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
const create = (extra: Record<string, unknown> = {}, token = member, harness = () => h) =>
  harness().call(token, '/api/employees', { method: 'POST', body: { employee: draft(extra) } });

/** Everything SQLite holds, as text (employees, audit log, everything). */
const dumpOf = (harness: Harness) => {
  const tables = (harness.app.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
  return tables.map((t) => JSON.stringify(harness.app.db.prepare(`SELECT * FROM "${t}"`).all())).join('\n');
};
const dump = () => dumpOf(h);
const auditActions = (id: string, harness = h) =>
  harness.app.db.prepare('SELECT action, summary FROM audit_log WHERE entity_id = ? ORDER BY id').all(id) as Array<{ action: string; summary: string }>;
const claimOf = (id: string) => (h.app.db.prepare('SELECT auth_provision_started_at AS at FROM employees WHERE id = ?').get(id) as { at: string }).at;
/** An employee whose account was not created (kjx-auth failed). */
const unlinked = async (fullName: string, email: string) => {
  fake.createResult = { ok: false, error: 'unavailable' };
  const res = await create({ fullName, email });
  fake.createResult = null;
  fake.calls.create.length = 0;
  return res.body.employee as { id: string; version: number };
};

describe('account provisioning on create', () => {
  it('lets a member create the employee and the account; the password is returned once and stored nowhere', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.account).toEqual({ status: 'created', username: 'john.doe', tempPassword: PASSWORD, roles: { nbins: 'inspector' }, replayed: false, linkSaved: true });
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
    expect(claimOf(id)).toBe('');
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
    expect(claimOf(res.body.employee.id)).toBe('');
  });

  it('does not call kjx-auth when the email gives no valid username or is not a company email', async () => {
    for (const email of ['', '.bad@pgnewbuilding.com', 'x@pgnewbuilding.com', 'ab cd@pgnewbuilding.com', 'nodomain']) {
      const res = await create({ fullName: 'Bad Email ' + email, email });
      expect(res.status).toBe(201);
      expect(res.body.account, email).toEqual({ status: 'failed', error: 'invalid_username' });
    }
    for (const email of ['john@gmail.com', 'john@pgnewbuilding.com.evil.test', 'john@sub.pgnewbuilding.com', 'john@pgnewbuilding.co']) {
      const res = await create({ fullName: 'Other Domain ' + email, email });
      expect(res.body.account, email).toEqual({ status: 'failed', error: 'email_domain_not_allowed' });
    }
    expect(fake.calls.create).toEqual([]);
  });

  it('lowercases the username and accepts the company domain in any case', async () => {
    const res = await create({ fullName: 'Mixed Case', email: ' Mixed.Case@PGNewBuilding.COM ' });
    expect(res.body.account).toMatchObject({ status: 'created', username: 'mixed.case' });
    expect(fake.calls.create[0].username).toBe('mixed.case');
  });

  it('does not create an account for an employee created as Resigned', async () => {
    const res = await create({ fullName: 'Old Timer', email: 'old.timer@pgnewbuilding.com', status: 'Resigned', resignationDate: '2025-06-30' });
    expect(res.status).toBe(201);
    expect(res.body.account).toEqual({ status: 'skipped', reason: 'not_active' });
    expect(fake.calls.create).toEqual([]);
    const retry = await h.call(member, `/api/employees/${res.body.employee.id}/account`, { method: 'POST' });
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe('employee_not_active');
    expect(fake.calls.create).toEqual([]);
  });

  it('retries with POST /:id/account, and refuses when an account is linked', async () => {
    const { id } = await unlinked('Retry Me', 'retry.me@pgnewbuilding.com');
    const retry = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.status).toBe(200);
    expect(retry.body.account).toMatchObject({ status: 'created', username: 'retry.me', tempPassword: PASSWORD, linkSaved: true });
    expect(retry.body.employee.account.username).toBe('retry.me');
    expect(retry.body.employee.version).toBe(1);
    expect(fake.calls.create.map((c) => c.externalRef)).toEqual(['nbworkshop:' + id]);
    const again = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('account_exists');
    expect(fake.calls.create).toHaveLength(1);
    expect(dump()).not.toContain(PASSWORD);
  });

  it('does not link an existing account when the username is taken', async () => {
    const { id } = await unlinked('Taken Again', 'taken.again@pgnewbuilding.com');
    fake.createResult = { ok: false, error: 'username_taken' };
    const retry = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.body.account).toEqual({ status: 'failed', error: 'username_taken' });
    expect(retry.body.employee.account.userId).toBe('');
  });

  for (const error of ['account_in_use', 'account_disabled'] as const) {
    it(`links the account kjx-auth made earlier for this employee on ${error}, without a password`, async () => {
      const { id } = await unlinked('Earlier ' + error, `earlier.${error.replace('_', '-')}@pgnewbuilding.com`);
      fake.createResult = { ok: false, error, existingUser: { id: 'u-earlier-' + error, username: 'earlier.' + error, name: 'Earlier' } };
      const res = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
      expect(res.status).toBe(200);
      expect(res.body.account).toEqual({ status: 'linked_existing', username: 'earlier.' + error, accountDisabled: error === 'account_disabled', linkSaved: true });
      expect(res.body.employee.account).toEqual({ userId: 'u-earlier-' + error, username: 'earlier.' + error, disableStatus: '' });
      expect(res.body.employee.version).toBe(1);
      expect(auditActions(id).at(-1)?.action).toBe('account.link_existing');
      expect(claimOf(id)).toBe('');
    });
  }

  it('still returns the password when the link cannot be saved, and a retry saves it', async () => {
    const { id } = await unlinked('Link Broken', 'link.broken@pgnewbuilding.com');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      // The database refuses the link write after kjx-auth created the account.
      fake.createHook = () =>
        h.app.db.exec("CREATE TEMP TRIGGER no_link BEFORE UPDATE OF auth_user_id ON employees BEGIN SELECT RAISE(ABORT, 'database is locked'); END");
      const res = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
      expect(res.status).toBe(200);
      expect(res.body.account).toEqual({ status: 'created', username: 'link.broken', tempPassword: PASSWORD, roles: { nbins: 'inspector' }, replayed: false, linkSaved: false });
      expect(res.body.employee.account.userId).toBe('');
      expect(logged).toHaveBeenCalled();
      expect(JSON.stringify(logged.mock.calls)).not.toContain(PASSWORD);
      expect(auditActions(id).at(-1)?.action).toBe('account.link_save_failed');
      expect(claimOf(id)).toBe('');
      expect(dump()).not.toContain(PASSWORD);
    } finally {
      h.app.db.exec('DROP TRIGGER IF EXISTS temp.no_link');
      logged.mockRestore();
    }
    fake.createHook = null;
    const retry = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.body.account).toMatchObject({ status: 'created', linkSaved: true });
    expect(retry.body.employee.account.userId).toBe('u-link.broken');
  });

  it('creates one account when "Create sign-in account" is clicked twice at once', async () => {
    const { id, version } = await unlinked('Double Click', 'double.click@pgnewbuilding.com');
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    fake.createHook = () => gate;
    const first = h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    await vi.waitFor(() => expect(fake.calls.create).toHaveLength(1));
    expect(claimOf(id)).not.toBe('');
    const second = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('provision_in_progress');
    open();
    const done = await first;
    expect(done.status).toBe(200);
    expect(done.body.account.status).toBe('created');
    expect(done.body.employee.version).toBe(version);
    expect(fake.calls.create).toHaveLength(1);
    expect(claimOf(id)).toBe('');
    const third = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(third.body.code).toBe('account_exists');
  });

  it('takes over a claim older than a minute (a request that died)', async () => {
    const { id } = await unlinked('Stale Claim', 'stale.claim@pgnewbuilding.com');
    h.app.db.prepare('UPDATE employees SET auth_provision_started_at = ? WHERE id = ?').run(new Date(Date.now() - 5_000).toISOString(), id);
    expect((await h.call(member, `/api/employees/${id}/account`, { method: 'POST' })).body.code).toBe('provision_in_progress');
    h.app.db.prepare('UPDATE employees SET auth_provision_started_at = ? WHERE id = ?').run(new Date(Date.now() - 61_000).toISOString(), id);
    const res = await h.call(member, `/api/employees/${id}/account`, { method: 'POST' });
    expect(res.body.account.status).toBe('created');
    expect(fake.calls.create).toHaveLength(1);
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

  it('tells the web app which email domains get an account', async () => {
    expect((await h.call(member, '/api/session')).body.accountEmailDomains).toEqual(['pgnewbuilding.com']);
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

  it('reports account_disabled when the re-employed person’s account is disabled in Auth', async () => {
    fake.withdrawResult = { ok: true, value: { withdrawn: true, userActive: false } };
    const res = await save({ status: 'Active', resignationDate: '', phone: '+65 1' });
    expect(res.body.account).toEqual({ action: 'withdraw', status: 'account_disabled', username: 'leaver.one', withdrawn: true });
    expect(res.body.employee.account.disableStatus).toBe('account_disabled');
    expect(auditActions(id).at(-1)?.summary).toContain('disabled in Auth');
  });

  it('does not guess a username for an employee without a linked account', async () => {
    const { id: uid } = await unlinked('Unlinked', 'un.linked@pgnewbuilding.com');
    const put = await h.call(member, '/api/employees/' + uid, {
      method: 'PUT',
      body: { version: 1, employee: draft({ fullName: 'Unlinked', email: 'un.linked@pgnewbuilding.com', status: 'Resigned', resignationDate: '2026-01-31' }) },
    });
    expect(put.body.account).toEqual({ action: 'disable', status: 'not_linked' });
    expect(put.body.employee.account.disableStatus).toBe('not_linked');
    expect(fake.calls.disable).toEqual([]);
    const retry = await h.call(member, `/api/employees/${uid}/account/disable-request`, { method: 'POST' });
    expect(retry.body.account).toEqual({ action: 'disable', status: 'not_linked' });
    expect(fake.calls.disable).toEqual([]);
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

describe('deleting an employee', () => {
  const remove = (id: string, version = 1) => h.call(admin, `/api/employees/${id}?version=${version}`, { method: 'DELETE' });

  it('asks admins to disable the linked account after the delete committed', async () => {
    const res = await create({ fullName: 'Deleted One', email: 'deleted.one@pgnewbuilding.com' });
    const id = res.body.employee.id;
    fake.reset();
    const del = await remove(id);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ ok: true, account: { action: 'delete', status: 'requested', username: 'deleted.one' } });
    expect(fake.calls.disable).toEqual([
      { userId: 'u-deleted.one', reason: 'Employee record deleted in NB Workbench', requestedBy: { id: 'admin-1', name: 'User admin-1' }, externalRef: 'nbworkshop:' + id },
    ]);
    expect((await h.call(admin, '/api/employees/' + id)).status).toBe(404);
    expect(auditActions(id).map((a) => a.action).slice(-2)).toEqual(['employee.delete', 'account.disable_request']);
  });

  it('reports and audits a failed request; the employee stays deleted', async () => {
    const res = await create({ fullName: 'Deleted Two', email: 'deleted.two@pgnewbuilding.com' });
    const id = res.body.employee.id;
    fake.disableResult = { ok: false, error: 'rate_limited' };
    const del = await remove(id);
    expect(del.status).toBe(200);
    expect(del.body.account).toEqual({ action: 'delete', status: 'failed', username: 'deleted.two', error: 'rate_limited' });
    expect((await h.call(admin, '/api/employees/' + id)).status).toBe(404);
    expect(auditActions(id).at(-1)).toMatchObject({ action: 'account.disable_request_failed' });
    expect(auditActions(id).at(-1)?.summary).toContain('deleted.two');
  });

  it('sends nothing for an employee without a linked account', async () => {
    const { id } = await unlinked('Deleted Three', 'deleted.three@pgnewbuilding.com');
    const del = await remove(id);
    expect(del.body).toEqual({ ok: true, account: { action: 'delete', status: 'not_linked' } });
    expect(fake.calls.disable).toEqual([]);
  });

  it('sends nothing when the delete is refused', async () => {
    const res = await create({ fullName: 'Not Deleted', email: 'not.deleted@pgnewbuilding.com' });
    expect((await remove(res.body.employee.id, 7)).status).toBe(409);
    expect((await h.call(member, `/api/employees/${res.body.employee.id}?version=1`, { method: 'DELETE' })).status).toBe(403);
    expect(fake.calls.disable).toEqual([]);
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
    // Resigned: no account either way.
    expect((await off.call(token, `/api/employees/${id}/account`, { method: 'POST' })).body.code).toBe('employee_not_active');
    const del = await off.call(off.token('admin', 'a'), `/api/employees/${id}?version=2`, { method: 'DELETE' });
    expect(del.body).toEqual({ ok: true, account: { action: 'delete', status: 'not_linked' } });
    // A linked one (the feature was switched off later) needs an admin.
    const linked = await off.call(token, '/api/employees', { method: 'POST', body: { employee: draft({ fullName: 'Linked Before' }) } });
    off.app.db.prepare("UPDATE employees SET auth_user_id = 'u-x', auth_username = 'x' WHERE id = ?").run(linked.body.employee.id);
    const delLinked = await off.call(off.token('admin', 'a'), `/api/employees/${linked.body.employee.id}?version=1`, { method: 'DELETE' });
    expect(delLinked.body).toEqual({ ok: true, account: { action: 'delete', status: 'disabled' } });
  });
});

describe('a timed-out create, retried against kjx-auth', () => {
  // A stand-in for kjx-auth's /api/service/users with the externalRef replay.
  const cfg = { tokenUrl: 'http://127.0.0.1:8090/oauth/token', serviceUrl: 'http://127.0.0.1:8090', clientId: 'nbworkshop', clientSecret: 'client-secret' };
  const byRef = new Map<string, { id: string; username: string; name: string; issued: number; state: 'new' | 'in_use' }>();
  const passwords: string[] = [];
  let hangNext = false;
  const authFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (url === cfg.tokenUrl) return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
    const body = JSON.parse(String(init.body));
    if (!body.externalRef) return new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400 });
    let account = byRef.get(body.externalRef);
    const replayed = !!account;
    if (account?.state === 'in_use') return new Response(JSON.stringify({ error: 'account_in_use', user: { id: account.id, username: account.username, name: account.name } }), { status: 409 });
    if (!account) {
      account = { id: 'u-' + body.username, username: body.username, name: body.displayName, issued: 0, state: 'new' };
      byRef.set(body.externalRef, account);
    }
    account.issued += 1;
    const tempPassword = `Tmp-${account.issued}-Secret-9QzX`;
    passwords.push(tempPassword);
    const reply = new Response(JSON.stringify({ user: { id: account.id, username: account.username, name: account.name }, roles: { nbins: 'inspector' }, skippedRoles: {}, tempPassword, replayed }), {
      status: replayed ? 200 : 201,
    });
    if (hangNext) {
      // The account was made, but the answer never arrives in time.
      hangNext = false;
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }
    return reply;
  }) as typeof fetch;
  let real: Harness;
  beforeAll(async () => {
    real = await startHarness({ accounts: createKjxAccounts(cfg, { fetch: authFetch, budgetMs: 150 }) });
  });
  afterAll(() => real.close());

  it('fails within the budget, then the retry replays the same account with a new password', async () => {
    const token = real.token('member', 'm');
    hangNext = true;
    const started = Date.now();
    const first = await create({ fullName: 'Slow Auth', email: 'slow.auth@pgnewbuilding.com' }, token, () => real);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(first.status).toBe(201);
    expect(first.body.account).toEqual({ status: 'failed', error: 'unavailable' });
    const id = first.body.employee.id;
    expect(first.body.employee.account.userId).toBe('');

    const retry = await real.call(token, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.body.account).toEqual({ status: 'created', username: 'slow.auth', tempPassword: 'Tmp-2-Secret-9QzX', roles: { nbins: 'inspector' }, replayed: true, linkSaved: true });
    expect(retry.body.employee.account).toEqual({ userId: 'u-slow.auth', username: 'slow.auth', disableStatus: '' });
    expect(byRef.size).toBe(1);
    expect(auditActions(id, real).at(-1)?.summary).toBe('Issued a new temporary password for sign-in account slow.auth for Slow Auth');
    const all = dumpOf(real);
    for (const p of passwords) expect(all).not.toContain(p);
  });

  it('links the account when it was already used', async () => {
    const token = real.token('member', 'm');
    hangNext = true;
    const first = await create({ fullName: 'Used Already', email: 'used.already@pgnewbuilding.com' }, token, () => real);
    const id = first.body.employee.id;
    byRef.get('nbworkshop:' + id)!.state = 'in_use';
    const retry = await real.call(token, `/api/employees/${id}/account`, { method: 'POST' });
    expect(retry.body.account).toEqual({ status: 'linked_existing', username: 'used.already', accountDisabled: false, linkSaved: true });
    expect(retry.text).not.toContain('Secret');
    expect(retry.body.employee.account.userId).toBe('u-used.already');
  });
});

describe('usernames from company emails', () => {
  it('lowercases, allows only the configured domains, and keeps the auth username rule', () => {
    expect(accountUsername('John.Doe@PGNewbuilding.com')).toEqual({ ok: true, username: 'john.doe' });
    expect(accountUsername('john@gmail.com')).toEqual({ ok: false, error: 'email_domain_not_allowed' });
    expect(accountUsername('john@pg-sg.com', ['pgnewbuilding.com', 'pg-sg.com'])).toEqual({ ok: true, username: 'john' });
    expect(accountUsername('j@pgnewbuilding.com')).toEqual({ ok: false, error: 'invalid_username' });
    expect(accountUsername('@pgnewbuilding.com')).toEqual({ ok: false, error: 'invalid_username' });
    expect(accountUsername('a@b@pgnewbuilding.com')).toEqual({ ok: false, error: 'invalid_username' });
    expect(usernameFromEmail('Zhang.San@pgnewbuilding.com')).toBe('zhang.san');
    expect(usernameFromEmail('zhang.san@other.com')).toBe('');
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

  it('reads the company email domains', () => {
    expect(readConfig(base).accountEmailDomains).toEqual(['pgnewbuilding.com']);
    expect(readConfig({ ...base, NBW_ACCOUNT_EMAIL_DOMAINS: ' PGNewbuilding.com, pg-sg.com,,' }).accountEmailDomains).toEqual(['pgnewbuilding.com', 'pg-sg.com']);
    expect(() => readConfig({ ...base, NBW_ACCOUNT_EMAIL_DOMAINS: 'not a domain' })).toThrow(/NBW_ACCOUNT_EMAIL_DOMAINS/);
    expect(() => readConfig({ ...base, NBW_ACCOUNT_EMAIL_DOMAINS: '@pgnewbuilding.com' })).toThrow(/NBW_ACCOUNT_EMAIL_DOMAINS/);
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
  const input = { username: 'john.doe', displayName: 'John Doe', requestedBy: { id: 'm', name: 'M' }, externalRef: 'nbworkshop:emp-1' };
  const user = { id: 'u1', username: 'john.doe', name: 'John Doe' };

  it('creates a user with the externalRef, never retries, and drops the token on 401', async () => {
    const ok = { status: 201, body: { user, roles: { nbins: 'inspector' }, skippedRoles: {}, tempPassword: PASSWORD } };
    const net = fakeFetch({ '/api/service/users': [{ status: 401, body: { error: 'invalid_token', message: 'x' } }, ok] });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    expect(await client.createUser(input)).toEqual({ ok: false, error: 'invalid_token' });
    expect(net.calls('/api/service/users')).toHaveLength(1);
    const result = await client.createUser(input);
    expect(result).toEqual({ ok: true, value: { user, roles: { nbins: 'inspector' }, skippedRoles: {}, tempPassword: PASSWORD, replayed: false } });
    // A new token after the 401.
    const auth = net.calls('/api/service/users').map((c) => (c.init.headers as Record<string, string>).authorization);
    expect(auth).toEqual(['Bearer tok-1', 'Bearer tok-2']);
    for (const c of net.seen) expect(c.init.redirect).toBe('error');
    for (const c of net.seen) expect(c.init.signal).toBeInstanceOf(AbortSignal);
    const token = net.seen.find((c) => c.url === cfg.tokenUrl)!;
    expect(String(token.init.body)).toContain('audience=kjx-auth');
    expect(JSON.parse(String(net.calls('/api/service/users')[0].init.body))).toEqual(input);
  });

  it('reads a replay (200) and the existing account on 409 account_in_use / account_disabled', async () => {
    const net = fakeFetch({
      '/api/service/users': [
        { status: 200, body: { user, roles: {}, skippedRoles: {}, tempPassword: 'new-one', replayed: true } },
        { status: 409, body: { error: 'account_in_use', user } },
        { status: 409, body: { error: 'account_disabled', user } },
        { status: 409, body: { error: 'account_in_use' } },
      ],
    });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    expect(await client.createUser(input)).toMatchObject({ ok: true, value: { tempPassword: 'new-one', replayed: true } });
    expect(await client.createUser(input)).toEqual({ ok: false, error: 'account_in_use', existingUser: user });
    expect(await client.createUser(input)).toEqual({ ok: false, error: 'account_disabled', existingUser: user });
    expect(await client.createUser(input)).toEqual({ ok: false, error: 'account_in_use' });
  });

  it('passes kjx-auth error codes through and maps the rest to unavailable', async () => {
    const net = fakeFetch({
      '/api/service/users': [
        { status: 409, body: { error: 'username_taken' } },
        { status: 429, body: { error: 'rate_limited' } },
        { status: 400, body: { error: 'invalid_username' } },
        { status: 502, body: 'bad gateway' },
        { status: 201, body: { user: { id: 'u1' } } },
        { status: 429, body: {} },
      ],
    });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    const errors = [];
    for (let i = 0; i < 6; i++) errors.push(await client.createUser(input));
    expect(errors.map((e) => (e.ok ? 'ok' : e.error))).toEqual(['username_taken', 'rate_limited', 'invalid_username', 'unavailable', 'unavailable', 'rate_limited']);
    const down = createKjxAccounts(cfg, { fetch: (async () => { throw new TypeError('fetch failed'); }) as typeof fetch });
    expect(await down.createUser(input)).toEqual({ ok: false, error: 'unavailable' });
  });

  it('identifies accounts by user id only for disable requests and withdrawals', async () => {
    const net = fakeFetch({
      '/api/service/disable-requests': [
        { status: 401, body: { error: 'invalid_token' } },
        { status: 201, body: { request: { id: 'r1', userId: 'u1', username: 'john.doe', status: 'pending', createdAt: 'now' } } },
        { status: 200, body: { request: null, alreadyDisabled: true } },
        { status: 404, body: { error: 'user_not_found' } },
        { status: 429, body: { error: 'rate_limited' } },
      ],
      '/api/service/disable-requests/withdraw': [
        { status: 200, body: { withdrawn: false, userActive: true } },
        { status: 200, body: { withdrawn: true, userActive: false } },
        { status: 200, body: { withdrawn: true } },
        { status: 429, body: { error: 'rate_limited' } },
      ],
    });
    const client = createKjxAccounts(cfg, { fetch: net.f });
    const by = { id: 'm', name: 'M' };
    expect(await client.requestDisable({ userId: 'u1', requestedBy: by, reason: 'r', effectiveDate: '2026-01-31' })).toMatchObject({ ok: true, value: { request: { id: 'r1' }, alreadyDisabled: false } });
    expect(net.calls('/api/service/disable-requests')).toHaveLength(2);
    expect(await client.requestDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: true, value: { request: null, alreadyDisabled: true } });
    expect(await client.requestDisable({ userId: 'nobody', requestedBy: by })).toEqual({ ok: false, error: 'user_not_found' });
    expect(await client.requestDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: false, error: 'rate_limited' });
    expect(await client.withdrawDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: true, value: { withdrawn: false, userActive: true } });
    expect(await client.withdrawDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: true, value: { withdrawn: true, userActive: false } });
    expect(await client.withdrawDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: true, value: { withdrawn: true, userActive: true } });
    expect(await client.withdrawDisable({ userId: 'u1', requestedBy: by })).toEqual({ ok: false, error: 'rate_limited' });
    expect(JSON.parse(String(net.calls('/api/service/disable-requests')[1].init.body))).toEqual({ userId: 'u1', reason: 'r', effectiveDate: '2026-01-31', requestedBy: by });
    for (const c of net.seen.filter((s) => s.url.includes('disable-requests'))) expect(JSON.parse(String(c.init.body))).not.toHaveProperty('username');
  });

  describe('deadline', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    /** Never answers; rejects when aborted (or not even that, with `ignoreAbort`). */
    const hanging = (seen: RequestInit[], ignoreAbort = false) =>
      ((_: unknown, init: RequestInit = {}) => {
        seen.push(init);
        return new Promise<Response>((_, reject) => {
          if (!ignoreAbort) init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }) as typeof fetch;

    it(`gives up after ${KJX_BUDGET_MS} ms when the token request hangs`, async () => {
      for (const ignoreAbort of [false, true]) {
        const seen: RequestInit[] = [];
        const client = createKjxAccounts(cfg, { fetch: hanging(seen, ignoreAbort) });
        let settled = false;
        const result = client.createUser(input).then((r) => ((settled = true), r));
        await vi.advanceTimersByTimeAsync(KJX_BUDGET_MS - 1);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(await result).toEqual({ ok: false, error: 'unavailable' });
        expect(seen[0].signal?.aborted).toBe(true);
      }
    });

    it('counts the token request against the same budget as the create, and does not retry the create', async () => {
      const seen: Array<{ url: string; init: RequestInit }> = [];
      const slowToken = (async (input: string | URL | Request, init: RequestInit = {}) => {
        seen.push({ url: String(input), init });
        if (String(input) === cfg.tokenUrl) {
          await new Promise((resolve) => setTimeout(resolve, 5000));
          return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
        }
        return hanging([])(input, init);
      }) as typeof fetch;
      const client = createKjxAccounts(cfg, { fetch: slowToken });
      let settled = false;
      const result = client.createUser(input).then((r) => ((settled = true), r));
      await vi.advanceTimersByTimeAsync(5000);
      expect(seen.map((s) => s.url)).toEqual([cfg.tokenUrl, cfg.serviceUrl + '/api/service/users']);
      await vi.advanceTimersByTimeAsync(KJX_BUDGET_MS - 5000 - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toEqual({ ok: false, error: 'unavailable' });
      // One signal for both requests, aborted at the deadline; the create was sent once.
      expect(seen[0].init.signal).toBe(seen[1].init.signal);
      expect(seen[1].init.signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(seen).toHaveLength(2);
    });
  });
});

