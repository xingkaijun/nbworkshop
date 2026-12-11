import { History, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../state/AppContext'
import { todayIso } from '../utils/date'
import type { DataSnapshot } from '../utils/snapshots'
import { listSnapshots, takeSnapshot } from '../utils/snapshots'

interface SnapshotPanelProps {
  onClose: () => void
  onRestored: (message: string) => void
}

const formatTime = (epoch: number): string => new Date(epoch).toLocaleString('en-GB', { hour12: false })

export const SnapshotPanel = ({ onClose, onRestored }: SnapshotPanelProps) => {
  const { importData, exportData } = useApp()
  const [snapshots, setSnapshots] = useState<DataSnapshot[]>(() => listSnapshots())
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const counts = useMemo(
    () =>
      new Map(
        snapshots.map((snapshot) => [
          snapshot.savedAt,
          `${snapshot.data.projects.length} projects · ${snapshot.data.ships.length} ships · ${snapshot.data.assignments.length} assignments`,
        ]),
      ),
    [snapshots],
  )

  const restore = (snapshot: DataSnapshot) => {
    const when = snapshot.date
    if (!window.confirm(`Restore the snapshot from ${when}? The restored board is saved to the server for everyone (you can undo the restore with Ctrl+Z).`)) return
    try {
      importData(snapshot.data)
      onRestored(`Restored snapshot from ${when}`)
      onClose()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Invalid snapshot data.')
    }
  }

  const saveNow = () => {
    setNotice(takeSnapshot(JSON.parse(exportData())) ? 'Snapshot saved.' : 'Current data matches the latest snapshot; not saved again.')
    setSnapshots(listSnapshots())
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel small-modal" role="dialog" aria-modal="true" aria-labelledby="snapshot-panel-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Local data backup</span>
            <h2 id="snapshot-panel-title">Daily snapshots</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="modal-body snapshot-body">
          <p className="snapshot-intro">
            A copy of the board is kept automatically the first time you open it each day; the latest 7 are kept.
            Snapshots are stored only in this computer's browser.
          </p>
          {snapshots.length === 0 ? (
            <div className="snapshot-empty"><History size={22} />No snapshots yet. The first one will be created when you open the app tomorrow.</div>
          ) : (
            <ul className="snapshot-list">
              {snapshots.map((snapshot) => (
                <li key={snapshot.savedAt}>
                  <div>
                    <strong>{snapshot.date}{snapshot.date === todayIso() ? ' (today)' : ''}</strong>
                    <small>{formatTime(snapshot.savedAt)} · {counts.get(snapshot.savedAt)}</small>
                  </div>
                  <button className="mini-action-button" type="button" onClick={() => restore(snapshot)}>
                    <RotateCcw size={12} />Restore
                  </button>
                </li>
              ))}
            </ul>
          )}
          {notice && <div className="snapshot-notice">{notice}</div>}
        </div>
        <footer className="modal-footer">
          <span className="modal-footer-hint">Restoring replaces all current data; undo with Ctrl+Z</span>
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={saveNow}>Save now</button>
            <button className="button primary" type="button" onClick={onClose}>Done</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
