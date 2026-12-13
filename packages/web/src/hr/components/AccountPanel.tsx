// Sign-in accounts in kjx-auth: the one-time password dialog after an account was created, the notice above the page
// after a save touched an account, and the account block in the employee drawer.
import { useEffect, useRef } from 'react'
import { KeyRound } from 'lucide-react'
import { DEFAULT_ACCOUNT_EMAIL_DOMAINS, usernameFromEmail, type AccountDisableOutcome, type AccountProvision, type EmployeeAccount } from '@nbw/shared'
import { useSession } from '../../auth-context'
import { CopyButton } from '../../components/CopyButton'
import type { AccountNotice } from '../hr-data'

/** The Auth sign-in page: the origin of the sign-out URL, which the server builds from KJX_AUTH_ORIGIN. Empty when it is not absolute. */
const authSignInUrl = (logoutUrl: string): string => {
  try {
    return new URL(logoutUrl).origin + '/'
  } catch {
    return ''
  }
}

/** Why kjx-auth did not do it, in words for the member who asked. */
export function accountErrorText(error: string, username: string, domains: readonly string[] = DEFAULT_ACCOUNT_EMAIL_DOMAINS): string {
  switch (error) {
    case 'email_domain_not_allowed':
      return `Sign-in accounts are only created for company emails (${domains.map((d) => '@' + d).join(', ')}). Correct the email, then create the account.`
    case 'provision_in_progress':
      return 'A sign-in account is already being created for this employee. Wait a moment, then reload the page.'
    case 'username_taken':
      return `The username ${username || 'from this email'} is already taken in Auth. Ask an admin to check whether it belongs to this person.`
    case 'invalid_username':
      return 'The company email does not give a valid username (letters, digits, dots, dashes or underscores before the @, at least 2 characters). Correct the email, then create the account.'
    case 'invalid_name':
      return 'Auth did not accept the name. Check the full name, then try again.'
    case 'rate_limited':
      return 'Auth is busy. Try again in a minute.'
    case 'user_not_found':
      return `Auth has no account ${username}. Ask an admin to check.`
    case 'insufficient_scope':
    case 'invalid_token':
      return 'NB Workbench is not allowed to do this in Auth. Ask an admin to check its service client.'
    default:
      return 'Auth could not be reached. Try again later.'
  }
}

const DISABLED_TEXT = 'Sign-in accounts are not connected on this server.'
export const NOT_LINKED_TEXT = 'No linked sign-in account. Ask an admin to check Auth manually.'
export const ACCOUNT_DISABLED_TEXT = "This person's sign-in account is disabled in Auth. Ask an admin to re-enable it."

interface DialogProps {
  fullName: string
  username: string
  tempPassword: string
  /** false: the account exists but the link was not saved; creating the account again saves it. */
  linkSaved?: boolean
  onClose: () => void
}

/** Shown once, right after the account was created. The password is in this component's props only. */
export function TempPasswordDialog({ fullName, username, tempPassword, linkSaved = true, onClose }: DialogProps) {
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => done.current?.focus({ preventScroll: true }), [])
  const signInUrl = authSignInUrl(useSession().logoutUrl)
  const field = { fontFamily: 'var(--hr-mono)', fontSize: 15, margin: '4px 0 0', overflowWrap: 'anywhere' } as const
  const allText = [
    `Sign-in account for ${fullName}`,
    `Username: ${username}`,
    `Temporary password: ${tempPassword}`,
    ...(signInUrl ? [`Sign-in address: ${signInUrl}`] : []),
    'Change the password at first sign-in.',
  ].join('\n')
  return (
    <div className="modalOverlay">
      <div className="modalCard compact" role="dialog" aria-modal="true" aria-labelledby="account-created-title" aria-describedby="account-created-note">
        <div className="modalHeader">
          <div>
            <p className="eyebrow" style={{ color: 'var(--nb-accent-strong)' }}>
              SIGN-IN ACCOUNT
            </p>
            <h2 id="account-created-title">Account created for {fullName}</h2>
          </div>
        </div>
        <div className="modalFields">
          <div className="modalGrid">
            <div className="full">
              <span className="fieldLabel">Username</span>
              <p style={field}>{username}</p>
            </div>
            <div className="full">
              <span className="fieldLabel">Temporary password</span>
              <p style={field} data-testid="temp-password">
                {tempPassword}
              </p>
            </div>
            {signInUrl && (
              <div className="full">
                <span className="fieldLabel">Sign-in address</span>
                <p style={field}>{signInUrl}</p>
              </div>
            )}
          </div>
          <p id="account-created-note" className="alertBanner warning" style={{ marginTop: 14 }}>
            Shown only once. Tell the new colleague in person; they must change it at first sign-in. The account has NBINS inspector access; other
            access is granted by an admin or project manager.
          </p>
          {!linkSaved && (
            <p role="alert" className="alertBanner warning" style={{ marginTop: 10 }}>
              The account was created, but NB Workbench could not save the link to this profile. Retry to save the link: click Create sign-in account
              again in a minute. That issues a new temporary password, and this one stops working.
            </p>
          )}
        </div>
        <div className="modalActions">
          <CopyButton text={allText} label="Copy account details" withText className="hr-btn ghost" />
          <button ref={done} type="button" className="nbins-button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

const provisionText = (result: Exclude<AccountProvision, { status: 'created' }>, fullName: string, email: string, domains: readonly string[]): string => {
  switch (result.status) {
    case 'disabled':
      return `${DISABLED_TEXT} Ask an admin to create a sign-in account for ${fullName} in Auth.`
    case 'skipped':
      return `No sign-in account was created for ${fullName}: only active employees get one.`
    case 'linked_existing':
      return (
        `${fullName} already has the sign-in account ${result.username}, created earlier from NB Workbench. It is now linked; no new password was issued.` +
        (result.accountDisabled ? ` The account is disabled in Auth. Ask an admin to re-enable it.` : '') +
        (result.linkSaved ? '' : ' The link could not be saved: retry to save the link.')
      )
    case 'failed':
      return `The profile was saved, but no sign-in account was created for ${fullName}. ${accountErrorText(result.error, usernameFromEmail(email, domains), domains)}`
  }
}

const disableText = (result: AccountDisableOutcome, fullName: string): string => {
  if (result.status === 'disabled') return `${DISABLED_TEXT} Ask an admin to disable ${fullName}'s sign-in account in Auth.`
  if (result.status === 'not_linked') return NOT_LINKED_TEXT
  const who = result.username || fullName
  if (result.action === 'delete') {
    if (result.status === 'failed')
      return `The record of ${fullName} was deleted, but Auth could not be asked to disable the sign-in account ${result.username}. Disable ${result.username} in Auth manually.`
    return result.status === 'requested'
      ? `The record of ${fullName} was deleted. Admins were asked to disable the sign-in account ${result.username}.`
      : `The record of ${fullName} was deleted. The sign-in account ${result.username} is already disabled.`
  }
  switch (result.status) {
    case 'account_disabled':
      return ACCOUNT_DISABLED_TEXT
    case 'requested':
      return `Admins were asked to disable ${who}'s sign-in account.`
    case 'already_disabled':
      return `${who}'s sign-in account is already disabled.`
    case 'withdrawn':
      return result.withdrawn
        ? `The request to disable ${who}'s sign-in account was withdrawn.`
        : `${fullName} is re-employed. There was no open request to disable ${who}'s sign-in account.`
    case 'failed':
      return `${result.action === 'disable' ? `Could not ask admins to disable ${who}'s sign-in account.` : `Could not withdraw the request to disable ${who}'s sign-in account.`} ${accountErrorText(result.error, result.username)}`
  }
}

/** Above the page after a save touched an account. Never blocks anything; Retry where retrying makes sense. */
export function AccountNoticeBanner({
  notice,
  busy,
  domains = DEFAULT_ACCOUNT_EMAIL_DOMAINS,
  onRetry,
  onDismiss,
}: {
  notice: AccountNotice
  busy: boolean
  /** Company email domains that get an account (from the session). */
  domains?: readonly string[]
  onRetry: () => void
  onDismiss: () => void
}) {
  const status = notice.result.status
  // Needs someone to act: a failure, or an account an admin has to look at in Auth.
  const failed =
    status === 'failed' ||
    status === 'not_linked' ||
    status === 'account_disabled' ||
    (notice.kind === 'provision' && notice.result.status === 'linked_existing' && (notice.result.accountDisabled || !notice.result.linkSaved))
  const ok = notice.kind === 'disable' && !failed && status !== 'disabled'
  const text = notice.kind === 'provision' ? provisionText(notice.result, notice.fullName, notice.email, domains) : disableText(notice.result, notice.fullName)
  // A failed create is retried from the drawer ("Create sign-in account"); a failed disable request from here
  // (not for a deleted record: there is nothing left to retry from).
  const canRetry = notice.kind === 'disable' && status === 'failed' && notice.result.action !== 'delete'
  return (
    <p role={failed ? 'alert' : 'status'} className={`alertBanner ${ok ? 'success' : failed ? 'warning' : 'info'} print-hidden`} style={{ margin: 12 }}>
      <span>{text}</span>
      {canRetry && (
        <button type="button" className="textAction" onClick={onRetry} disabled={busy}>
          Retry
        </button>
      )}
      <button type="button" className="textAction" onClick={onDismiss}>
        Dismiss
      </button>
    </p>
  )
}

const DISABLE_LABEL: Record<EmployeeAccount['disableStatus'], string> = {
  '': '',
  requested: 'Admins asked to disable it',
  already_disabled: 'Disabled',
  failed: 'Request to admins failed',
  withdrawn: 'Disable request withdrawn',
  not_linked: 'No linked account: check Auth manually',
  account_disabled: 'Disabled in Auth: ask an admin to re-enable',
}

/** The account block in the drawer: linked username and disable request, or a button to create the account. */
export function AccountSection({
  account,
  active,
  readOnly,
  busy,
  onCreate,
  onRetry,
}: {
  account?: EmployeeAccount
  active: boolean
  readOnly: boolean
  busy: boolean
  onCreate: () => void
  onRetry: () => void
}) {
  const linked = !!account?.userId
  const status = account?.disableStatus ?? ''
  return (
    <div className="dx-account" aria-label="Sign-in account" role="group" style={{ marginTop: 14 }}>
      <p className="hr-kicker" style={{ marginBottom: 6 }}>
        Sign-in account
      </p>
      {linked ? (
        <p style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0 }}>
          <KeyRound className="w-4 h-4" aria-hidden="true" />
          <span style={{ fontFamily: 'var(--hr-mono)' }}>{account!.username}</span>
        </p>
      ) : (
        <p style={{ margin: 0 }} className="hr-kpi-empty">
          No sign-in account linked.
        </p>
      )}
      {status && (
        <p style={{ margin: '6px 0 0' }}>
          <span className={`hr-tag ${status === 'failed' || status === 'not_linked' ? 'warn' : status === 'withdrawn' ? '' : 'bad'}`}>{DISABLE_LABEL[status]}</span>
          {status === 'failed' && !readOnly && (
            <button type="button" className="textAction" style={{ marginLeft: 8 }} onClick={onRetry} disabled={busy}>
              Retry
            </button>
          )}
        </p>
      )}
      {!linked && active && !readOnly && (
        <button type="button" className="hr-btn ghost" style={{ marginTop: 8 }} onClick={onCreate} disabled={busy}>
          <KeyRound /> Create sign-in account
        </button>
      )}
    </div>
  )
}
