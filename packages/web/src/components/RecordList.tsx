import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

export interface Column<T> {
  key: keyof T & string
  label: string
  type: 'text' | 'date' | 'number' | 'select' | 'textarea'
  options?: readonly string[]
  /** CSS width of the column. */
  width?: string
  step?: number
  placeholder?: string
}

interface Props<T extends { id: string }> {
  columns: Column<T>[]
  records: T[]
  /** A new, empty record with a fresh id. */
  make: () => T
  readOnly?: boolean
  /** Saves the whole list. Throws with a readable message on failure. */
  onSave?: (records: T[]) => Promise<void>
  emptyText: string
  /** Shown above the table, for example a note about who can see this. */
  note?: string
  /** 当未保存修改状态变化时通知父组件 */
  onDirtyChange?: (dirty: boolean) => void
}

/** An editable table of simple records. The whole list is saved at once, so the server can check it as a unit. */
export function RecordList<T extends { id: string }>({ columns, records, make, readOnly, onSave, emptyText, note, onDirtyChange }: Props<T>) {
  const [rows, setRows] = useState<T[]>(records)
  const [baseline, setBaseline] = useState<T[]>(records)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  // The parent hands in the saved list again after every save; start over from it.
  if (baseline !== records) {
    setBaseline(records)
    setRows(records)
  }
  const dirty = JSON.stringify(rows) !== JSON.stringify(records)

  useEffect(() => {
    // 同步当前子记录的脏状态给外层弹窗，卸载时复位为 false
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])

  const update = (id: string, key: string, value: unknown) =>
    setRows((list) => list.map((row) => (row.id === id ? { ...row, [key]: value } : row)))

  const save = async () => {
    if (!onSave) return
    setSaving(true)
    setError('')
    try {
      await onSave(rows)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="record-list">
      {note && <p className="snapshot-intro">{note}</p>}
      {rows.length === 0 ? (
        <div className="table-empty">{emptyText}</div>
      ) : (
        <div className="people-table-wrap">
          <table className="people-table record-table">
            <thead>
              <tr>
                {columns.map((c) => <th key={c.key} style={c.width ? { width: c.width } : undefined}>{c.label}</th>)}
                {!readOnly && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  {columns.map((c) => {
                    const value = (row as Record<string, unknown>)[c.key]
                    if (readOnly) return <td key={c.key} className="note-cell">{String(value ?? '') || '—'}</td>
                    const label = `${c.label}`
                    if (c.type === 'select') {
                      return (
                        <td key={c.key}>
                          <select aria-label={label} value={String(value ?? '')} onChange={(e) => update(row.id, c.key, e.target.value)}>
                            {c.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                        </td>
                      )
                    }
                    if (c.type === 'textarea') {
                      return (
                        <td key={c.key}>
                          <textarea aria-label={label} rows={2} value={String(value ?? '')} placeholder={c.placeholder} onChange={(e) => update(row.id, c.key, e.target.value)} />
                        </td>
                      )
                    }
                    return (
                      <td key={c.key}>
                        <input
                          aria-label={label}
                          type={c.type}
                          step={c.step}
                          value={c.type === 'number' && typeof value === 'number' && Number.isNaN(value) ? '' : String(value ?? '')}
                          placeholder={c.placeholder}
                          onChange={(e) => update(row.id, c.key, c.type === 'number' ? (e.target.value === '' ? NaN : e.target.valueAsNumber) : e.target.value)}
                        />
                      </td>
                    )
                  })}
                  {!readOnly && (
                    <td>
                      <button className="mini-action-button" type="button" onClick={() => setRows((list) => list.filter((r) => r.id !== row.id))} aria-label="Delete row"><Trash2 size={12} /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      {!readOnly && (
        <div className="record-actions">
          <button className="button ghost" type="button" onClick={() => setRows((list) => [...list, make()])}><Plus size={15} />Add</button>
          <button className="button ghost" type="button" onClick={() => { setRows(records); setError('') }} disabled={!dirty || saving}>Discard changes</button>
          <button className="button primary" type="button" onClick={() => void save()} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    </div>
  )
}
