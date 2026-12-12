import { AlertTriangle, ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useBlocker, useParams } from 'react-router-dom'
import {
  isValidImoNumber,
  PARTICULAR_SECTIONS,
  scopeOf,
  sectionsFor,
  type ParticularItem,
  type ParticularScope,
  type ParticularSection,
  type ParticularsInput,
  type ParticularStamp,
  type ShipParticulars,
} from '@nbw/shared'
import { api } from '../api'
import { useSession } from '../auth-context'
import { useApp } from '../board/state/AppContext'
import { formatDate } from '../board/utils/date'
import { createId } from '../board/utils/id'
import { CopyButton } from '../components/CopyButton'

const MILESTONES = [
  ['startDate', 'Start'],
  ['dockInDate', 'Dock in'],
  ['dockOutDate', 'Dock out'],
  ['trialDate', 'Trial'],
  ['deliveryDate', 'Delivery'],
] as const

type Draft = ParticularsInput

const toDraft = (p: ShipParticulars, scope: ParticularScope): Draft => ({
  values: Object.fromEntries(sectionsFor(scope).flatMap((s) => s.items.map((i) => [i.key, p.fields[i.key]?.value ?? '']))),
  custom: p.custom.map(({ id, label, value }) => ({ id, label, value })),
})
const sameDraft = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b)

/** The text an item's copy button puts on the clipboard: the value, with its unit. */
const copyValue = (item: ParticularItem, value: string) => (value && item.unit ? `${value} ${item.unit}` : value)

const latest = (sheet: ShipParticulars | null): ParticularStamp | undefined =>
  sheet ? [...Object.values(sheet.fields), ...sheet.custom].reduce<ParticularStamp | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined) : undefined

/**
 * Load, edit and save one particulars record: a ship's own sheet, or the fleet-wide record shared by
 * every ship. Saving sends the whole record with its version; the server stamps the items that changed.
 */
function useSheet(scope: ParticularScope, id: string | undefined) {
  const sheetKey = `${scope}:${id ?? ''}`
  const [loadedKey, setLoadedKey] = useState(sheetKey)
  const [sheet, setSheet] = useState<ShipParticulars | null>(null)
  const [loadError, setLoadError] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [attempt, setAttempt] = useState(0)

  // 当切换船舶或范围时同步清空旧状态，同一艘船点击 Retry（仅 attempt 递增）时不清空
  if (loadedKey !== sheetKey) {
    setLoadedKey(sheetKey)
    setSheet(null)
    setDraft(null)
    setError('')
    setNotice('')
    setLoadError('')
  }

  useEffect(() => {
    if (!id) return
    const ctrl = new AbortController()
    const load = scope === 'fleet' ? api.fleetParticulars(ctrl.signal) : api.particulars(id, ctrl.signal)
    load
      .then((p) => {
        if (ctrl.signal.aborted) return
        setSheet(p)
        setLoadError('')
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setLoadError(e instanceof Error ? e.message : 'Could not load the particulars.')
      })
    return () => ctrl.abort()
  }, [scope, id, attempt])

  const editing = draft !== null
  const dirty = editing && sheet !== null && !sameDraft(draft, toDraft(sheet, scope))

  const start = () => {
    if (!sheet) return
    setDraft(toDraft(sheet, scope))
    setError('')
    setNotice('')
  }
  const cancel = () => {
    if (dirty && !window.confirm('Discard your changes?')) return
    setDraft(null)
    setError('')
  }
  const submit = useCallback(async () => {
    if (!sheet || !draft || !id) return
    if (draft.custom.some((c) => !c.label.trim())) return setError('Every added item needs a name.')
    setSaving(true)
    setError('')
    try {
      const saved = scope === 'fleet' ? await api.saveFleetParticulars(sheet.version, draft) : await api.saveParticulars(id, sheet.version, draft)
      setSheet(saved)
      setDraft(null)
      setNotice(saved.version === sheet.version ? 'Nothing changed.' : scope === 'fleet' ? 'Saved for all ships.' : 'Saved. Changed items show the new time and your name.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.')
    } finally {
      setSaving(false)
    }
  }, [sheet, draft, id, scope])

  return { sheet, loadError, draft, setDraft, editing, dirty, saving, error, notice, start, cancel, submit, retry: () => setAttempt((n) => n + 1) }
}

function Stamp({ stamp }: { stamp?: ParticularStamp }) {
  if (!stamp) return <span className="particular-stamp is-empty">Not recorded</span>
  const at = new Date(stamp.updatedAt)
  return (
    <span className="particular-stamp" title={`Last changed ${at.toLocaleString('en-GB', { hour12: false })} by ${stamp.updatedByName}`}>
      <time dateTime={stamp.updatedAt}>{at.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</time>
      <span>{stamp.updatedByName}</span>
    </span>
  )
}

function ValueInput({ item, value, onChange }: { item: ParticularItem; value: string; onChange: (v: string) => void }) {
  const common = { 'aria-label': item.label, value, placeholder: item.placeholder ?? '', onChange: (e: { target: { value: string } }) => onChange(e.target.value), maxLength: 2000 }
  if (item.type === 'textarea') return <textarea rows={2} {...common} />
  return (
    <span className="particular-input-wrap">
      <input type={item.type === 'date' ? 'date' : 'text'} inputMode={item.type === 'number' ? 'decimal' : item.type === 'imo' ? 'numeric' : undefined} {...common} />
      {item.unit && <em>{item.unit}</em>}
    </span>
  )
}

/** One section card. In edit mode it shows inputs bound to `draft`; otherwise values, stamps and copy buttons. */
function SectionCard({
  section,
  sheet,
  draft,
  onDraft,
  actions,
  children,
}: {
  section: ParticularSection
  sheet: ShipParticulars
  draft: Draft | null
  onDraft: (d: Draft) => void
  actions?: ReactNode
  children?: ReactNode
}) {
  const editing = draft !== null
  const fleet = scopeOf(section) === 'fleet'
  return (
    <section className={`ships-project particulars-section${fleet ? ' is-fleet' : ''}${editing ? ' is-editing' : ''}`} aria-labelledby={`sec-${section.id}`}>
      <header className="ships-project-head">
        <h2 id={`sec-${section.id}`}>{section.title}</h2>
        <small>{section.items.filter((i) => sheet.fields[i.key]?.value).length}/{section.items.length}</small>
        {section.note && <em className="particulars-section-note">{section.note}</em>}
        {actions && <div className="ships-actions">{actions}</div>}
      </header>
      {children}
      <dl className="particulars-list">
        {section.items.map((item) => {
          const stored = sheet.fields[item.key]
          const value = stored?.value ?? ''
          const shown = editing ? (draft.values[item.key] ?? '') : value
          return (
            <div key={item.key} className={`particular-row${!editing && !value ? ' is-empty' : ''}`}>
              <dt>{item.label}</dt>
              <dd>
                {editing ? (
                  <ValueInput item={item} value={shown} onChange={(v) => onDraft({ ...draft, values: { ...draft.values, [item.key]: v } })} />
                ) : (
                  <span className="particular-value">{value ? <>{value}{item.unit && <em>{item.unit}</em>}</> : '—'}</span>
                )}
                {item.type === 'imo' && shown && !isValidImoNumber(shown) && (
                  <span className="particular-warning"><AlertTriangle size={11} aria-hidden="true" />Check this number: the IMO check digit does not match</span>
                )}
                <Stamp stamp={stored} />
              </dd>
              {!editing && <CopyButton text={copyValue(item, value)} label={`Copy ${item.label}`} />}
            </div>
          )
        })}
      </dl>
    </section>
  )
}

/** One ship's registration sheet: opened from its hull number on the Ships page or the board. */
export default function ShipParticularsPage() {
  const { shipId = '' } = useParams()
  const session = useSession()
  const { data, save } = useApp()
  const canEdit = session.canEditParticulars
  const ship = data.ships.find((s) => s.id === shipId)
  const project = ship ? data.projects.find((p) => p.id === ship.projectId) : undefined

  const own = useSheet('ship', ship?.id)
  const fleet = useSheet('fleet', ship ? 'fleet' : undefined)
  const dirty = own.dirty || fleet.dirty

  const blocker = useBlocker(dirty)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm('You have unsaved changes on this sheet. Leave without saving?')) blocker.proceed()
    else blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const allText = useMemo(() => {
    if (!own.sheet || !ship) return ''
    const lines = [`Hull No.: ${ship.hullNumber}`, ...(project ? [`Project: ${project.name}`] : [])]
    for (const [key, label] of MILESTONES) lines.push(`${label}: ${ship[key] ?? ''}`)
    for (const section of PARTICULAR_SECTIONS) {
      const source = scopeOf(section) === 'fleet' ? fleet.sheet : own.sheet
      if (!source) continue
      const rows = section.items.filter((i) => source.fields[i.key]?.value).map((i) => `${i.label}: ${copyValue(i, source.fields[i.key].value)}`)
      if (rows.length) lines.push('', section.title, ...rows)
    }
    const custom = own.sheet.custom.filter((c) => c.value)
    if (custom.length) lines.push('', 'Other items', ...custom.map((c) => `${c.label}: ${c.value}`))
    return lines.join('\n')
  }, [own.sheet, fleet.sheet, ship, project])

  if (save.state === 'loading') return <div className="nbw-center" role="status">Loading…</div>
  if (!ship) {
    return (
      <div className="page particulars-page">
        <div className="empty-state-panel">
          <h2>Ship not found</h2>
          <p>It may have been deleted, or the link is out of date.</p>
          <Link className="button primary" to="/ships">Back to ships</Link>
        </div>
      </div>
    )
  }

  const shipSections = sectionsFor('ship')
  const fleetSections = sectionsFor('fleet')
  const filledOf = (sheet: ShipParticulars | null, sections: ParticularSection[]) =>
    sheet ? sections.reduce((n, s) => n + s.items.filter((i) => sheet.fields[i.key]?.value).length, 0) : 0
  const filled = filledOf(own.sheet, shipSections)
  const total = shipSections.reduce((n, s) => n + s.items.length, 0)
  const lastStamp = latest(own.sheet)
  const shipName = own.sheet?.fields.shipName?.value
  const busy = own.editing || fleet.editing
  const messages = [own, fleet].flatMap((s) => [
    s.loadError && { kind: 'error', text: s.loadError, retry: s.retry },
    s.error && { kind: 'error', text: s.error },
    !s.editing && s.notice && { kind: 'notice', text: s.notice },
  ]).filter(Boolean) as Array<{ kind: string; text: string; retry?: () => void }>

  return (
    <div className="page particulars-page" style={{ ['--project-color' as string]: project?.color ?? 'var(--pr-accent)' }}>
      <Link className="particulars-back" to="/ships"><ArrowLeft size={14} aria-hidden="true" />Ships</Link>
      <header className="page-heading">
        <div>
          <span className="board-eyebrow"><span className="project-dot" style={{ background: project?.color }} />{project?.name ?? 'Ship'} · ship particulars</span>
          <h1>{ship.hullNumber}{shipName ? <> <em>{shipName}</em></> : null}</h1>
          <p>
            {filled} of {total} ship items recorded
            {lastStamp ? ` · last changed ${new Date(lastStamp.updatedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} by ${lastStamp.updatedByName}` : ''}
            {canEdit ? '' : ' · view only'}
          </p>
        </div>
        <div className="ships-actions">
          {!busy && <CopyButton text={allText} label="Copy the whole sheet" withText className="button ghost" />}
          {canEdit && !own.editing && !fleet.editing && <button className="button primary" type="button" onClick={own.start} disabled={!own.sheet}><Pencil size={15} />Edit</button>}
          {own.editing && (
            <>
              <button className="button ghost" type="button" onClick={own.cancel} disabled={own.saving}>Cancel</button>
              <button className="button primary" type="button" onClick={() => void own.submit()} disabled={own.saving || !own.dirty}>{own.saving ? 'Saving…' : 'Save'}</button>
            </>
          )}
        </div>
      </header>

      {messages.map((m, i) => (
        <div key={i} className={`board-alert${m.kind === 'error' ? ' is-error' : ''}`} role={m.kind === 'error' ? 'alert' : 'status'}>
          <span>{m.text}</span>
          {m.retry && <button className="button primary" type="button" onClick={m.retry}>Retry</button>}
        </div>
      ))}

      <section className="particulars-milestones" aria-label="Build milestones">
        {MILESTONES.map(([key, label]) => (
          <div key={key} className="particulars-milestone">
            <span>{label}</span>
            <strong>{ship[key] ? formatDate(ship[key]!) : '\u2014'}</strong>
            <CopyButton text={ship[key] ?? ''} label={`Copy ${label.toLowerCase()} date`} />
          </div>
        ))}
        <p className="particulars-milestone-note">Milestones are edited on the <Link to="/ships">Ships</Link> page.</p>
      </section>

      {own.sheet && (
        <div className="particulars-grid">
          {/* Left: this ship's own items. Right: the record shared by all ships, then this ship's extra items. */}
          <div className="particulars-column">
          {shipSections.map((section) => (
            <SectionCard key={section.id} section={section} sheet={own.sheet!} draft={own.draft} onDraft={own.setDraft} />
          ))}
          </div>
          <div className="particulars-column">

          {fleet.sheet &&
            fleetSections.map((section) => (
              <SectionCard
                key={section.id}
                section={section}
                sheet={fleet.sheet!}
                draft={fleet.draft}
                onDraft={fleet.setDraft}
                actions={
                  !canEdit ? null : fleet.editing ? (
                    <>
                      <button className="mini-action-button" type="button" onClick={fleet.cancel} disabled={fleet.saving}>Cancel</button>
                      <button className="mini-action-button is-primary" type="button" onClick={() => void fleet.submit()} disabled={fleet.saving || !fleet.dirty}>{fleet.saving ? 'Saving…' : 'Save for all ships'}</button>
                    </>
                  ) : (
                    <button className="mini-action-button" type="button" onClick={fleet.start} disabled={own.editing}><Pencil size={12} />Edit</button>
                  )
                }
              >
                {fleet.editing && <p className="particulars-fleet-warning"><AlertTriangle size={13} aria-hidden="true" />Changes here apply to every ship.</p>}
              </SectionCard>
            ))}

          <section className="ships-project particulars-section" aria-labelledby="sec-custom">
            <header className="ships-project-head">
              <h2 id="sec-custom">Other items</h2>
              <small>this ship only</small>
              {own.draft && (
                <div className="ships-actions">
                  <button className="mini-action-button" type="button" onClick={() => own.setDraft({ ...own.draft!, custom: [...own.draft!.custom, { id: createId('item'), label: '', value: '' }] })}><Plus size={12} />Item</button>
                </div>
              )}
            </header>
            <dl className="particulars-list">
              {(own.draft ? own.draft.custom : own.sheet.custom).length === 0 && <div className="table-empty">{own.draft ? 'Add items that are not in the template above.' : 'No other items.'}</div>}
              {own.draft
                ? own.draft.custom.map((c, index) => {
                    const draft = own.draft!
                    return (
                      <div key={c.id} className="particular-row is-custom-edit">
                        <dt>
                          <input aria-label={`Item ${index + 1} name`} value={c.label} placeholder="Item name" maxLength={200}
                            onChange={(e) => own.setDraft({ ...draft, custom: draft.custom.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)) })} />
                        </dt>
                        <dd>
                          <span className="particular-input-wrap">
                            <input aria-label={`${c.label || `Item ${index + 1}`} value`} value={c.value} maxLength={2000}
                              onChange={(e) => own.setDraft({ ...draft, custom: draft.custom.map((x) => (x.id === c.id ? { ...x, value: e.target.value } : x)) })} />
                          </span>
                          <Stamp stamp={own.sheet!.custom.find((x) => x.id === c.id)} />
                        </dd>
                        <button className="copy-button" type="button" aria-label={`Remove ${c.label || 'item'}`} title="Remove"
                          onClick={() => own.setDraft({ ...draft, custom: draft.custom.filter((x) => x.id !== c.id) })}><Trash2 size={13} /></button>
                      </div>
                    )
                  })
                : own.sheet.custom.map((c) => (
                    <div key={c.id} className={`particular-row${c.value ? '' : ' is-empty'}`}>
                      <dt>{c.label}</dt>
                      <dd>
                        <span className="particular-value">{c.value || '—'}</span>
                        <Stamp stamp={c} />
                      </dd>
                      <CopyButton text={c.value} label={`Copy ${c.label}`} />
                    </div>
                  ))}
            </dl>
          </section>
          </div>
        </div>
      )}
      {!own.sheet && !own.loadError && <p role="status">Loading the sheet…</p>}
    </div>
  )
}
