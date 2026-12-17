import { isDateOrderValid, isValidIsoDate } from '@nbw/shared'
import { createId } from './id'
import type { Project, Ship } from '../types'

/** One line of pasted ship data. Dates are normalised to YYYY-MM-DD where possible. */
export interface ShipRecord {
  project: string
  hullNumber: string
  startDate: string
  dockInDate: string
  dockOutDate: string
  deliveryDate: string
  /** Optional sea trial date; '' when the column is absent or empty. */
  trialDate?: string
  /** Optional contractual delivery baseline. */
  contractDeliveryDate?: string
}

/** Colours used for projects created by an import. */
export const PROJECT_PALETTE = ['#2A78D6', '#EB6834', '#1BAF7A', '#EDA100', '#E87BA4', '#4A3AA7', '#0E9AA7', '#C05780']

const HEADER_WORDS: Record<keyof ShipRecord, string[]> = {
  project: ['project', 'projectname', '项目'],
  hullNumber: ['hull', 'hullno', 'hullnumber', 'hull no.', '船号', '船体号'],
  startDate: ['start', 'startdate', 'steelcut', '开工', '开工日期'],
  dockInDate: ['dockin', 'dockindate', '进坞', '进坞日期'],
  dockOutDate: ['dockout', 'dockoutdate', '出坞', '出坞日期'],
  deliveryDate: ['delivery', 'deliverydate', '交船', '交船日期'],
  trialDate: ['trial', 'trialdate', 'seatrial', '试航', '试航日期'],
  contractDeliveryDate: ['cont. deliv.', 'contract delivery', 'contract delivery date', '合同交船', '合同交船日期'],
}
const COLUMN_ORDER: Array<keyof ShipRecord> = ['project', 'hullNumber', 'startDate', 'dockInDate', 'dockOutDate', 'deliveryDate', 'trialDate', 'contractDeliveryDate']

const clean = (value: string) => value.toLowerCase().replace(/[\s_\-.]/g, '')

/** Accepts 2026-01-31, 2026/1/31, 2026.1.31 and 31/01/2026 style is NOT guessed (ambiguous), so it is left as typed and flagged later. */
export const normalizeDate = (value: string): string => {
  const text = value.trim()
  const match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text)
  if (!match) return text
  return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`
}

const splitLine = (line: string, delimiter: string): string[] => {
  if (delimiter === '\t') return line.split('\t').map((cell) => cell.trim())
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else if (ch === '"') quoted = false
      else current += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      cells.push(current.trim())
      current = ''
    } else current += ch
  }
  cells.push(current.trim())
  return cells
}

/**
 * Parses text pasted from Excel (tab separated) or a CSV file. With a header row, columns are found by name
 * (English or Chinese); without one, the order is: project, hull no., start, dock in, dock out, delivery, trial and contract delivery (last two optional).
 */
export const parseShipTable = (text: string): ShipRecord[] => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (lines.length === 0) return []
  const delimiter = lines[0].includes('\t') ? '\t' : ','
  const rows = lines.map((line) => splitLine(line, delimiter))

  let mapping = COLUMN_ORDER.map((_, index) => index)
  const header = rows[0].map(clean)
  const found = COLUMN_ORDER.map((key) => header.findIndex((cell) => HEADER_WORDS[key].some((word) => clean(word) === cell)))
  let body = rows
  if (found.filter((index) => index >= 0).length >= 3) {
    mapping = found
    body = rows.slice(1)
  }
  return body.map((row) => {
    const at = (key: keyof ShipRecord) => {
      const index = mapping[COLUMN_ORDER.indexOf(key)]
      return index >= 0 ? (row[index] ?? '').trim() : ''
    }
    return {
      project: at('project'),
      hullNumber: at('hullNumber'),
      startDate: normalizeDate(at('startDate')),
      dockInDate: normalizeDate(at('dockInDate')),
      dockOutDate: normalizeDate(at('dockOutDate')),
      deliveryDate: normalizeDate(at('deliveryDate')),
      trialDate: normalizeDate(at('trialDate')),
      ...(at('contractDeliveryDate') ? { contractDeliveryDate: normalizeDate(at('contractDeliveryDate')) } : {}),
    }
  })
}

export interface ShipImportPlan {
  added: Ship[]
  /** Existing ships (matched by hull no.) whose project or milestones change. */
  updated: Ship[]
  skipped: Array<{ line: number; hullNumber: string; reason: string }>
  mergedShips: Ship[]
  projectsAfter: Project[]
  /** Names of projects the import creates. */
  newProjects: string[]
}

/** Matches records to existing ships by hull no. (case-insensitive) and to projects by name. Nothing is deleted. */
export const buildShipImportPlan = (existingShips: Ship[], existingProjects: Project[], records: ShipRecord[]): ShipImportPlan => {
  const projectsAfter = [...existingProjects]
  const newProjects: string[] = []
  const ensureProject = (name: string): Project => {
    const key = name.trim().toLowerCase()
    const found = projectsAfter.find((project) => project.name.trim().toLowerCase() === key)
    if (found) return found
    const project: Project = {
      id: createId('project'),
      name: name.trim(),
      color: PROJECT_PALETTE[projectsAfter.length % PROJECT_PALETTE.length],
      order: projectsAfter.length ? Math.max(...projectsAfter.map((item) => item.order)) + 1 : 0,
      active: true,
    }
    projectsAfter.push(project)
    newProjects.push(project.name)
    return project
  }

  const byHull = new Map(existingShips.map((ship) => [ship.hullNumber.trim().toLowerCase(), ship]))
  const seenHulls = new Set<string>()
  const added: Ship[] = []
  const updated: Ship[] = []
  const skipped: ShipImportPlan['skipped'] = []
  const replacements = new Map<string, Ship>()
  let nextOrder = existingShips.length ? Math.max(...existingShips.map((ship) => ship.order)) + 1 : 0

  records.forEach((record, index) => {
    const line = index + 1
    const hullNumber = record.hullNumber.trim()
    const projectName = record.project.trim()
    const skip = (reason: string) => skipped.push({ line, hullNumber: hullNumber || '(no hull no.)', reason })
    if (!hullNumber) return skip('No hull no.')
    // 预览阶段提前拦截超长船号与项目名，与后端校验上限保持一致
    if (hullNumber.length > 100) return skip('Hull no. is too long (100 characters max)')
    if (projectName.length > 200) return skip('Project name is too long (200 characters max)')
    if (seenHulls.has(hullNumber.toLowerCase())) return skip('Hull no. appears twice in the pasted data')
    const { startDate, dockInDate, dockOutDate, deliveryDate, trialDate, contractDeliveryDate } = record
    if (![startDate, dockInDate, dockOutDate, deliveryDate].every((value) => isValidIsoDate(value))) {
      return skip('A milestone date is missing or not a valid YYYY-MM-DD date')
    }
    if (trialDate && !isValidIsoDate(trialDate)) return skip('The trial date is not a valid YYYY-MM-DD date')
    if (contractDeliveryDate && !isValidIsoDate(contractDeliveryDate)) return skip('The contract delivery date is not a valid YYYY-MM-DD date')
    if (!isDateOrderValid({ startDate, dockInDate, dockOutDate, trialDate, deliveryDate })) {
      return skip('Dates must be in order: start ≤ dock in ≤ dock out ≤ trial ≤ delivery')
    }
    const existing = byHull.get(hullNumber.toLowerCase())
    if (!projectName && !existing) return skip('No project, and no existing ship with this hull no. to take it from')
    seenHulls.add(hullNumber.toLowerCase())
    const projectId = projectName ? ensureProject(projectName).id : existing!.projectId
    // Missing/empty optional columns keep dates the ship already has.
    const dates = { startDate, dockInDate, dockOutDate, deliveryDate, trialDate: trialDate || existing?.trialDate || '', contractDeliveryDate: contractDeliveryDate || existing?.contractDeliveryDate || '' }
    if (existing) {
      const changed =
        existing.projectId !== projectId ||
        existing.hullNumber !== hullNumber ||
        (Object.keys(dates) as Array<keyof typeof dates>).some((key) => (existing[key] ?? '') !== dates[key])
      if (changed) {
        const next: Ship = { ...existing, projectId, hullNumber, ...dates }
        replacements.set(existing.id, next)
        updated.push(next)
      }
      return
    }
    const ship: Ship = { id: createId('ship'), projectId, hullNumber, order: nextOrder, ...dates }
    nextOrder += 1
    added.push(ship)
  })

  const mergedShips = existingShips.map((ship) => replacements.get(ship.id) ?? ship).concat(added)
  return { added, updated, skipped, mergedShips, projectsAfter, newProjects }
}
