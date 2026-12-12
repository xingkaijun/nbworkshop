import { AlertTriangle, Check, CloudUpload, LoaderCircle, RefreshCw } from 'lucide-react'
import { useApp } from '../state/AppContext'

/** Small status pill: saved, unsaved, saving, conflict or error. Clicking it retries when something is waiting. */
export const SavePill = () => {
  const { save, saveNow } = useApp()
  const view = (() => {
    switch (save.state) {
      case 'conflict':
        return { label: 'Conflict', className: 'is-conflict', Icon: AlertTriangle }
      case 'error':
      case 'load-error':
        return { label: 'Not saved', className: 'is-error', Icon: AlertTriangle }
      case 'saving':
      case 'loading':
        return { label: save.state === 'loading' ? 'Loading' : 'Saving', className: 'is-syncing', Icon: LoaderCircle }
      case 'pending':
        return { label: 'Unsaved', className: 'is-pending', Icon: CloudUpload }
      default:
        return { label: 'Saved', className: 'is-synced', Icon: Check }
    }
  })()
  const Icon = view.Icon
  const title = [save.message, save.savedAt ? `Last saved ${save.savedAt.toLocaleTimeString('en-GB')}` : ''].filter(Boolean).join(' · ')
  return (
    <button
      className={`sync-pill ${view.className}`}
      type="button"
      onClick={save.state === 'pending' || save.state === 'error' ? saveNow : undefined}
      title={title}
    >
      <Icon size={14} className={view.className === 'is-syncing' ? 'spin' : undefined} />
      <span>{view.label}</span>
    </button>
  )
}

/** Banners for the states that need a decision: a save conflict, a failed save, a failed load. */
export const SaveAlerts = () => {
  const { save, saveNow, reload, conflicts, resolveConflict } = useApp()
  if (save.state === 'conflict') {
    const shown = conflicts.slice(0, 5).map((c) => c.label).join('; ') + (conflicts.length > 5 ? ` and ${conflicts.length - 5} more` : '')
    return (
      <div className="board-alert is-conflict" role="alert">
        <AlertTriangle size={16} />
        <span>{save.message}{shown && <> Rows: {shown}.</>}</span>
        <button className="button ghost" type="button" onClick={() => resolveConflict('server')}>Use theirs for these rows</button>
        <button className="button primary" type="button" onClick={() => resolveConflict('mine')}>Keep mine for these rows</button>
      </div>
    )
  }
  if (save.state === 'error') {
    return (
      <div className="board-alert is-error" role="alert">
        <AlertTriangle size={16} />
        <span>Not saved: {save.message}</span>
        <button className="button primary" type="button" onClick={saveNow}><RefreshCw size={14} />Retry</button>
      </div>
    )
  }
  if (save.state === 'load-error') {
    return (
      <div className="board-alert is-error" role="alert">
        <AlertTriangle size={16} />
        <span>Could not load the board: {save.message}</span>
        <button className="button primary" type="button" onClick={reload}><RefreshCw size={14} />Retry</button>
      </div>
    )
  }
  return null
}
