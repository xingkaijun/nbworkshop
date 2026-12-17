import { Check, ChevronRight, ClipboardPaste, Pencil, Plus, Trash2, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { isDateOrderValid, isValidIsoDate } from '@nbw/shared'
import { api } from '../api'
import { CopyButton } from '../components/CopyButton'
import { useSession } from '../auth-context'
import { SaveAlerts, SavePill } from '../board/components/SaveStatus'
import { useApp } from '../board/state/AppContext'
import type { Project, Ship } from '../board/types'
import { formatDate, todayIso } from '../board/utils/date'
import { createId } from '../board/utils/id'
import { buildShipImportPlan, parseShipTable, PROJECT_PALETTE, type ShipImportPlan } from '../board/utils/shipImport'

const MILESTONES = [
  ['startDate', 'Start'],
  ['dockInDate', 'Dock in'],
  ['dockOutDate', 'Dock out'],
  ['trialDate', 'Trial'],
  ['deliveryDate', 'Delivery'],
  ['contractDeliveryDate', 'Cont. Deliv.'],
] as const

const optionalDate = (key: (typeof MILESTONES)[number][0]) => key === 'trialDate' || key === 'contractDeliveryDate'

/** Fill colours for milestone dates. Used on screen and in the copied table, so both look the same. */
export const EXPIRED_FILL = '#E5E7EB'
export const THIS_MONTH_FILL = '#FFF2A8'

/** Grey for a date that has passed, yellow for a date later this month, nothing otherwise. */
export function dateFill(date: string | undefined, today: string): string | undefined {
  if (!date) return undefined
  if (date < today) return EXPIRED_FILL
  return date.slice(0, 7) === today.slice(0, 7) ? THIS_MONTH_FILL : undefined
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])
}

// ---------------------------------------------------------------- project dialog

function ProjectDialog({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { data, upsertProject } = useApp()
  const [name, setName] = useState(project?.name ?? '')
  const [color, setColor] = useState(project?.color ?? PROJECT_PALETTE[data.projects.length % PROJECT_PALETTE.length])
  const [active, setActive] = useState(project?.active ?? true)
  const [error, setError] = useState('')
  useEscape(onClose)

  const save = () => {
    const trimmed = name.trim()
    if (!trimmed) return setError('Enter a project name.')
    if (data.projects.some((p) => p.id !== project?.id && p.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      return setError('Another project already has this name.')
    }
    const order = project?.order ?? (data.projects.length ? Math.max(...data.projects.map((p) => p.order)) + 1 : 0)
    upsertProject({ id: project?.id ?? createId('project'), name: trimmed, color, order, active })
    onClose()
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel small-modal" role="dialog" aria-modal="true" aria-labelledby="project-dialog-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Project</span>
            <h2 id="project-dialog-title">{project ? 'Edit project' : 'New project'}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="modal-body form-grid">
          <label className="field field-span-2">
            <span>Name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} autoFocus placeholder="e.g. VLEC" maxLength={200} />
          </label>
          <label className="field">
            <span>Colour</span>
            <input type="color" value={color} onChange={(event) => setColor(event.target.value.toUpperCase())} />
          </label>
          <label className="check-option">
            <input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />
            <span>Show on the board</span>
          </label>
          {error && <div className="form-error field-span-2">{error}</div>}
        </div>
        <footer className="modal-footer">
          <span className="modal-footer-hint">Colour and visibility only change how the board looks.</span>
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>Cancel</button>
            <button className="button primary" type="button" onClick={save}>Save project</button>
          </div>
        </footer>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- ship dialog

function ShipDialog({ ship, projectId, onClose }: { ship?: Ship; projectId?: string; onClose: () => void }) {
  const { data, upsertShip } = useApp()
  const projects = [...data.projects].sort((a, b) => a.order - b.order)
  const [project, setProject] = useState(ship?.projectId ?? projectId ?? projects[0]?.id ?? '')
  const [hull, setHull] = useState(ship?.hullNumber ?? '')
  const [dates, setDates] = useState({
    startDate: ship?.startDate ?? '',
    dockInDate: ship?.dockInDate ?? '',
    dockOutDate: ship?.dockOutDate ?? '',
    trialDate: ship?.trialDate ?? '',
    deliveryDate: ship?.deliveryDate ?? '',
    contractDeliveryDate: ship?.contractDeliveryDate ?? '',
  })
  const [error, setError] = useState('')
  useEscape(onClose)

  const save = () => {
    const hullNumber = hull.trim()
    if (!project) return setError('Create a project first.')
    if (!hullNumber) return setError('Enter the hull number.')
    if (data.ships.some((s) => s.id !== ship?.id && s.hullNumber.trim().toLowerCase() === hullNumber.toLowerCase())) {
      return setError('Another ship already has this hull number.')
    }
    if (!MILESTONES.every(([key]) => optionalDate(key) || isValidIsoDate(dates[key]))) return setError('Enter start, dock in, dock out and delivery dates.')
    if (dates.trialDate && !isValidIsoDate(dates.trialDate)) return setError('The trial date is not a valid date.')
    if (dates.contractDeliveryDate && !isValidIsoDate(dates.contractDeliveryDate)) return setError('The contract delivery date is not a valid date.')
    if (!isDateOrderValid(dates)) return setError('Dates must be in order: start ≤ dock in ≤ dock out ≤ trial ≤ delivery.')
    const order = ship?.order ?? (data.ships.length ? Math.max(...data.ships.map((s) => s.order)) + 1 : 0)
    upsertShip({ id: ship?.id ?? createId('ship'), projectId: project, hullNumber, order, ...dates })
    onClose()
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel small-modal" role="dialog" aria-modal="true" aria-labelledby="ship-dialog-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Ship</span>
            <h2 id="ship-dialog-title">{ship ? `Edit ${ship.hullNumber}` : 'New ship'}</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="modal-body form-grid">
          <label className="field">
            <span>Project</span>
            <select value={project} onChange={(event) => setProject(event.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Hull no.</span>
            <input value={hull} onChange={(event) => setHull(event.target.value)} autoFocus placeholder="e.g. H9101" maxLength={100} />
          </label>
          {MILESTONES.map(([key, label]) => (
            <label className="field" key={key}>
              <span>{label}{optionalDate(key) ? ' (optional)' : ''}</span>
              <input type="date" value={dates[key]} onChange={(event) => setDates({ ...dates, [key]: event.target.value })} />
            </label>
          ))}
          {error && <div className="form-error field-span-2">{error}</div>}
        </div>
        <footer className="modal-footer">
          <span className="modal-footer-hint">Milestones drive the Gantt phases on the board.</span>
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>Cancel</button>
            <button className="button primary" type="button" onClick={save}>Save ship</button>
          </div>
        </footer>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- paste dialog

const EXAMPLE = `Project\tHull no.\tStart\tDock in\tDock out\tDelivery\tTrial
Series A\tH9101\t2027-01-04\t2027-07-01\t2027-10-01\t2028-01-15\t2027-12-01
Series B\tH9201\t2027-03-01\t2027-09-01\t2027-12-01\t2028-04-01\t2028-02-15`

function PasteDialog({ onClose }: { onClose: () => void }) {
  const { data, replaceShips } = useApp()
  const [text, setText] = useState('')
  const [plan, setPlan] = useState<ShipImportPlan | null>(null)
  useEscape(onClose)

  const preview = () => setPlan(buildShipImportPlan(data.ships, data.projects, parseShipTable(text)))
  const apply = () => {
    if (!plan) return
    replaceShips(plan.mergedShips, plan.projectsAfter)
    onClose()
  }
  const nothing = plan && plan.added.length === 0 && plan.updated.length === 0
  const nameOf = (id: string) => plan?.projectsAfter.find((p) => p.id === id)?.name ?? id

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="paste-dialog-title">
        <header className="modal-header">
          <div>
            <span className="board-eyebrow">Bulk entry</span>
            <h2 id="paste-dialog-title">Paste ships from Excel</h2>
          </div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>
        <div className="modal-body form-grid single-column">
          <p className="snapshot-intro">
            Copy rows from Excel and paste them here. Columns: project, hull no., start, dock in, dock out, delivery, trial, cont. deliv.
            (dates as YYYY-MM-DD; trial and cont. deliv. are optional). A header row is optional. Ships are matched by hull no.; existing ships are updated,
            nothing is deleted.
          </p>
          <textarea className="gist-format" rows={8} value={text} onChange={(event) => { setText(event.target.value); setPlan(null) }} placeholder={EXAMPLE} spellCheck={false} />
          {plan && (
            <div className="hr-preview">
              <div className="hr-preview-summary">
                <b>{plan.added.length} to add</b>
                <b>{plan.updated.length} to update</b>
                {plan.newProjects.length > 0 && <b>{plan.newProjects.length} new project{plan.newProjects.length === 1 ? '' : 's'}: {plan.newProjects.join(', ')}</b>}
                {plan.skipped.length > 0 && <b>{plan.skipped.length} skipped</b>}
              </div>
              <ul className="hr-preview-list">
                {plan.added.map((ship) => <li key={ship.id} className="is-added">+ {ship.hullNumber} ({nameOf(ship.projectId)}) {formatDate(ship.startDate)} → {formatDate(ship.deliveryDate)}</li>)}
                {plan.updated.map((ship) => <li key={ship.id}>= {ship.hullNumber} ({nameOf(ship.projectId)}) milestones updated</li>)}
                {plan.skipped.map((item) => <li key={item.line} className="is-deactivated">✕ line {item.line}, {item.hullNumber}: {item.reason}</li>)}
              </ul>
              {nothing && <div className="form-warning"><span>Nothing to import. Check that the columns are in the order above.</span></div>}
            </div>
          )}
        </div>
        <footer className="modal-footer">
          <span className="modal-footer-hint">You can undo an import with Ctrl+Z on the board.</span>
          <div className="modal-actions">
            <button className="button ghost" type="button" onClick={onClose}>Cancel</button>
            <button className="button ghost" type="button" onClick={preview} disabled={!text.trim()}>Preview</button>
            <button className="button primary" type="button" onClick={apply} disabled={!plan || Boolean(nothing)}>Apply import</button>
          </div>
        </footer>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------- copy a project's milestone table

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/**
 * The milestone table of one project as tab-separated text (pastes into Excel as columns) and as an HTML table
 * (pastes into Word or Outlook as a table). Same columns and date format as on the page.
 */
export function milestoneTable(project: Project, ships: Ship[], names: Record<string, string>, today: string = todayIso()): { text: string; html: string } {
  const header = ['Hull no.', 'Ship name', ...MILESTONES.map(([, label]) => label)]
  const rows = ships.map((ship) => [ship.hullNumber, names[ship.id] ?? '', ...MILESTONES.map(([key]) => (ship[key] ? formatDate(ship[key]!) : ''))])
  // One fill per cell (none for the first two columns). Pastes into Word, Outlook and Excel keep the colour.
  const fills = ships.map((ship) => [undefined, undefined, ...MILESTONES.map(([key]) => dateFill(ship[key], today))])
  // Tabs or line breaks inside a cell would split it into several cells in Excel.
  const cell = (value: string) => value.replace(/[\t\r\n]+/g, ' ')
  const text = [header, ...rows].map((row) => row.map(cell).join('\t')).join('\n')
  const td = 'style="border:1px solid #c9d3d1;padding:4px 8px"'
  const html =
    `<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px">` +
    `<caption style="text-align:left;font-weight:bold;padding:4px 0">${escapeHtml(project.name)}</caption>` +
    `<tr>${header.map((h) => `<th ${td} align="left">${escapeHtml(h)}</th>`).join('')}</tr>` +
    rows
      .map((row, r) => `<tr>${row.map((v, c) => { const fill = fills[r][c]; return fill ? `<td bgcolor="${fill}" style="border:1px solid #c9d3d1;padding:4px 8px;background-color:${fill}">${escapeHtml(v)}</td>` : `<td ${td}>${escapeHtml(v)}</td>` }).join('')}</tr>`)
      .join('') +
    `</table>`
  return { text, html }
}

/** Ship Name from each ship's particulars sheet. Loaded once per visit; the sheet is edited on its own page. */
function useShipNames(): [Record<string, string>, Dispatch<SetStateAction<Record<string, string>>>] {
  const [names, setNames] = useState<Record<string, string>>({})
  useEffect(() => {
    const ctrl = new AbortController()
    // Names are extra information: if they cannot be loaded, the table still works without them.
    api.shipNames(ctrl.signal).then(setNames, () => undefined)
    return () => ctrl.abort()
  }, [])
  return [names, setNames]
}

// ---------------------------------------------------------------- page

/** One ship's row while it is being edited in place: ship name, milestones, and contract delivery date. */
function ShipEditRow({
  ship,
  name,
  canEditName,
  setNames,
  onClose,
}: {
  ship: Ship
  name: string
  canEditName: boolean
  setNames: Dispatch<SetStateAction<Record<string, string>>>
  onClose: () => void
}) {
  const { upsertShip } = useApp()
  const [draftName, setDraftName] = useState(name)
  const [dates, setDates] = useState({
    startDate: ship.startDate,
    dockInDate: ship.dockInDate,
    dockOutDate: ship.dockOutDate,
    trialDate: ship.trialDate ?? '',
    deliveryDate: ship.deliveryDate,
    contractDeliveryDate: ship.contractDeliveryDate ?? '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEscape(onClose)

  const save = async () => {
    if (!MILESTONES.every(([key]) => optionalDate(key) || isValidIsoDate(dates[key]))) return setError('Enter start, dock in, dock out and delivery dates.')
    if (dates.trialDate && !isValidIsoDate(dates.trialDate)) return setError('The trial date is not a valid date.')
    if (dates.contractDeliveryDate && !isValidIsoDate(dates.contractDeliveryDate)) return setError('The contract delivery date is not a valid date.')
    if (!isDateOrderValid(dates)) return setError('Dates must be in order: start ≤ dock in ≤ dock out ≤ trial ≤ delivery.')
    const nextName = draftName.trim()
    if (canEditName && nextName !== name) {
      setBusy(true)
      try {
        // The name lives in the particulars sheet. Saving sends the whole sheet's custom items back unchanged.
        const sheet = await api.particulars(ship.id)
        await api.saveParticulars(ship.id, sheet.version, {
          values: { shipName: nextName },
          custom: sheet.custom.map(({ id, label, value }) => ({ id, label, value })),
        })
        setNames((names) => {
          const next = { ...names }
          if (nextName) next[ship.id] = nextName
          else delete next[ship.id]
          return next
        })
      } catch {
        setBusy(false)
        return setError('Could not save the ship name. Nothing was changed. Try again.')
      }
    }
    upsertShip({ ...ship, ...dates })
    onClose()
  }

  return (
    <tr className="ship-edit-row">
      <td><Link className="hull-link" to={`/ships/${encodeURIComponent(ship.id)}`}><strong>{ship.hullNumber}</strong></Link></td>
      <td className="ship-name-cell">
        {canEditName ? (
          <input className="ship-edit-input" value={draftName} onChange={(event) => setDraftName(event.target.value)} aria-label={`Ship name of ${ship.hullNumber}`} maxLength={200} autoFocus />
        ) : (
          <span className="ship-name-cell" title={name || undefined}>{name || '—'}</span>
        )}
      </td>
      {MILESTONES.map(([key, label]) => (
        <td key={key}>
          <input className="ship-edit-input" type="date" value={dates[key]} onChange={(event) => setDates({ ...dates, [key]: event.target.value })} aria-label={`${label} date of ${ship.hullNumber}`} />
        </td>
      ))}
      <td className="ships-row-actions">
        <button className="mini-action-button" type="button" onClick={() => void save()} disabled={busy} aria-label={`Save ${ship.hullNumber}`}><Check size={12} />Save</button>
        <button className="mini-action-button" type="button" onClick={onClose} disabled={busy} aria-label={`Cancel editing ${ship.hullNumber}`}><X size={12} />Cancel</button>
        {error && <div className="form-error" role="alert">{error}</div>}
      </td>
    </tr>
  )
}

type Dialog = { kind: 'project'; project?: Project } | { kind: 'ship'; ship?: Ship; projectId?: string } | { kind: 'paste' } | null

export default function ShipsPage() {
  const { data, save, deleteProject, deleteShip, canUndo, undo } = useApp()
  const [dialog, setDialog] = useState<Dialog>(null)
  const session = useSession()
  const [shipNames, setShipNames] = useShipNames()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(new Set())
  const today = todayIso()
  const projects = useMemo(() => [...data.projects].sort((a, b) => a.order - b.order), [data.projects])
  const shipsOf = (projectId: string) => data.ships.filter((s) => s.projectId === projectId).sort((a, b) => a.startDate.localeCompare(b.startDate) || a.order - b.order)

  // Sort projects: in progress first, completed last.
  // A project is completed when every one of its ships has deliveryDate < today.
  const sortedProjects = useMemo(() => {
    const inProgress: typeof projects = []
    const completed: typeof projects = []
    for (const project of projects) {
      const ships = data.ships.filter((s) => s.projectId === project.id)
      const isDone = ships.length > 0 && ships.every((s) => s.deliveryDate < today)
      if (isDone) completed.push(project)
      else inProgress.push(project)
    }
    return [...inProgress, ...completed]
  }, [projects, data.ships, today])
  
  // 数据加载中或加载失败时禁用写入操作，避免基于空数据误建项目或导入
  const isLoading = save.state === 'loading'
  const isLoadError = save.state === 'load-error'
  const actionsDisabled = isLoading || isLoadError

  const removeProject = (project: Project) => {
    const assignments = data.assignments.filter((a) => a.projectId === project.id).length
    const ships = data.ships.filter((s) => s.projectId === project.id).length
    const detail = [ships && `${ships} ship${ships === 1 ? '' : 's'}`, assignments && `${assignments} assignment${assignments === 1 ? '' : 's'}`].filter(Boolean).join(' and ')
    if (window.confirm(`Delete project ${project.name}${detail ? ` together with its ${detail}` : ''}? You can undo this with the Undo button.`)) deleteProject(project.id)
  }
  const removeShip = (ship: Ship) => {
    if (window.confirm(`Delete ship ${ship.hullNumber}? Assignments stay with the project. You can undo this with the Undo button.`)) deleteShip(ship.id)
  }
  
  const toggleProjectCollapse = (projectId: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }

  return (
    <div className="page ships-page">
      <header className="page-heading">
        <div>
          <span className="board-eyebrow">Ship schedule</span>
          <h1>Ships <em>&amp; milestones</em></h1>
          <p>Use Edit to update ship names and dates. Cont. Deliv. is optional and does not change the Delivery milestone or the Gantt. Click a hull number for ship particulars. Changes save automatically.</p>
        </div>
        <div className="ships-actions">
          <SavePill />
          <button className="button ghost" type="button" onClick={undo} disabled={!canUndo || actionsDisabled}>Undo</button>
          <button className="button ghost" type="button" onClick={() => setDialog({ kind: 'paste' })} disabled={actionsDisabled}><ClipboardPaste size={15} />Paste from Excel</button>
          <button className="button ghost" type="button" onClick={() => setDialog({ kind: 'project' })} disabled={actionsDisabled}><Plus size={15} />Project</button>
          <button className="button primary" type="button" onClick={() => setDialog({ kind: 'ship' })} disabled={actionsDisabled || projects.length === 0} title={!actionsDisabled && projects.length === 0 ? 'Create a project first' : undefined}><Plus size={15} />Ship</button>
        </div>
      </header>

      <SaveAlerts />

      {isLoading ? (
        <div className="nbw-center" role="status">Loading…</div>
      ) : isLoadError ? null : projects.length === 0 ? (
        <div className="empty-state-panel">
          <h2>No projects yet</h2>
          <p>Create a project (for example a ship series), then add its ships. Or paste a whole table from Excel.</p>
          <div className="ships-actions">
            <button className="button primary" type="button" onClick={() => setDialog({ kind: 'project' })}><Plus size={15} />New project</button>
            <button className="button ghost" type="button" onClick={() => setDialog({ kind: 'paste' })}><ClipboardPaste size={15} />Paste from Excel</button>
          </div>
        </div>
      ) : (
        sortedProjects.map((project) => {
          const ships = shipsOf(project.id)
          const table = ships.length ? milestoneTable(project, ships, shipNames, today) : null
          const isCollapsed = collapsedProjects.has(project.id)
          const completed = ships.length > 0 && ships.every((s) => s.deliveryDate < today)
          return (
            <section className={`ships-project ${isCollapsed ? 'is-collapsed' : ''} ${completed ? 'is-completed' : ''}`} key={project.id} style={{ ['--project-color' as string]: project.color }}>
              <header className="ships-project-head" onClick={() => toggleProjectCollapse(project.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && toggleProjectCollapse(project.id)} aria-expanded={!isCollapsed}>
                <ChevronRight className="ships-collapse-icon" size={18} />
                <span className="project-dot" style={{ background: project.color }} />
                <h2>{project.name}</h2>
                <small>{ships.length} {ships.length === 1 ? 'ship' : 'ships'}{project.active ? '' : ' · hidden on the board'}{completed ? ' · completed' : ''}</small>
                <div className="ships-actions" onClick={(e) => e.stopPropagation()}>
                  {table && <CopyButton text={table.text} html={table.html} label={`Copy the ${project.name} milestone table`} withText className="mini-action-button" />}
                  <button className="mini-action-button" type="button" onClick={() => setDialog({ kind: 'ship', projectId: project.id })}><Plus size={12} />Ship</button>
                  <button className="mini-action-button" type="button" onClick={() => setDialog({ kind: 'project', project })}><Pencil size={12} />Edit</button>
                  <button className="mini-action-button" type="button" onClick={() => removeProject(project)} aria-label={`Delete project ${project.name}`}><Trash2 size={12} />Delete</button>
                </div>
              </header>
              {!isCollapsed && (
                <>
                  {ships.length === 0 ? (
                    <div className="table-empty">No ships in this project yet.</div>
                  ) : (
                    <div className="people-table-wrap">
                      <table className="people-table">
                        <thead><tr><th>Hull no.</th><th className="ship-name-column">Ship name</th>{MILESTONES.map(([key, label]) => <th key={key} className="ship-date-column" scope="col" title={key === 'contractDeliveryDate' ? 'Contract delivery date' : undefined}>{label}</th>)}<th aria-label="Actions" /></tr></thead>
                        <tbody>
                          {ships.map((ship) => editingId === ship.id ? (
                            <ShipEditRow key={ship.id} ship={ship} name={shipNames[ship.id] ?? ''} canEditName={session.canEditParticulars} setNames={setShipNames} onClose={() => setEditingId(null)} />
                          ) : (
                            <tr key={ship.id}>
                              <td><Link className="hull-link" to={`/ships/${encodeURIComponent(ship.id)}`} title={`Open ${ship.hullNumber} particulars`}><strong>{ship.hullNumber}</strong><ChevronRight size={13} aria-hidden="true" /></Link></td>
                              <td className={shipNames[ship.id] ? 'ship-name-cell' : 'ship-name-cell is-empty'} title={shipNames[ship.id]}>{shipNames[ship.id] ?? '—'}</td>
                              {MILESTONES.map(([key]) => {
                                const fill = dateFill(ship[key], today)
                                return <td key={key} className="numeric-cell" style={fill ? { background: fill } : undefined}>{ship[key] ? formatDate(ship[key]!) : '\u2014'}</td>
                              })}
                              <td className="ships-row-actions">
                                <button className="mini-action-button" type="button" onClick={() => setEditingId(ship.id)} aria-label={`Edit ${ship.hullNumber}`}><Pencil size={12} />Edit</button>
                                <button className="mini-action-button" type="button" onClick={() => removeShip(ship)} aria-label={`Delete ${ship.hullNumber}`}><Trash2 size={12} />Delete</button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </section>
          )
        })
      )}

      {dialog?.kind === 'project' && <ProjectDialog project={dialog.project} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'ship' && <ShipDialog ship={dialog.ship} projectId={dialog.projectId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'paste' && <PasteDialog onClose={() => setDialog(null)} />}
    </div>
  )
}
