// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runImportHr2 } from '../src/cli-import';
import { importHr2 } from '../src/import';
import type { DisableInput, KjxAccounts, WithdrawInput } from '../src/kjx-accounts';
import { sampleHr2, startHarness, type Harness } from './helpers';

let h: Harness;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(() => h.close());

function recorder(withdrawUserActive = true) {
  const calls = { create: 0, disable: [] as DisableInput[], withdraw: [] as WithdrawInput[] };
  const accounts: KjxAccounts = {
    async createUser() {
      calls.create += 1;
      return { ok: false, error: 'unavailable' };
    },
    async requestDisable(input) {
      calls.disable.push(input);
      return { ok: true, value: { request: { id: 'r', userId: input.userId, username: '', status: 'pending', createdAt: '' }, alreadyDisabled: false } };
    },
    async withdrawDisable(input) {
      calls.withdraw.push(input);
      return { ok: true, value: { withdrawn: true, userActive: withdrawUserActive } };
    },
  };
  return { calls, accounts };
}

/** First import; E1 (Active) and E3 (Resigned) get linked accounts, E2 (Active) has none. Then E1 and E2 resign, E3 returns. */
function setup() {
  importHr2(h.app.db, sampleHr2());
  const link = h.app.db.prepare('UPDATE employees SET auth_user_id = ?, auth_username = ? WHERE id = ?');
  link.run('u-e1', 'zhang.san', 'E1');
  link.run('u-e3', 'zhao.liu', 'E3');
  const next = sampleHr2();
  Object.assign(next.employees[0], { status: 'Resigned', resignationDate: '2026-03-31' });
  Object.assign(next.employees[1], { status: 'Resigned', resignationDate: '2026-03-31' });
  Object.assign(next.employees[2], { status: 'Active', resignationDate: '' });
  return next;
}
const output = () => {
  const lines = { log: [] as string[], warn: [] as string[] };
  return { lines, out: { log: (l: unknown) => lines.log.push(typeof l === 'string' ? l : JSON.stringify(l)), warn: (l: string) => lines.warn.push(l) } };
};
const disableStatus = (id: string) => (h.app.db.prepare('SELECT auth_disable_status AS s FROM employees WHERE id = ?').get(id) as { s: string }).s;

describe('import-hr2 --force and sign-in accounts', () => {
  it('asks to disable / withdraw for linked employees whose status changed, like the HTTP path', async () => {
    const next = setup();
    const { calls, accounts } = recorder();
    const { lines, out } = output();
    const result = await runImportHr2(h.app.db, next, { force: true }, accounts, out);
    expect(result.report.statusChanges).toEqual([
      { id: 'E1', fullName: 'Zhang San', from: 'Active', to: 'Resigned' },
      { id: 'E2', fullName: 'Li Si', from: 'Active', to: 'Resigned' },
      { id: 'E3', fullName: 'Zhao Liu', from: 'Resigned', to: 'Active' },
    ]);
    expect(calls.disable).toEqual([
      { userId: 'u-e1', reason: 'Resigned in NB Workbench', effectiveDate: '2026-03-31', requestedBy: { id: 'system', name: 'CLI import' }, externalRef: 'nbworkshop:E1' },
    ]);
    expect(calls.withdraw).toEqual([{ userId: 'u-e3', requestedBy: { id: 'system', name: 'CLI import' }, externalRef: 'nbworkshop:E3' }]);
    expect(calls.create).toBe(0);
    expect(disableStatus('E1')).toBe('requested');
    expect(disableStatus('E3')).toBe('withdrawn');
    expect(lines.log).toContain('Sign-in account of Zhang San (E1): asked admins to disable zhang.san');
    expect(lines.log).toContain('Sign-in account of Zhao Liu (E3): withdrew the request to disable zhao.liu');
    expect(lines.warn).toEqual([]);
  });

  it('lists the accounts needing an admin when the re-enabled account is disabled in Auth', async () => {
    const next = setup();
    const { accounts } = recorder(false);
    const { lines, out } = output();
    await runImportHr2(h.app.db, next, { force: true }, accounts, out);
    expect(disableStatus('E3')).toBe('account_disabled');
    expect(lines.warn).toEqual(['These sign-in accounts need an admin in Auth:', '  zhao.liu (Zhao Liu, E3): re-enable / withdraw the disable request']);
  });

  it('without a kjx-auth client, sends nothing and prints the usernames for manual action', async () => {
    const next = setup();
    const { lines, out } = output();
    const result = await runImportHr2(h.app.db, next, { force: true }, undefined, out);
    expect(result.accounts.outcomes).toEqual([]);
    expect(lines.warn[0]).toMatch(/not configured/);
    expect(lines.warn.slice(1)).toEqual(['  zhang.san (Zhang San, E1): disable', '  zhao.liu (Zhao Liu, E3): re-enable / withdraw the disable request']);
    expect(disableStatus('E1')).toBe('');
  });

  it('does nothing when no status changed', async () => {
    importHr2(h.app.db, sampleHr2());
    h.app.db.prepare("UPDATE employees SET auth_user_id = 'u-e1' WHERE id = 'E1'").run();
    const { calls, accounts } = recorder();
    const { lines, out } = output();
    const result = await runImportHr2(h.app.db, sampleHr2(), { force: true }, accounts, out);
    expect(result.report.statusChanges).toEqual([]);
    expect(calls.disable).toEqual([]);
    expect(calls.withdraw).toEqual([]);
    expect(lines.warn).toEqual([]);
  });
});
