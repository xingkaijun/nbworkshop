import {
  AlertTriangle,
  CalendarRange,
  Check,
  Download,
  FileSpreadsheet,
  History,
  LoaderCircle,
  Printer,
  Redo2,
  Undo2,
  Upload,
  UserCog,
  UsersRound,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../state/AppContext'
import type { AppPage } from '../types'
import { SaveAlerts, SavePill } from './SaveStatus'
import { SnapshotPanel } from './SnapshotPanel'
import { todayIso } from '../utils/date'
import { downloadExcelWorkbook } from '../utils/exportExcel'

interface AppShellProps {
  page: AppPage
  conflictCount: number
  conflictedPeopleCount: number
  outOfWindowCount?: number
  onNavigate: (page: AppPage) => void
  onOpenConflicts: () => void
  children: ReactNode
}

const navigation: Array<{ id: AppPage; label: string; icon: typeof CalendarRange }> = [
  { id: 'schedule', label: 'Schedule', icon: CalendarRange },
  { id: 'people-timeline', label: 'People timeline', icon: UsersRound },
  { id: 'people', label: 'Roster', icon: UserCog },
  { id: 'print', label: 'Print gantt', icon: Printer },
]

/** Toolbar and frame of the resource board. The page banner and sign-out live in the app's top bar. */
export const AppShell = ({ page, conflictCount, conflictedPeopleCount, outOfWindowCount, onNavigate, onOpenConflicts, children }: AppShellProps) => {
  const { data, save, canUndo, canRedo, undo, redo, importData, exportData } = useApp()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const flashTimerRef = useRef<number | null>(null)
  const [message, setMessage] = useState('')
  const [snapshotsOpen, setSnapshotsOpen] = useState(false)

  const flash = useCallback((text: string) => {
    setMessage(text)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null
      setMessage('')
    }, 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    }
  }, [])

  // Undo/redo shortcuts; inputs keep the browser's native undo.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, select')) return
      event.preventDefault()
      if (key === 'y' || (key === 'z' && event.shiftKey)) redo()
      else undo()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [undo, redo])

  const downloadData = () => {
    const blob = new Blob([exportData()], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `nbworkbench-board-${todayIso()}.json`
    anchor.click()
    URL.revokeObjectURL(url)
    flash('Board exported')
  }

  const importFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text())
      if (!window.confirm('Replace the whole board (projects, ships and assignments) with this file? Everyone will see the change once it is saved. You can undo with Ctrl+Z.')) return
      const result = importData(parsed)
      if (result.droppedAssignments > 0) {
        window.alert(
          `Imported. ${result.droppedAssignments} assignment(s) were skipped because their person is not in the employee list: ${result.unmatchedPeople.join(', ') || 'unknown'}. Add these people (same full name), then import the file again.`,
        )
      }
      flash('Board imported')
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Import failed. Please check the file.')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const downloadExcel = () => {
    downloadExcelWorkbook(data)
    flash('Excel exported (ships + assignments)')
  }

  const warningCount = outOfWindowCount ?? 0
  const conflictClass = conflictCount > 0 ? 'has-conflicts' : warningCount > 0 ? 'has-warnings' : ''

  return (
    <div className="app-shell">
      <header className="board-topbar">
        <nav className="main-navigation" aria-label="Resource board pages">
          {navigation.map((item) => {
            const Icon = item.icon
            return (
              <button
                type="button"
                key={item.id}
                className={page === item.id ? 'is-active' : ''}
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <Icon size={16} />
                {item.label}
              </button>
            )
          })}
        </nav>

        <div className="topbar-actions">
          <button className={`conflict-button ${conflictClass}`.trim()} type="button" onClick={onOpenConflicts}>
            <AlertTriangle size={16} />
            <span>
              {conflictCount > 0
                ? `${conflictCount} ${conflictCount === 1 ? 'conflict' : 'conflicts'}`
                : warningCount > 0
                  ? `${warningCount} ${warningCount === 1 ? 'window alert' : 'window alerts'}`
                  : 'No conflicts'}
            </span>
            {conflictCount > 0 && (
              <small>
                {conflictedPeopleCount} {conflictedPeopleCount === 1 ? 'person' : 'people'}
                {warningCount > 0 ? ` · +${warningCount} window` : ''}
              </small>
            )}
          </button>
          <SavePill />
          <button className="icon-button topbar-icon" type="button" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 size={16} /></button>
          <button className="icon-button topbar-icon" type="button" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 size={16} /></button>
          <button className="icon-button topbar-icon" type="button" onClick={downloadData} title="Export JSON backup" aria-label="Export JSON backup"><Download size={17} /></button>
          <button className="icon-button topbar-icon" type="button" onClick={() => fileInputRef.current?.click()} title="Import JSON backup (also reads files from the old standalone board)" aria-label="Import JSON backup"><Upload size={17} /></button>
          <button className="icon-button topbar-icon" type="button" onClick={downloadExcel} title="Export Excel (ships + assignments)" aria-label="Export Excel"><FileSpreadsheet size={17} /></button>
          <button className="icon-button topbar-icon" type="button" onClick={() => setSnapshotsOpen(true)} title="Daily snapshots & restore" aria-label="Daily snapshots & restore"><History size={17} /></button>
          <input
            ref={fileInputRef}
            hidden
            type="file"
            accept="application/json,.json"
            onChange={(event) => event.target.files?.[0] && void importFile(event.target.files[0])}
          />
        </div>
      </header>

      <SaveAlerts />
      {save.state !== 'load-error' && <main className="app-main">{children}</main>}

      {snapshotsOpen && <SnapshotPanel onClose={() => setSnapshotsOpen(false)} onRestored={flash} />}
      {message && <div className="toast" role="status"><Check size={16} />{message}</div>}
      {save.state === 'loading' && (
        <div className="startup-mask" role="status" aria-live="polite">
          <div className="startup-mask-card">
            <LoaderCircle size={26} className="spin" />
            <strong>Loading the resource board</strong>
            <small>{save.message}</small>
          </div>
        </div>
      )}
    </div>
  )
}
