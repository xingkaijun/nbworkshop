import type { TimelineZoom } from '../types'

// UI preferences (zoom etc.) live apart from schedule data, so import/export never touches them.
const UI_PREFS_KEY = 'nbworkshop:board-ui'

export type ShipLayout = 'packed' | 'rows'
export type ProjectSort = 'start' | 'manual'

export interface UiPrefs {
  scheduleZoom: TimelineZoom
  peopleZoom: TimelineZoom
  /** Projects expanded on the schedule board; everything else shows as one summary row. */
  scheduleExpanded: string[]
  /** Start the timeline at last month instead of the first ship. */
  scheduleWindowOnly: boolean
  /** Show ships already delivered and assignments already ended. */
  scheduleShowHistory: boolean
  scheduleShipLayout: ShipLayout
  /** Project order on the schedule board: by first ship start date, or the order set with the drag handles. */
  scheduleProjectSort: ProjectSort
}

const DEFAULTS: UiPrefs = {
  scheduleZoom: 'standard',
  peopleZoom: 'standard',
  scheduleExpanded: [],
  scheduleWindowOnly: true,
  scheduleShowHistory: false,
  scheduleShipLayout: 'packed',
  scheduleProjectSort: 'start',
}

const isZoom = (value: unknown): value is TimelineZoom =>
  value === 'compact' || value === 'standard' || value === 'detail'

export const loadUiPrefs = (): UiPrefs => {
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<UiPrefs>
    return {
      scheduleZoom: isZoom(parsed.scheduleZoom) ? parsed.scheduleZoom : DEFAULTS.scheduleZoom,
      peopleZoom: isZoom(parsed.peopleZoom) ? parsed.peopleZoom : DEFAULTS.peopleZoom,
      scheduleExpanded: Array.isArray(parsed.scheduleExpanded) ? parsed.scheduleExpanded.filter((id): id is string => typeof id === 'string') : DEFAULTS.scheduleExpanded,
      scheduleWindowOnly: typeof parsed.scheduleWindowOnly === 'boolean' ? parsed.scheduleWindowOnly : DEFAULTS.scheduleWindowOnly,
      scheduleShowHistory: typeof parsed.scheduleShowHistory === 'boolean' ? parsed.scheduleShowHistory : DEFAULTS.scheduleShowHistory,
      scheduleShipLayout: parsed.scheduleShipLayout === 'rows' ? 'rows' : 'packed',
      scheduleProjectSort: parsed.scheduleProjectSort === 'manual' ? 'manual' : 'start',
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export const saveUiPrefs = (patch: Partial<UiPrefs>): void => {
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ ...loadUiPrefs(), ...patch }))
  } catch {
    // fall back to defaults if storage is unavailable
  }
}
