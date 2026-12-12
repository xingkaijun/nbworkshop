// The employee's files (résumé, certificates, scans…), stored on the NB Workbench server. Replaces HR2's single
// résumé link and its "Check Server" WebDAV search: the drawer simply lists what is stored for this employee.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, Eye, FileText, Trash2, Upload, X } from 'lucide-react'
import { EMPLOYEE_FILE_EXTENSIONS, MAX_EMPLOYEE_FILE_BYTES } from '@nbw/shared'
import { api, type StoredFileWithUrl } from '../../api'
import { downloadBlob } from '../utils/download'

/** What the file list needs from the server; tests pass their own. */
export interface EmployeeFileService {
  list: (employeeId: string, signal: AbortSignal) => Promise<StoredFileWithUrl[]>
  upload: (employeeId: string, file: File) => Promise<unknown>
  remove: (employeeId: string, fileId: string) => Promise<void>
  download: (file: StoredFileWithUrl) => Promise<void>
}

export const employeeFileService: EmployeeFileService = {
  list: (employeeId, signal) => api.files(employeeId, signal),
  upload: (employeeId, file) => api.uploadFile(employeeId, file),
  remove: (employeeId, fileId) => api.deleteFile(employeeId, fileId),
  download: async (file) => {
    if (!file.url) throw new Error('This file cannot be downloaded.')
    const { blob, filename } = await api.download(file.url, file.name)
    downloadBlob(blob, filename)
  },
}

/** PDFs and photos open in a new tab; the server sends them inline only for these types. */
const PREVIEW_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png'])
const previewUrl = (file: StoredFileWithUrl) => (file.url && PREVIEW_TYPES.has(file.contentType) ? `${file.url}?inline=1` : '')

const ACCEPT = EMPLOYEE_FILE_EXTENSIONS.map((ext) => '.' + ext).join(',')
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.')
const sizeLabel = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const dateLabel = (iso: string) => iso.slice(0, 10)
/** The file name of an HR2 link without HR2's "cv2-<length>-<employee id>-<uuid>-" prefix. */
const linkName = (url: string) => {
  let last = url.split(/[?#]/)[0].split('/').pop() || url
  try { last = decodeURIComponent(last) } catch { /* keep it encoded */ }
  return last.replace(/^cv2-\d+-.+?-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '')
}

interface Props {
  employeeId: string
  service: EmployeeFileService
  /** Upload and delete; otherwise the list is read-only. */
  canEdit: boolean
  /** A résumé link kept from HR2 that points outside NB Workbench (its file was not brought over). */
  legacyLink?: string
  /** Removes the legacy link from the employee. */
  onClearLegacyLink?: () => void
}

export function EmployeeFiles({ employeeId, service, canEdit, legacyLink, onClearLegacyLink }: Props) {
  const [files, setFiles] = useState<StoredFileWithUrl[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [reload, setReload] = useState(0)
  const refresh = useCallback(() => setReload((n) => n + 1), [])

  useEffect(() => {
    const ctrl = new AbortController()
    service.list(employeeId, ctrl.signal).then(
      (list) => { setFiles(list); setError('') },
      (e) => { if (!ctrl.signal.aborted) setError(message(e)) },
    )
    return () => ctrl.abort()
  }, [employeeId, service, reload])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
      refresh()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const upload = (chosen: FileList | null) => {
    const list = Array.from(chosen ?? [])
    if (!list.length) return
    const bad = list.find((f) => !f.size || f.size > MAX_EMPLOYEE_FILE_BYTES)
    if (bad) return setError(`${bad.name}: choose a nonempty file up to 25 MB.`)
    void run(async () => {
      for (const file of list) await service.upload(employeeId, file)
    })
  }

  const remove = (file: StoredFileWithUrl) => {
    if (!window.confirm(`Delete ${file.name}? This cannot be undone.`)) return
    void run(() => service.remove(employeeId, file.id))
  }

  const download = (file: StoredFileWithUrl) => {
    service.download(file).catch((e) => setError(message(e)))
  }

  return (
    <div className="dx-files">
      <div className="softPanel rounded-2xl">
        {files === null && !error && <p className="text-sm text-slate-400 italic">Loading files…</p>}
        {files?.length === 0 && !legacyLink && <p className="text-sm text-slate-400 italic">No files yet.</p>}
        {(files?.length || legacyLink) ? (
          <ul className="dx-file-list" aria-label="Employee files">
            {files?.map((file) => (
              <li key={file.id} className="dx-file">
                <FileText className="dx-file-icon" aria-hidden="true" />
                <div className="dx-file-text">
                  <button type="button" className="dx-file-name" onClick={() => download(file)} title={`Download ${file.name}`}>{file.name}</button>
                  <span className="dx-file-meta">{sizeLabel(file.size)} · {dateLabel(file.createdAt)}</span>
                </div>
                {previewUrl(file) && (
                  <a className="iconGhost" href={previewUrl(file)} target="_blank" rel="noopener noreferrer" aria-label={`Preview ${file.name}`} title={`Preview ${file.name}`}><Eye /></a>
                )}
                <button type="button" className="iconGhost" onClick={() => download(file)} aria-label={`Download ${file.name}`}><Download /></button>
                {canEdit && <button type="button" className="iconGhost danger" onClick={() => remove(file)} disabled={busy} aria-label={`Delete ${file.name}`}><Trash2 /></button>}
              </li>
            ))}
            {legacyLink && (
              <li className="dx-file is-legacy">
                <ExternalLink className="dx-file-icon" aria-hidden="true" />
                <div className="dx-file-text">
                  <a className="dx-file-name" href={legacyLink} target="_blank" rel="noopener noreferrer">{linkName(legacyLink)}</a>
                  <span className="dx-file-meta">Link kept from HR2 · the file is not stored here</span>
                </div>
                {canEdit && onClearLegacyLink && <button type="button" className="iconGhost" onClick={onClearLegacyLink} aria-label="Remove the HR2 link"><X /></button>}
              </li>
            )}
          </ul>
        ) : null}
        {error && <p role="alert" className="dx-file-error">{error}</p>}
        {canEdit && (
          <div className="dx-file-actions">
            <input ref={input} type="file" className="hidden" multiple accept={ACCEPT} aria-label="Choose files to upload"
              onChange={(e) => { upload(e.currentTarget.files); e.currentTarget.value = '' }} />
            <button type="button" className="nbins-button secondary text-sm" disabled={busy} onClick={() => input.current?.click()}>
              <Upload className="w-4 h-4" /> {busy ? 'Working…' : 'Upload files'}
            </button>
            <span className="dx-file-hint">PDF, Word, Excel, PowerPoint, TXT, CSV, JPG or PNG, up to 25 MB each.</span>
          </div>
        )}
      </div>
    </div>
  )
}
