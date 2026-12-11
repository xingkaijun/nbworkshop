import type { ScheduleData } from '../types'
import { todayIso } from './date'

// Daily local snapshots: the first time the board opens each day, save a copy of the server data in this browser,
// keeping the latest 7, so there is a way back if something is changed by mistake.
const SNAPSHOT_KEY = 'nbworkshop:board-snapshots'
const SNAPSHOT_LIMIT = 7

export interface DataSnapshot {
  date: string
  savedAt: number
  data: ScheduleData
}

export const listSnapshots = (): DataSnapshot[] => {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is DataSnapshot =>
        item && typeof item === 'object' && typeof item.date === 'string' && item.data?.version === 3,
    )
  } catch {
    return []
  }
}

const writeSnapshots = (list: DataSnapshot[]): void => {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list))
  } catch {
    // A failed snapshot never blocks the main flow (e.g. silently give up when storage is full)
  }
}

const sameData = (a: ScheduleData, b: ScheduleData): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Saves a snapshot automatically on the first open each day; repeat calls on the same day do nothing. */
export const maybeTakeSnapshot = (data: ScheduleData): void => {
  const today = todayIso()
  const list = listSnapshots()
  const latest = list[0]
  if (latest?.date === today) return
  if (latest && sameData(latest.data, data)) {
    // If identical to the latest snapshot, don't store a duplicate, but move its date to today to avoid re-comparing every day.
    writeSnapshots([{ ...latest, date: today, savedAt: Date.now() }, ...list.slice(1)])
    return
  }
  writeSnapshots([{ date: today, savedAt: Date.now(), data }, ...list].slice(0, SNAPSHOT_LIMIT))
}

/** Saves a snapshot manually (e.g. before a big change). Skips if identical to the latest one. Returns whether one was added. */
export const takeSnapshot = (data: ScheduleData): boolean => {
  const list = listSnapshots()
  const latest = list[0]
  if (latest && sameData(latest.data, data)) return false
  writeSnapshots([{ date: todayIso(), savedAt: Date.now(), data }, ...list].slice(0, SNAPSHOT_LIMIT))
  return true
}

/** 登出时清空当前浏览器中保存的看板本地快照。 */
export const clearSnapshots = (): void => {
  try {
    localStorage.removeItem(SNAPSHOT_KEY)
  } catch {
    /* 忽略存储异常 */
  }
}
