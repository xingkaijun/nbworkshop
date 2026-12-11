import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type AuditRow } from '../api'
import { PageMeta } from '../components/PageMeta'

const PAGE = 100

const ENTITY_LABELS: Record<string, string> = {
  employee: 'Employee',
  project: 'Project',
  ship: 'Ship',
  assignment: 'Assignment',
  fleet: 'Fleet (Manager & DPA)',
  board: 'Board',
  calendar: 'Holiday calendar',
  template: 'Contract template',
  import: 'Import',
}

/** Who changed what, newest first. Salary and evaluation entries are only returned to administrators, and never contain amounts. */
export default function ActivityPage() {
  const [entries, setEntries] = useState<AuditRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [done, setDone] = useState(false)
  const [entity, setEntity] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  const load = useCallback(async (before?: number, replace = false, signal?: AbortSignal) => {
    // 发起新请求前中止尚未完成的旧请求，防止竞态覆盖
    let activeSignal = signal
    if (!activeSignal) {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      activeSignal = ctrl.signal
    }
    setLoading(true)
    try {
      const rows = await api.audit({ limit: PAGE, before, entity: entity || undefined }, activeSignal)
      if (activeSignal.aborted) return
      setEntries((prev) => (replace ? rows : [...prev, ...rows]))
      setDone(rows.length < PAGE)
      setError('')
    } catch (e) {
      // 忽略因切换筛选或组件卸载主动触发的中止异常
      if (activeSignal.aborted || (e instanceof DOMException && e.name === 'AbortError') || (e instanceof Error && e.name === 'AbortError')) return
      setError(e instanceof Error ? e.message : 'Could not load the change log.')
    } finally {
      if (!activeSignal.aborted) setLoading(false)
    }
  }, [entity])

  useEffect(() => {
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(undefined, true, ctrl.signal)
    return () => {
      ctrl.abort()
      abortRef.current?.abort()
    }
  }, [load])

  return (
    <div className="page activity-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">Change log</span>
          <h1>Recent <em>activity</em></h1>
          <p>Every change to employees, ships and assignments, with the person who made it.</p>
        </div>
        <PageMeta />
      </header>
      <section className="people-toolbar">
        <label className="compact-field">
          <span>Show</span>
          <select value={entity} onChange={(e) => setEntity(e.target.value)}>
            <option value="">Everything</option>
            {['employee', 'assignment', 'ship', 'project', 'fleet', 'calendar', 'template', 'import'].map((key) => <option key={key} value={key}>{ENTITY_LABELS[key]}</option>)}
          </select>
        </label>
      </section>
      {error && <div className="board-alert is-error" role="alert"><span>{error}</span></div>}
      <div className="people-table-wrap">
        <table className="people-table">
          <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
          <tbody>
            {entries.map((row) => (
              <tr key={row.id}>
                <td className="numeric-cell">{new Date(row.at).toLocaleString('en-GB', { hour12: false })}</td>
                <td>{row.userName}</td>
                <td className="note-cell">{row.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && entries.length === 0 && <div className="table-empty">Nothing has been changed yet.</div>}
      </div>
      {!done && entries.length > 0 && (
        <div className="record-actions">
          <button className="button ghost" type="button" disabled={loading} onClick={() => void load(entries[entries.length - 1].id)}>{loading ? 'Loading…' : 'Load older'}</button>
        </div>
      )}
    </div>
  )
}
