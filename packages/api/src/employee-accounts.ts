import { isValidIsoDate, usernameFromEmail, type AccountDisableOutcome, type AccountProvision, type DisableStatus, type EmployeeRow } from '@nbw/shared';
import { audit, type Principal } from './audit';
import type { Db } from './db';
import { getEmployee } from './employees';
import { HttpProblem } from './errors';
import type { AccountRef, KjxAccounts } from './kjx-accounts';

// Sign-in accounts in kjx-auth for employees. Every call to kjx-auth happens after the employee change is committed
// and never undoes it: a failure is recorded on the employee and in the audit log, and can be retried.
// The account columns are written with their own UPDATE that leaves version, updated_at and updated_by alone, so an
// edit open in another tab does not get a version conflict because of them.

const externalRef = (employee: EmployeeRow) => 'nbworkshop:' + employee.id;
const requestedBy = (who: Principal) => ({ id: who.id, name: who.name });

function setDisableStatus(db: Db, id: string, status: DisableStatus): void {
  db.prepare('UPDATE employees SET auth_disable_status = ? WHERE id = ?').run(status, id);
}

/**
 * Creates the employee's sign-in account (kjx-auth gives it NBINS inspector only; no roles are sent from here).
 * The temporary password is returned to the caller and goes nowhere else: not the database, the audit log or logs.
 */
export async function provisionAccount(db: Db, accounts: KjxAccounts | undefined, who: Principal, employee: EmployeeRow): Promise<AccountProvision> {
  if (!accounts) return { status: 'disabled' };
  const fail = (error: string): AccountProvision => {
    audit(db, who, {
      action: 'account.provision_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not create a sign-in account for ${employee.fullName}: ${error}`,
    });
    return { status: 'failed', error };
  };
  const username = usernameFromEmail(employee.email);
  // Not sent to kjx-auth: the user fixes the email first.
  if (!username) return fail('invalid_username');
  // Never retried (see KjxAccounts.createUser). username_taken is reported as is: linking an existing account
  // from here could hand someone else's account to this employee.
  const result = await accounts.createUser({
    username,
    displayName: employee.fullName,
    ...(employee.position ? { title: employee.position } : {}),
    requestedBy: requestedBy(who),
    externalRef: externalRef(employee),
  });
  if (!result.ok) return fail(result.error);
  const { user, roles, tempPassword } = result.value;
  db.prepare("UPDATE employees SET auth_user_id = ?, auth_username = ? WHERE id = ? AND auth_user_id = ''").run(user.id, user.username, employee.id);
  audit(db, who, {
    action: 'account.provision',
    entity: 'employee',
    entityId: employee.id,
    summary: `Created sign-in account ${user.username} for ${employee.fullName}`,
  });
  return { status: 'created', username: user.username, tempPassword, roles };
}

/** POST /api/employees/:id/account: an account for an employee that has none linked yet. */
export async function provisionExisting(db: Db, accounts: KjxAccounts | undefined, who: Principal, id: string): Promise<AccountProvision> {
  const employee = getEmployee(db, id);
  if (employee.account.userId) throw new HttpProblem(409, 'account_exists');
  return provisionAccount(db, accounts, who, employee);
}

/** The account to act on: the linked user id, else the linked username, else the company email's local part. */
function accountRef(employee: EmployeeRow): { ref: AccountRef; username: string } | null {
  if (employee.account.userId) return { ref: { userId: employee.account.userId }, username: employee.account.username };
  const username = employee.account.username || usernameFromEmail(employee.email);
  return username ? { ref: { username }, username } : null;
}

/** Asks the auth admins to disable a leaver's account. Records the outcome on the employee. */
async function requestDisable(db: Db, accounts: KjxAccounts | undefined, who: Principal, employee: EmployeeRow): Promise<AccountDisableOutcome> {
  if (!accounts) return { action: 'disable', status: 'disabled' };
  const target = accountRef(employee);
  const username = target?.username ?? '';
  const result = target
    ? await accounts.requestDisable({
        ...target.ref,
        reason: 'Resigned in NB Workbench',
        ...(isValidIsoDate(employee.resignationDate) ? { effectiveDate: employee.resignationDate } : {}),
        requestedBy: requestedBy(who),
        externalRef: externalRef(employee),
      })
    : ({ ok: false, error: 'invalid_username' } as const);
  if (!result.ok) {
    setDisableStatus(db, employee.id, 'failed');
    audit(db, who, {
      action: 'account.disable_request_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not ask admins to disable the sign-in account${username ? ' ' + username : ''} of ${employee.fullName}: ${result.error}`,
    });
    return { action: 'disable', status: 'failed', username, error: result.error };
  }
  const status = result.value.alreadyDisabled ? 'already_disabled' : 'requested';
  setDisableStatus(db, employee.id, status);
  audit(db, who, {
    action: 'account.disable_request',
    entity: 'employee',
    entityId: employee.id,
    summary:
      status === 'requested'
        ? `Asked admins to disable sign-in account ${username} of ${employee.fullName}${employee.resignationDate ? ` (resigned ${employee.resignationDate})` : ''}`
        : `Sign-in account ${username} of ${employee.fullName} is already disabled`,
  });
  return { action: 'disable', status, username };
}

/** After a re-employment: withdraws an open disable request. Records the outcome on the employee. */
async function withdrawDisable(db: Db, accounts: KjxAccounts | undefined, who: Principal, employee: EmployeeRow): Promise<AccountDisableOutcome> {
  if (!accounts) return { action: 'withdraw', status: 'disabled' };
  const target = accountRef(employee);
  const username = target?.username ?? '';
  const result = target
    ? await accounts.withdrawDisable({ ...target.ref, requestedBy: requestedBy(who), externalRef: externalRef(employee) })
    : ({ ok: false, error: 'invalid_username' } as const);
  if (!result.ok) {
    setDisableStatus(db, employee.id, 'failed');
    audit(db, who, {
      action: 'account.disable_withdraw_failed',
      entity: 'employee',
      entityId: employee.id,
      summary: `Could not withdraw the request to disable the sign-in account${username ? ' ' + username : ''} of ${employee.fullName}: ${result.error}`,
    });
    return { action: 'withdraw', status: 'failed', username, error: result.error };
  }
  setDisableStatus(db, employee.id, 'withdrawn');
  audit(db, who, {
    action: 'account.disable_withdraw',
    entity: 'employee',
    entityId: employee.id,
    summary: result.value.withdrawn
      ? `Withdrew the request to disable sign-in account ${username} (${employee.fullName} re-employed)`
      : `${employee.fullName} re-employed; there was no open request to disable sign-in account ${username}`,
  });
  return { action: 'withdraw', status: 'withdrawn', username, withdrawn: result.value.withdrawn };
}

/** After a committed update: Active → Resigned asks for the account to be disabled, Resigned → Active withdraws that. */
export async function syncAccountStatus(
  db: Db,
  accounts: KjxAccounts | undefined,
  who: Principal,
  before: EmployeeRow,
  after: EmployeeRow,
): Promise<AccountDisableOutcome | undefined> {
  if (before.status === 'Active' && after.status === 'Resigned') return requestDisable(db, accounts, who, after);
  if (before.status === 'Resigned' && after.status === 'Active') return withdrawDisable(db, accounts, who, after);
  return undefined;
}

/**
 * POST /api/employees/:id/account/disable-request: tries again what matches the employee's status now — the disable
 * request for a leaver, the withdrawal for someone re-employed.
 */
export async function retryDisableRequest(db: Db, accounts: KjxAccounts | undefined, who: Principal, id: string): Promise<AccountDisableOutcome> {
  const employee = getEmployee(db, id);
  if (employee.status === 'Resigned') return requestDisable(db, accounts, who, employee);
  // An active employee only has something to retry when withdrawing the request failed.
  if (employee.account.disableStatus !== 'failed') throw new HttpProblem(409, 'no_disable_request');
  return withdrawDisable(db, accounts, who, employee);
}
