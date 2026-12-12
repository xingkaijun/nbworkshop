import { useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { AppShell } from '../board/components/AppShell'
import { AssignmentEditor } from '../board/components/AssignmentEditor'
import { ConflictPanel } from '../board/components/ConflictPanel'
import { PeoplePage } from '../board/pages/PeoplePage'
import { PeopleTimelinePage } from '../board/pages/PeopleTimelinePage'
import { GanttPrintPage } from '../board/pages/GanttPrintPage'
import { SchedulePage } from '../board/pages/SchedulePage'
import { useApp } from '../board/state/AppContext'
import { ScrubProvider } from '../board/state/ScrubContext'
import type { AppPage, Assignment } from '../board/types'
import {
  countConflictedPeople,
  filterActiveConflicts,
  findAssignmentConflicts,
  findOutOfWindowAssignments,
  getConflictAssignmentIds,
} from '../board/utils/conflicts'
import { buildTimelineRange, todayIso } from '../board/utils/date'

type AssignmentEditorState =
  | { kind: 'edit'; assignment: Assignment }
  | { kind: 'create'; personId: string; projectId: string }
  | null

const PAGES: AppPage[] = ['schedule', 'people-timeline', 'people', 'print']

/** The resource board: who is on which ship, and when. Routes: /board/schedule, /board/people-timeline, /board/people, /board/print. */
export default function BoardPage() {
  const { page } = useParams()
  const navigateTo = useNavigate()
  if (!PAGES.includes(page as AppPage)) return <Navigate to="/board/schedule" replace />
  return <Board page={page as AppPage} onNavigate={(next) => navigateTo(`/board/${next}`)} />
}

function Board({ page, onNavigate }: { page: AppPage; onNavigate: (page: AppPage) => void }) {
  const { data } = useApp()
  const navigateTo = useNavigate()
  const [conflictPanelOpen, setConflictPanelOpen] = useState(false)
  const [reopenConflictsAfterEdit, setReopenConflictsAfterEdit] = useState(false)
  const [assignmentEditor, setAssignmentEditor] = useState<AssignmentEditorState>(null)

  const today = todayIso()
  const range = useMemo(() => buildTimelineRange(data.ships), [data.ships])
  const conflicts = useMemo(() => findAssignmentConflicts(data.assignments), [data.assignments])
  const activeConflicts = useMemo(
    () => filterActiveConflicts(conflicts, data, { today }),
    [conflicts, data, today],
  )
  const conflictAssignmentIds = useMemo(() => getConflictAssignmentIds(activeConflicts), [activeConflicts])
  const activeOutOfWindow = useMemo(
    () => findOutOfWindowAssignments(data, { today }).items,
    [data, today],
  )

  const navigate = onNavigate

  const editAssignment = (assignment: Assignment) => {
    setReopenConflictsAfterEdit(false)
    setAssignmentEditor({ kind: 'edit', assignment })
  }
  const createAssignment = (personId: string, projectId: string) => {
    setReopenConflictsAfterEdit(false)
    setAssignmentEditor({ kind: 'create', personId, projectId })
  }
  const closeAssignmentEditor = () => {
    setAssignmentEditor(null)
    if (reopenConflictsAfterEdit) {
      setReopenConflictsAfterEdit(false)
      setConflictPanelOpen(true)
    }
  }

  return (
    <ScrubProvider>
      <AppShell
        page={page}
        conflictCount={activeConflicts.length}
        conflictedPeopleCount={countConflictedPeople(activeConflicts)}
        outOfWindowCount={activeOutOfWindow.length}
        onNavigate={navigate}
        onOpenConflicts={() => setConflictPanelOpen(true)}
      >
        {page === 'schedule' && (
          <SchedulePage
            range={range}
            conflictCount={activeConflicts.length}
            conflictAssignmentIds={conflictAssignmentIds}
            onEditAssignment={editAssignment}
            onCreateAssignment={createAssignment}
            onNavigatePeople={() => navigateTo('/directory')}
          />
        )}
        {page === 'people-timeline' && (
          <PeopleTimelinePage
            range={range}
            conflictCount={activeConflicts.length}
            conflictAssignmentIds={conflictAssignmentIds}
            onEditAssignment={editAssignment}
            onNavigatePeople={() => navigateTo('/directory')}
          />
        )}
        {page === 'people' && <PeoplePage conflicts={activeConflicts} />}
        {page === 'print' && <GanttPrintPage />}

        {assignmentEditor?.kind === 'edit' && (
          <AssignmentEditor assignment={assignmentEditor.assignment} onClose={closeAssignmentEditor} />
        )}
        {assignmentEditor?.kind === 'create' && (
          <AssignmentEditor
            initial={{ personId: assignmentEditor.personId, projectId: assignmentEditor.projectId }}
            onClose={closeAssignmentEditor}
          />
        )}
        {conflictPanelOpen && (
          <ConflictPanel
            conflicts={conflicts}
            onClose={() => setConflictPanelOpen(false)}
            onEditAssignment={(assignment) => {
              setConflictPanelOpen(false)
              setReopenConflictsAfterEdit(true)
              setAssignmentEditor({ kind: 'edit', assignment })
            }}
          />
        )}
      </AppShell>
    </ScrubProvider>
  )
}
