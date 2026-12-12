import {
  accountUsername,
  DEFAULT_ACCOUNT_EMAIL_DOMAINS,
  isValidIsoDate,
  type AccountAction,
  type AccountDisableOutcome,
  type AccountProvision,
  type DisableStatus,
  type EmployeeRow,
} from '@nbw/shared';
import { audit, type Principal } from './audit';
import type { Db } from './db';
import { getEmployee } from './employees';
import { HttpProblem } from './errors';
import type { AuthUser, KjxAccounts } from './kjx-accounts';

// Sign-in accounts in kjx-auth for employees. Every call to kjx-auth happens after the employee change is committed
// and never undoes it: a failure is recorded on the employee and in the audit log, and can be retried.
// The account columns are written with their own UPDATE that leaves version, updated_at and updated_by alone, so an
// edit open in another tab does not get a version conflict because of them.
// Accounts are only ever identified by the linked kjx-auth user id: never by a username guessed from the email,
// which could belong to someone else.

const externalRef = (id: string) => 'nbworkshop:' + id;
const requestedBy = (who: Principal) => ({ id: who.id, name: who.name });

/** A claim on creating an account older than this is from a request that died; another may take over. */
export const PROVISION_CLAIM_STALE_MS = 60_000;

export interface AccountOptions {
  /** Company email domains that get an account (config.accountEmailDomains). */
  domains?: readonly string[];
}

function setDisableStatus(db: Db, id: string, status: DisableStatus): void {
  db.prepare('UPDATE employees SET auth_disable_status = ? WHERE id = ?').run(status, id);
}

/** Audit that must not turn a done account change into an error response (e.g. the database is locked). */
function auditBestEffort(db: Db, who: Principal, entry: Parameters<typeof audit>[2]): void {
  try {
    audit(db, who, entry);
  } catch (error) {
    console.error(`Could not write audit entry ${entry.action} for ${entry.entityId ?? ''}:`, error instanceof Error ? error.message : 'error');
  }
}

/**
 * Claims the right to create the employee's account: only one request at a time, and none once one is linked.
 * Returns the claim stamp, or why there is none. Leaves the version alone.
 */
function claim(db: Db, id: string): { stamp: string } | { refused: 'account_exists' | 'provision_in_progress' } {
  const now = Date.now();
  const stamp = new Date(now).toISOString();
  const stale = new Date(now - PROVISION_CLAIM_STALE_MS).toISOString();
  const result = db
    .prepare(
      "UPDATE employees SET auth_provision_started_at = ? WHERE id = ? AND auth_user_id = '' AND (auth_provision_started_at = '' OR auth_provision_started_at < ?)",
    )
    .run(stamp, id, stale);
  if (Number(result.changes) === 1) return { stamp };
  return { refused: getEmployee(db, id).account.userId ? 'account_exists' : 'provision_in_progress' };
}

function release(db: Db, id: string, stamp: string): void {
  try {
    db.prepare("UPDATE employees SET auth_provision_started_at = '' WHERE id = ? AND auth_provision_started_at = ?").run(id, stamp);
  } catch (error) {
    // The claim goes stale after a minute anyway.
    console.error(`Could not clear the account claim of employee ${id}:`, error instanceof Error ? error.message : 'error');
  }
}

/** Stores the link to the kjx-auth account. Returns false when it could not be written (the caller still answers). */
function saveLink(db: Db, who: Principal, employee: EmployeeRow, user: AuthUser): boolean {
  try {
    const result = db.prepare("UPDATE employees SET auth_user_id = ?, auth_username = ? WHERE id = ? AND auth_user_id = ''").run(user.id, user.username, employee.id);
    if (Number(result.changes) === 1) return true;
    // Already linked to this very account (nothing to do), or the employee is gone.
    return getEmployee(db, employee.id).account.userId === user.id;
  } catch (error) {
    // Never the password: only the message of the database error.
    console.error(`Could not save the sign-in account link ${user.username} for employee ${employee.id}:`, error instanceof Error ? error.message : 'error');
    auditBestEffort(db, who, {
      action: 'account.link_save_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Sign-in account ${user.username} exists for ${employee.fullName}, but the link could not be saved; create the account again to save it`,
    });
    return false;
  }
}

/**
 * Creates the employee's sign-in account (kjx-auth gives it NBINS inspector only; no roles are sent from here).
 * The caller holds the claim. The temporary password is returned to the caller and goes nowhere else: not the
 * database, the audit log or logs.
 */
async function provision(db: Db, accounts: KjxAccounts, who: Principal, employee: EmployeeRow, opts: AccountOptions): Promise<AccountProvision> {
  const fail = (error: string): AccountProvision => {
    auditBestEffort(db, who, {
      action: 'account.provision_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not create a sign-in account for ${employee.fullName}: ${error}`,
    });
    return { status: 'failed', error };
  };
  // Not sent to kjx-auth: the user fixes the email first.
  const name = accountUsername(employee.email, opts.domains ?? DEFAULT_ACCOUNT_EMAIL_DOMAINS);
  if (!name.ok) return fail(name.error);
  // Not retried here. The externalRef makes a later attempt replay the same account (with a new password) instead
  // of creating a second one. username_taken is reported as is: that account was not made for this employee.
  const result = await accounts.createUser({
    username: name.username,
    displayName: employee.fullName,
    ...(employee.position ? { title: employee.position } : {}),
    requestedBy: requestedBy(who),
    externalRef: externalRef(employee.id),
  });
  if (!result.ok) {
    if ((result.error === 'account_in_use' || result.error === 'account_disabled') && result.existingUser) {
      // kjx-auth made this account for this employee earlier and it can no longer hand out a password: link it.
      const user = result.existingUser;
      const accountDisabled = result.error === 'account_disabled';
      const linkSaved = saveLink(db, who, employee, user);
      auditBestEffort(db, who, {
        action: 'account.link_existing',
        entity: 'employee',
        entityId: employee.id,
        summary: `Linked existing sign-in account ${user.username}${accountDisabled ? ' (disabled in Auth)' : ''} to ${employee.fullName}${linkSaved ? '' : ' (link not saved)'}`,
      });
      return { status: 'linked_existing', username: user.username, accountDisabled, linkSaved };
    }
    return fail(result.error);
  }
  const { user, roles, tempPassword, replayed } = result.value;
  const linkSaved = saveLink(db, who, employee, user);
  if (linkSaved) {
    auditBestEffort(db, who, {
      action: 'account.provision',
      entity: 'employee',
      entityId: employee.id,
      summary: `${replayed ? 'Issued a new temporary password for sign-in account' : 'Created sign-in account'} ${user.username} for ${employee.fullName}`,
    });
  }
  return { status: 'created', username: user.username, tempPassword, roles, replayed, linkSaved };
}

/** After POST /api/employees: an account for the new employee, if active. Never throws for the account. */
export async function provisionAccount(
  db: Db,
  accounts: KjxAccounts | undefined,
  who: Principal,
  employee: EmployeeRow,
  opts: AccountOptions = {},
): Promise<AccountProvision> {
  if (employee.status !== 'Active') return { status: 'skipped', reason: 'not_active' };
  if (!accounts) return { status: 'disabled' };
  const held = claim(db, employee.id);
  if ('refused' in held) return { status: 'failed', error: held.refused };
  try {
    return await provision(db, accounts, who, employee, opts);
  } finally {
    release(db, employee.id, held.stamp);
  }
}

/** POST /api/employees/:id/account: an account for an active employee that has none linked yet. */
export async function provisionExisting(db: Db, accounts: KjxAccounts | undefined, who: Principal, id: string, opts: AccountOptions = {}): Promise<AccountProvision> {
  const employee = getEmployee(db, id);
  if (employee.account.userId) throw new HttpProblem(409, 'account_exists');
  if (employee.status !== 'Active') throw new HttpProblem(409, 'employee_not_active');
  if (!accounts) return { status: 'disabled' };
  const held = claim(db, id);
  if ('refused' in held) throw new HttpProblem(409, held.refused);
  try {
    return await provision(db, accounts, who, employee, opts);
  } finally {
    release(db, id, held.stamp);
  }
}

const REASONS: Record<'disable' | 'delete', string> = {
  disable: 'Resigned in NB Workbench',
  delete: 'Employee record deleted in NB Workbench',
};

/**
 * Asks the auth admins to disable the linked account of a leaver (`disable`) or of a deleted employee (`delete`).
 * Records the outcome on the employee (still there for `disable`).
 */
async function requestDisable(
  db: Db,
  accounts: KjxAccounts | undefined,
  who: Principal,
  employee: EmployeeRow,
  action: 'disable' | 'delete',
): Promise<AccountDisableOutcome> {
  const record = (status: DisableStatus) => {
    if (action === 'disable') setDisableStatus(db, employee.id, status);
  };
  const { userId, username } = employee.account;
  // A deleted record without a link needs nothing; one with a link needs an admin even with the feature off.
  if (!accounts) return action === 'delete' && !userId ? { action, status: 'not_linked' } : { action, status: 'disabled' };
  if (!userId) {
    record('not_linked');
    auditBestEffort(db, who, {
      action: 'account.disable_not_linked',
      entity: 'employee',
      entityId: employee.id,
      summary: `${employee.fullName} has no linked sign-in account; nothing was sent to Auth (check Auth by hand)`,
    });
    return { action, status: 'not_linked' };
  }
  const result = await accounts.requestDisable({
    userId,
    reason: REASONS[action],
    ...(action === 'disable' && isValidIsoDate(employee.resignationDate) ? { effectiveDate: employee.resignationDate } : {}),
    requestedBy: requestedBy(who),
    externalRef: externalRef(employee.id),
  });
  if (!result.ok) {
    record('failed');
    auditBestEffort(db, who, {
      action: 'account.disable_request_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not ask admins to disable the sign-in account ${username} of ${employee.fullName}${action === 'delete' ? ' (record deleted; disable it in Auth by hand)' : ''}: ${result.error}`,
    });
    return { action, status: 'failed', username, error: result.error };
  }
  const status = result.value.alreadyDisabled ? 'already_disabled' : 'requested';
  record(status);
  const why = action === 'delete' ? ' (record deleted)' : employee.resignationDate ? ` (resigned ${employee.resignationDate})` : '';
  auditBestEffort(db, who, {
    action: 'account.disable_request',
    entity: 'employee',
    entityId: employee.id,
    summary:
      status === 'requested'
        ? `Asked admins to disable sign-in account ${username} of ${employee.fullName}${why}`
        : `Sign-in account ${username} of ${employee.fullName} is already disabled`,
  });
  return { action, status, username };
}

/** After a re-employment: withdraws an open disable request. Records the outcome on the employee. */
async function withdrawDisable(db: Db, accounts: KjxAccounts | undefined, who: Principal, employee: EmployeeRow): Promise<AccountDisableOutcome> {
  if (!accounts) return { action: 'withdraw', status: 'disabled' };
  const { userId, username } = employee.account;
  if (!userId) {
    setDisableStatus(db, employee.id, 'not_linked');
    return { action: 'withdraw', status: 'not_linked' };
  }
  const result = await accounts.withdrawDisable({ userId, requestedBy: requestedBy(who), externalRef: externalRef(employee.id) });
  if (!result.ok) {
    setDisableStatus(db, employee.id, 'failed');
    auditBestEffort(db, who, {
      action: 'account.disable_withdraw_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not withdraw the request to disable the sign-in account ${username} of ${employee.fullName}: ${result.error}`,
    });
    return { action: 'withdraw', status: 'failed', username, error: result.error };
  }
  const { withdrawn, userActive } = result.value;
  setDisableStatus(db, employee.id, userActive ? 'withdrawn' : 'account_disabled');
  auditBestEffort(db, who, {
    action: 'account.disable_withdraw',
    entity: 'employee',
    entityId: employee.id,
    summary:
      (withdrawn
        ? `Withdrew the request to disable sign-in account ${username} (${employee.fullName} re-employed)`
        : `${employee.fullName} re-employed; there was no open request to disable sign-in account ${username}`) +
      (userActive ? '' : '; the account is disabled in Auth and needs an admin to re-enable it'),
  });
  return userActive ? { action: 'withdraw', status: 'withdrawn', username, withdrawn } : { action: 'withdraw', status: 'account_disabled', username, withdrawn };
}

/** After a committed update: Active → Resigned asks for the account to be disabled, Resigned → Active withdraws that. */
export async function syncAccountStatus(
  db: Db,
  accounts: KjxAccounts | undefined,
  who: Principal,
  before: Pick<EmployeeRow, 'status'>,
  after: EmployeeRow,
): Promise<AccountDisableOutcome | undefined> {
  if (before.status === 'Active' && after.status === 'Resigned') return requestDisable(db, accounts, who, after, 'disable');
  if (before.status === 'Resigned' && after.status === 'Active') return withdrawDisable(db, accounts, who, after);
  return undefined;
}

/** After DELETE /api/employees/:id committed: asks admins to disable the deleted employee's linked account. */
export function disableDeletedAccount(db: Db, accounts: KjxAccounts | undefined, who: Principal, deleted: EmployeeRow): Promise<AccountDisableOutcome> {
  return requestDisable(db, accounts, who, deleted, 'delete');
}

/**
 * POST /api/employees/:id/account/disable-request: tries again what matches the employee's status now — the disable
 * request for a leaver, the withdrawal for someone re-employed.
 */
export async function retryDisableRequest(db: Db, accounts: KjxAccounts | undefined, who: Principal, id: string): Promise<AccountDisableOutcome> {
  const employee = getEmployee(db, id);
  if (employee.status === 'Resigned') return requestDisable(db, accounts, who, employee, 'disable');
  // An active employee only has something to retry when withdrawing the request failed.
  if (employee.account.disableStatus !== 'failed') throw new HttpProblem(409, 'no_disable_request');
  return withdrawDisable(db, accounts, who, employee);
}

// ---------------------------------------------------------------- HR2 re-import (CLI)

export interface StatusChange {
  id: string;
  fullName: string;
  from: 'Active' | 'Resigned';
  to: 'Active' | 'Resigned';
}

export interface ImportAccountReport {
  /** Requests sent to kjx-auth, one per linked employee whose status changed. */
  outcomes: Array<{ id: string; fullName: string; outcome: AccountDisableOutcome }>;
  /** Linked accounts that need an admin in Auth (feature off, or the request failed). */
  manual: Array<{ id: string; fullName: string; username: string; action: AccountAction }>;
}

/**
 * After an HR2 re-import changed employee statuses: the same requests as the HTTP path, for employees with a linked
 * account. Without a kjx-auth client nothing is sent and every linked account is listed for manual action.
 */
export async function syncImportedStatusChanges(db: Db, accounts: KjxAccounts | undefined, who: Principal, changes: StatusChange[]): Promise<ImportAccountReport> {
  const report: ImportAccountReport = { outcomes: [], manual: [] };
  for (const change of changes) {
    let employee: EmployeeRow;
    try {
      employee = getEmployee(db, change.id);
    } catch {
      continue;
    }
    if (!employee.account.userId) continue;
    const action: AccountAction = change.to === 'Resigned' ? 'disable' : 'withdraw';
    const entry = { id: employee.id, fullName: employee.fullName, username: employee.account.username, action };
    if (!accounts) {
      report.manual.push(entry);
      continue;
    }
    const outcome = await syncAccountStatus(db, accounts, who, { status: change.from }, employee);
    if (!outcome) continue;
    report.outcomes.push({ id: employee.id, fullName: employee.fullName, outcome });
    if (outcome.status === 'failed' || outcome.status === 'account_disabled') report.manual.push(entry);
  }
  return report;
}

const OUTCOME_TEXT = (o: AccountDisableOutcome): string => {
  switch (o.status) {
    case 'requested':
      return `asked admins to disable ${o.username}`;
    case 'already_disabled':
      return `${o.username} is already disabled`;
    case 'withdrawn':
      return o.withdrawn ? `withdrew the request to disable ${o.username}` : `no open request to disable ${o.username}`;
    case 'account_disabled':
      return `${o.username} is disabled in Auth: an admin has to re-enable it`;
    case 'failed':
      return `request about ${o.username} failed (${o.error})`;
    case 'not_linked':
      return 'no linked account';
    case 'disabled':
      return 'sign-in accounts not configured';
  }
};

/** What the CLI prints after a re-import: `info` lines for stdout, `warn` lines (manual action) for stderr. */
export function importAccountSummary(report: ImportAccountReport, configured: boolean): { info: string[]; warn: string[] } {
  const info = report.outcomes.map((o) => `Sign-in account of ${o.fullName} (${o.id}): ${OUTCOME_TEXT(o.outcome)}`);
  const warn: string[] = [];
  if (report.manual.length) {
    warn.push(
      configured
        ? 'These sign-in accounts need an admin in Auth:'
        : 'Sign-in accounts are not configured (NBW_KJX_CLIENT_ID / NBW_KJX_CLIENT_SECRET); do this in Auth by hand:',
    );
    for (const m of report.manual) warn.push(`  ${m.username} (${m.fullName}, ${m.id}): ${m.action === 'withdraw' ? 're-enable / withdraw the disable request' : 'disable'}`);
  }
  return { info, warn };
}
