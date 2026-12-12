import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { emptySchedule, mergeBoards, parseBoardFile, sameBoard, validateSchedule, type BoardConflict, type EmployeeRow, type LegacyBoardResult } from '@nbw/shared'
import { api, ApiError } from '../../api'
import type { AppData, Assignment, Project, ScheduleData, Ship } from '../types'
import { peopleFromEmployees } from '../utils/people'
import { maybeTakeSnapshot } from '../utils/snapshots'

const HISTORY_LIMIT = 50
/** Quiet period after the last edit before the board is saved to the server. */
const SAVE_DELAY_MS = 1200

type Action =
  | { type: 'replace-ships'; ships: Ship[]; projects?: Project[]; recordHistory?: boolean }
  | { type: 'set-project-active'; projectId: string; active: boolean }
  | { type: 'set-all-projects-active'; active: boolean }
  | { type: 'reorder-projects'; projectIds: string[] }
  | { type: 'upsert-project'; project: Project }
  | { type: 'delete-project'; projectId: string }
  | { type: 'upsert-ship'; ship: Ship }
  | { type: 'delete-ship'; shipId: string }
  | { type: 'upsert-assignment'; assignment: Assignment }
  | { type: 'delete-assignment'; assignmentId: string }
  | { type: 'replace'; data: ScheduleData; recordHistory?: boolean }

const upsertById = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some((existing) => existing.id === item.id) ? list.map((existing) => (existing.id === item.id ? item : existing)) : [...list, item]

const reducer = (state: ScheduleData, action: Action): ScheduleData => {
  switch (action.type) {
    case 'replace-ships':
      return { ...state, ships: action.ships, projects: action.projects ?? state.projects }
    case 'set-project-active':
      // Showing/hiding a project is a board-level visibility toggle (project.active).
      return {
        ...state,
        projects: state.projects.map((project) => (project.id === action.projectId ? { ...project, active: action.active } : project)),
      }
    case 'set-all-projects-active':
      return { ...state, projects: state.projects.map((project) => ({ ...project, active: action.active })) }
    case 'reorder-projects': {
      // Manual project order from the drag handles: rewrite project.order to match the given id list.
      const rank = new Map(action.projectIds.map((id, index) => [id, index]))
      return {
        ...state,
        projects: state.projects.map((project) => ({ ...project, order: rank.get(project.id) ?? action.projectIds.length + project.order })),
      }
    }
    case 'upsert-project':
      return { ...state, projects: upsertById(state.projects, action.project) }
    case 'delete-project':
      // A project takes its ships and assignments with it.
      return {
        ...state,
        projects: state.projects.filter((project) => project.id !== action.projectId),
        ships: state.ships.filter((ship) => ship.projectId !== action.projectId),
        assignments: state.assignments.filter((assignment) => assignment.projectId !== action.projectId),
      }
    case 'upsert-ship':
      return { ...state, ships: upsertById(state.ships, action.ship) }
    case 'delete-ship':
      return { ...state, ships: state.ships.filter((ship) => ship.id !== action.shipId) }
    case 'upsert-assignment':
      return { ...state, assignments: upsertById(state.assignments, action.assignment) }
    case 'delete-assignment':
      return { ...state, assignments: state.assignments.filter((assignment) => assignment.id !== action.assignmentId) }
    case 'replace':
      return action.data
  }
}

// Undo/redo: every change goes onto an in-memory history stack (last 50 steps), cleared on page reload.
interface HistoryState {
  present: ScheduleData
  past: ScheduleData[]
  future: ScheduleData[]
}

/**
 * Someone else's saved changes (`base` → `theirs`) are applied to every board in the history, so undo never brings
 * back a board without them (which the next save would then undo on the server). Rows this tab changed are kept;
 * for the current board, `prefer` decides rows both sides changed.
 */
type RebaseAction = { type: 'rebase'; base: ScheduleData; theirs: ScheduleData; prefer: 'mine' | 'theirs' }
type HistoryAction = Action | RebaseAction | { type: 'undo' } | { type: 'redo' }

const rebase = (state: ScheduleData, base: ScheduleData, theirs: ScheduleData, prefer: 'mine' | 'theirs') =>
  state === base ? theirs : mergeBoards(base, state, theirs, prefer).merged

const historyReducer = (state: HistoryState, action: HistoryAction): HistoryState => {
  if (action.type === 'rebase') {
    const { base, theirs, prefer } = action
    return {
      present: rebase(state.present, base, theirs, prefer),
      past: state.past.map((entry) => rebase(entry, base, theirs, 'mine')),
      future: state.future.map((entry) => rebase(entry, base, theirs, 'mine')),
    }
  }
  if (action.type === 'undo') {
    const previous = state.past[state.past.length - 1]
    if (!previous) return state
    return { present: previous, past: state.past.slice(0, -1), future: [state.present, ...state.future].slice(0, HISTORY_LIMIT) }
  }
  if (action.type === 'redo') {
    const next = state.future[0]
    if (!next) return state
    return { present: next, past: [...state.past, state.present].slice(-HISTORY_LIMIT), future: state.future.slice(1) }
  }
  const present = reducer(state.present, action)
  if ('recordHistory' in action && action.recordHistory === false) return { ...state, present }
  return { present, past: [...state.past, state.present].slice(-HISTORY_LIMIT), future: [] }
}

/** A conflicting row as the banner shows it. */
export interface ConflictRow extends BoardConflict {
  label: string
}

/** "Ship H9101", "Zhang San on VLEC (2026-01-10 to 2026-03-10)", … from whichever board still has the row. */
const labelConflicts = (conflicts: BoardConflict[], boards: ScheduleData[], names: Map<string, string>): ConflictRow[] => {
  const find = <T extends { id: string }>(pick: (b: ScheduleData) => T[], id: string) => boards.map((b) => pick(b).find((r) => r.id === id)).find(Boolean)
  const projectName = (id: string) => find((b) => b.projects, id)?.name ?? id
  return conflicts.map((c) => {
    let label = c.id
    if (c.kind === 'project') label = `Project ${projectName(c.id)}`
    if (c.kind === 'ship') {
      const ship = find((b) => b.ships, c.id)
      label = ship ? `Ship ${ship.hullNumber}` : 'A ship'
    }
    if (c.kind === 'assignment') {
      const a = find((b) => b.assignments, c.id)
      label = a ? `${names.get(a.personId) ?? 'Someone'} on ${projectName(a.projectId)} (${a.startDate} to ${a.endDate})` : 'An assignment'
    }
    if (c.reason === 'missing-project') label += ' (its project was deleted)'
    return { ...c, label }
  })
}

export type SaveState = 'loading' | 'load-error' | 'saved' | 'pending' | 'saving' | 'conflict' | 'error'

export interface SaveStatus {
  state: SaveState
  message: string
  savedAt: Date | null
}

interface AppContextValue {
  data: AppData
  save: SaveStatus
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  replaceShips: (ships: Ship[], projects?: Project[], options?: { recordHistory?: boolean }) => void
  setProjectActive: (projectId: string, active: boolean) => void
  setAllProjectsActive: (active: boolean) => void
  reorderProjects: (projectIds: string[]) => void
  upsertProject: (project: Project) => void
  deleteProject: (projectId: string) => void
  upsertShip: (ship: Ship) => void
  deleteShip: (shipId: string) => void
  upsertAssignment: (assignment: Assignment) => void
  deleteAssignment: (assignmentId: string) => void
  /** Replaces the board with a JSON backup (current format, or the old standalone board's format). */
  importData: (value: unknown) => LegacyBoardResult
  exportData: () => string
  /** Saves now instead of waiting for the quiet period. */
  saveNow: () => void
  /** Retries loading after a failed first load. */
  reload: () => void
  /** Rows both this tab and someone else changed; set while save.state is 'conflict'. */
  conflicts: ConflictRow[]
  /** Resolves a save conflict for the conflicting rows only: take the server's rows, or keep this tab's. Every other change from both sides is kept. */
  resolveConflict: (choice: 'server' | 'mine') => void
}

const AppContext = createContext<AppContextValue | null>(null)

interface Revision {
  data: ScheduleData
  tag: string
}

export const BoardProvider = ({ employees, children }: { employees: EmployeeRow[]; children: ReactNode }) => {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => ({ present: emptySchedule(), past: [], future: [] }))
  const present = history.present
  const [save, setSave] = useState<SaveStatus>({ state: 'loading', message: 'Loading the board…', savedAt: null })
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saveTick, setSaveTick] = useState(0)
  const loaded = useRef(false)
  const revision = useRef<Revision | null>(null)
  const conflictRemote = useRef<Revision | null>(null)
  /** The board both sides started from when the conflict was found. */
  const conflictBase = useRef<ScheduleData | null>(null)
  const [conflicts, setConflicts] = useState<ConflictRow[]>([])
  const names = useRef(new Map<string, string>())
  names.current = new Map(employees.map((e) => [e.id, e.fullName]))
  const saving = useRef(false)
  /** The board version whose save last failed; autosave waits for a new edit (or Save now) before retrying. */
  const failed = useRef<ScheduleData | null>(null)
  const presentRef = useRef(present)
  presentRef.current = present

  useEffect(() => {
    const ctrl = new AbortController()
    api
      .board(ctrl.signal)
      .then((remote) => {
        revision.current = remote
        dispatch({ type: 'replace', data: remote.data, recordHistory: false })
        loaded.current = true
        maybeTakeSnapshot(remote.data)
        setSave({ state: 'saved', message: 'All changes saved.', savedAt: null })
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return
        setSave({ state: 'load-error', message: error instanceof Error ? error.message : 'Could not load the board.', savedAt: null })
      })
    return () => ctrl.abort()
  }, [loadAttempt])

  const runSave = useCallback(async () => {
    if (saving.current || !revision.current) return
    const sent = presentRef.current
    const base = revision.current
    if (sent === base.data) return
    saving.current = true
    failed.current = null
    setSave((prev) => ({ ...prev, state: 'saving', message: 'Saving…' }))
    try {
      // With the base, the server merges this save with any made since, row by row.
      const saved = await api.saveBoard(sent, base.tag, base.data)
      if (saved.merged && !sameBoard(saved.data, sent)) {
        // Someone else's rows came back with the save: apply them here as well.
        revision.current = saved
        dispatch({ type: 'rebase', base: sent, theirs: saved.data, prefer: 'mine' })
        setSave({ state: 'saved', message: 'All changes saved, together with changes someone else made meanwhile.', savedAt: new Date() })
      } else {
        // Keep object identity so "unchanged since save" is a cheap reference check.
        revision.current = { tag: saved.tag, data: sent }
        setSave({ state: 'saved', message: 'All changes saved.', savedAt: new Date() })
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 412) {
        try {
          const remote = await api.board()
          const result = mergeBoards(base.data, sent, remote.data)
          if (sameBoard(remote.data, sent)) {
            // Someone else saved exactly the same board; nothing to resolve.
            revision.current = { tag: remote.tag, data: sent }
            setSave({ state: 'saved', message: 'All changes saved.', savedAt: new Date() })
          } else if (result.conflicts.length === 0) {
            // The board moved on again since the server's check: merge here and save again.
            revision.current = remote
            dispatch({ type: 'rebase', base: base.data, theirs: remote.data, prefer: 'mine' })
          } else {
            conflictRemote.current = remote
            conflictBase.current = base.data
            setConflicts(labelConflicts(result.conflicts, [sent, remote.data, base.data], names.current))
            setSave((prev) => ({
              ...prev,
              state: 'conflict',
              message: 'You and someone else changed the same rows. Your other changes are safe; choose which version to keep for these rows.',
            }))
          }
        } catch (inner) {
          failed.current = sent
          setSave((prev) => ({ ...prev, state: 'error', message: inner instanceof Error ? inner.message : 'Save failed.' }))
        }
      } else {
        failed.current = sent
        setSave((prev) => ({ ...prev, state: 'error', message: error instanceof Error ? error.message : 'Save failed.' }))
      }
    } finally {
      saving.current = false
      setSaveTick((tick) => tick + 1)
    }
  }, [])

  // Autosave: after each change, wait for a quiet period, then save. Re-runs after a save finishes (saveTick)
  // so edits made during the request are picked up.
  useEffect(() => {
    if (!loaded.current || !revision.current) return
    if (present === revision.current.data) return
    if (conflictRemote.current || saving.current || present === failed.current) return
    setSave((prev) => ({ ...prev, state: 'pending', message: 'Unsaved changes; saving shortly…' }))
    const timer = window.setTimeout(() => void runSave(), SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [present, runSave, saveTick])

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (loaded.current && revision.current && presentRef.current !== revision.current.data) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const resolveConflict = useCallback((choice: 'server' | 'mine') => {
    const remote = conflictRemote.current
    const base = conflictBase.current
    if (!remote || !base) return
    conflictRemote.current = null
    conflictBase.current = null
    setConflicts([])
    // Merge again from the common base: non-conflicting rows from both sides are kept, the conflicting rows are
    // taken from the chosen side. Autosave then saves the result on top of the server's revision.
    revision.current = remote
    dispatch({ type: 'rebase', base, theirs: remote.data, prefer: choice === 'server' ? 'theirs' : 'mine' })
    setSave({ state: 'pending', message: 'Saving the merged board…', savedAt: null })
    setSaveTick((tick) => tick + 1)
  }, [])

  const people = useMemo(() => peopleFromEmployees(employees), [employees])
  const data = useMemo<AppData>(() => {
    const known = new Set(people.map((person) => person.id))
    return {
      version: 3,
      projects: present.projects,
      ships: present.ships,
      people,
      assignments: present.assignments.filter((assignment) => known.has(assignment.personId)),
    }
  }, [present, people])

  const replaceShips = useCallback(
    (ships: Ship[], projects?: Project[], options?: { recordHistory?: boolean }) =>
      dispatch({ type: 'replace-ships', ships, projects, recordHistory: options?.recordHistory }),
    [],
  )
  const setProjectActive = useCallback((projectId: string, active: boolean) => dispatch({ type: 'set-project-active', projectId, active }), [])
  const setAllProjectsActive = useCallback((active: boolean) => dispatch({ type: 'set-all-projects-active', active }), [])
  const reorderProjects = useCallback((projectIds: string[]) => dispatch({ type: 'reorder-projects', projectIds }), [])
  const upsertProject = useCallback((project: Project) => dispatch({ type: 'upsert-project', project }), [])
  const deleteProject = useCallback((projectId: string) => dispatch({ type: 'delete-project', projectId }), [])
  const upsertShip = useCallback((ship: Ship) => dispatch({ type: 'upsert-ship', ship }), [])
  const deleteShip = useCallback((shipId: string) => dispatch({ type: 'delete-ship', shipId }), [])
  const upsertAssignment = useCallback((assignment: Assignment) => dispatch({ type: 'upsert-assignment', assignment }), [])
  const deleteAssignment = useCallback((assignmentId: string) => dispatch({ type: 'delete-assignment', assignmentId }), [])
  const importData = useCallback(
    (value: unknown) => {
      const result = parseBoardFile(
        value,
        employees.map((employee) => ({ id: employee.id, fullName: employee.fullName })),
      )
      dispatch({ type: 'replace', data: result.data })
      return result
    },
    [employees],
  )
  const exportData = useCallback(() => JSON.stringify(validateSchedule(present), null, 2), [present])
  const undo = useCallback(() => dispatch({ type: 'undo' }), [])
  const redo = useCallback(() => dispatch({ type: 'redo' }), [])
  const saveNow = useCallback(() => void runSave(), [runSave])
  const reload = useCallback(() => {
    setSave({ state: 'loading', message: 'Loading the board…', savedAt: null })
    setLoadAttempt((n) => n + 1)
  }, [])

  const value = useMemo<AppContextValue>(
    () => ({
      data,
      save,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      undo,
      redo,
      replaceShips,
      setProjectActive,
      setAllProjectsActive,
      reorderProjects,
      upsertProject,
      deleteProject,
      upsertShip,
      deleteShip,
      upsertAssignment,
      deleteAssignment,
      importData,
      exportData,
      saveNow,
      reload,
      conflicts,
      resolveConflict,
    }),
    [
      data,
      save,
      history.past.length,
      history.future.length,
      undo,
      redo,
      replaceShips,
      setProjectActive,
      setAllProjectsActive,
      reorderProjects,
      upsertProject,
      deleteProject,
      upsertShip,
      deleteShip,
      upsertAssignment,
      deleteAssignment,
      importData,
      exportData,
      saveNow,
      reload,
      conflicts,
      resolveConflict,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export const useApp = (): AppContextValue => {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used within BoardProvider.')
  return context
}
