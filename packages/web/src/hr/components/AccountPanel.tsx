// Sign-in accounts in kjx-auth: the one-time password dialog after an account was created, the notice above the page
// after a save touched an account, and the account block in the employee drawer.
import { useEffect, useRef } from 'react'
import { KeyRound } from 'lucide-react'
import { usernameFromEmail, type AccountDisableOutcome, type AccountProvision, type EmployeeAccount } from '@nbw/shared'
import { CopyButton } from '../../components/CopyButton'
import type { AccountNotice } from '../hr-data'

/** Why kjx-auth did not do it, in words for the member who asked. */
export function accountErrorText(error: string, username: string): string {
  switch (error) {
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

interface DialogProps {
  fullName: string
  username: string
  tempPassword: string
  onClose: () => void
}

/** Shown once, right after the account was created. The password is in this component's props only. */
export function TempPasswordDialog({ fullName, username, tempPassword, onClose }: DialogProps) {
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => done.current?.focus({ preventScroll: true }), [])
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
              <p style={{ fontFamily: 'var(--hr-mono)', fontSize: 15, margin: '4px 0 0' }}>
                {username} <CopyButton text={username} label="Copy username" />
              </p>
            </div>
            <div className="full">
              <span className="fieldLabel">Temporary password</span>
              <p style={{ fontFamily: 'var(--hr-mono)', fontSize: 15, margin: '4px 0 0', wordBreak: 'break-all' }} data-testid="temp-password">
                {tempPassword} <CopyButton text={tempPassword} label="Copy temporary password" withText />
              </p>
            </div>
          </div>
          <p id="account-created-note" className="alertBanner warning" style={{ marginTop: 14 }}>
            Shown only once. Tell the new colleague in person; they must change it at first sign-in. The account has NBINS inspector access; other
            access is granted by an admin or project manager.
          </p>
        </div>
        <div className="modalActions">
          <button ref={done} type="button" className="nbins-button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

const provisionText = (result: Exclude<AccountProvision, { status: 'created' }>, fullName: string, email: string) =>
  result.status === 'disabled'
    ? `${DISABLED_TEXT} Ask an admin to create a sign-in account for ${fullName} in Auth.`
    : `The profile was saved, but no sign-in account was created for ${fullName}. ${accountErrorText(result.error, usernameFromEmail(email))}`

const disableText = (result: AccountDisableOutcome, fullName: string): string => {
  if (result.status === 'disabled') return `${DISABLED_TEXT} Ask an admin to disable ${fullName}'s sign-in account in Auth.`
  const who = result.username || fullName
  switch (result.status) {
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
export function AccountNoticeBanner({ notice, busy, onRetry, onDismiss }: { notice: AccountNotice; busy: boolean; onRetry: () => void; onDismiss: () => void }) {
  const failed = notice.result.status === 'failed'
  const ok = notice.kind === 'disable' && !failed && notice.result.status !== 'disabled'
  const text = notice.kind === 'provision' ? provisionText(notice.result, notice.fullName, notice.email) : disableText(notice.result, notice.fullName)
  // A failed create is retried from the drawer ("Create sign-in account"); a failed disable request from here.
  const canRetry = notice.kind === 'disable' && failed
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
          <span className={`hr-tag ${status === 'failed' ? 'warn' : status === 'withdrawn' ? '' : 'bad'}`}>{DISABLE_LABEL[status]}</span>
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
