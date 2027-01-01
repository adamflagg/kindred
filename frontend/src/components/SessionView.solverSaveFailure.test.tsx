/** The solver dialog says Failed, not Complete, when the run finished but its results were not saved. */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

const outcome = vi.hoisted((): { current: Record<string, unknown> } => ({ current: {} }))
const CAMPERS = vi.hoisted(() => [
  { person_cm_id: 1, first_name: 'Pilar', last_name: 'Birdsong' },
  { person_cm_id: 2, first_name: 'Odette', last_name: 'Fairweather' },
])

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: null,
    isProductionMode: true,
    scenarios: [],
    loadScenarios: vi.fn(),
    selectScenario: vi.fn(),
    isLoading: false,
    isMutating: false,
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({ setSessionPbId: vi.fn() }),
}))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isAdmin: true }),
}))
vi.mock('../hooks/session', () => ({
  useSessionHierarchy: () => ({
    session: SESSION,
    allSessionsForLookup: [SESSION],
    subSessions: [],
    agSessions: [],
    showAgArea: false,
    selectedSession: '1001',
  }),
  useSolverOperations: () => ({
    isSolving: false,
    isApplyingResults: false,
    capturedScenarioId: null,
    handleRunSolver: () => Promise.resolve(outcome.current),
    handleClearAssignments: vi.fn(),
  }),
  useCamperMovement: () => ({ moveCamper: vi.fn() }),
  useSessionBunks: () => ({ data: [] }),
  useSessionCampers: () => ({ data: CAMPERS }),
  useBunkRequestsCount: () => ({ data: 3 }),
  useLockedBunks: () => ({
    lockedBunkCmIds: new Set<number>(),
    toggleBunkLock: vi.fn(),
    lockAll: vi.fn(),
    unlockAll: vi.fn(),
  }),
  useResetPartialResolveOnSessionChange: () => undefined,
}))
vi.mock('../hooks/session/useLastUploadSummary', () => ({
  useLastUploadSummary: () => ({ runId: null, session: null, global: null }),
}))
vi.mock('../services/socialGraph', () => ({
  socialGraphService: { getSessionSocialGraph: () => Promise.resolve(null) },
}))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({ default: () => null }))
vi.mock('./RequestReviewPanel', () => ({ default: () => null }))
vi.mock('./CampersView', () => ({ default: () => null }))
vi.mock('./FriendGroupsView', () => ({ default: () => null }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./session')>()),
  SessionHeader: ({ onRunSolver }: { onRunSolver: (seconds: number) => Promise<void> }) => (
    <button onClick={() => void onRunSolver(60)}>run</button>
  ),
  ClearAssignmentsDialog: () => null,
}))
vi.mock('../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../providers/CamperHistoryProvider', () => ({
  CamperHistoryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('./notes/SubjectNotesScope', () => ({
  SubjectNotesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const { default: SessionView } = await import('./SessionView')

function runSolver() {
  render(
    <MemoryRouter initialEntries={['/summer/session/1/bunks']}>
      <Routes>
        <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByText('run'))
}

it('shows a failed save as a failure', async () => {
  outcome.current = { success: false, saveFailed: true, errorMessage: 'nobody was moved' }
  runSolver()

  expect(await screen.findByText('nobody was moved')).toBeInTheDocument()
  expect(screen.getByText('Problem saving the results')).toBeInTheDocument()
  expect(screen.queryByText('Complete')).not.toBeInTheDocument()
})

it('still shows a run that found nothing as an unsolved run', async () => {
  outcome.current = { success: false, errorMessage: 'No solution' }
  runSolver()

  expect(await screen.findByText('Unable to find a solution')).toBeInTheDocument()
})

it('names the campers a finished save skipped', async () => {
  outcome.current = {
    success: true,
    skipped: [{ person_cm_id: 101, name: 'Pilar Birdsong', reason: 'cabin G-9 was not found' }],
  }
  runSolver()

  expect(await screen.findByText('Pilar Birdsong: cabin G-9 was not found')).toBeInTheDocument()
})

it('names the staff keep-aparts a run did not keep, and the campers it left out', async () => {
  outcome.current = {
    success: true,
    stats: {
      request_validation: {
        impossible_requests: 0,
        affected_campers: 0,
        staff_separations_broken: [
          { subject_cm: 1, target_cm: 2, bunk_name: 'G-2', protected_camper_cm: null },
        ],
        campers_without_family_request: [{ person_cm: 2, bunk_name: 'G-2' }],
      },
    },
  }
  runSolver()

  expect(await screen.findByText('Saved, but 1 staff keep-apart was not kept.')).toBeInTheDocument()
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Pilar Birdsong and Odette Fairweather G-2',
    'Odette Fairweather G-2',
  ])
})

it('does not say a camper the save skipped is in the cabin the solver picked', async () => {
  outcome.current = {
    success: true,
    skipped: [{ person_cm_id: 2, name: 'Odette Fairweather', reason: 'cabin G-2 was not found' }],
    stats: {
      request_validation: {
        impossible_requests: 0,
        affected_campers: 0,
        staff_separations_broken: [
          { subject_cm: 1, target_cm: 2, bunk_name: 'G-2', protected_camper_cm: null },
        ],
        campers_without_family_request: [
          { person_cm: 1, bunk_name: 'G-2' },
          { person_cm: 2, bunk_name: 'G-2' },
        ],
      },
    },
  }
  runSolver()

  expect(await screen.findByText('Optimization finished!')).toBeInTheDocument()
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Odette Fairweather: cabin G-2 was not found',
    'Pilar Birdsong G-2',
  ])
})

const RUN_WITH_PARENT_YIELD = {
  success: true,
  stats: {
    request_validation: {
      impossible_requests: 0,
      affected_campers: 0,
      parent_nbw_yielded: [
        {
          nbw_request_id: 'n1',
          subject_cm: 1,
          target_cm: 2,
          protected_parent_request_id: 'p1',
          protected_camper_cm: 2,
        },
      ],
    },
  },
}

it('names a family do-not-bunk that gave way', async () => {
  outcome.current = RUN_WITH_PARENT_YIELD
  runSolver()

  expect(await screen.findByText(/do-not-bunk.* overridden/)).toBeInTheDocument()
  expect(screen.getByRole('listitem')).toHaveTextContent('Pilar Birdsong ↔ Odette Fairweather')
})

it.each([1, 2])(
  'does not say a pair was placed together when the save skipped camper %i',
  async (person_cm_id) => {
    outcome.current = {
      ...RUN_WITH_PARENT_YIELD,
      skipped: [{ person_cm_id, name: 'The skipped one', reason: 'cabin G-2 was not found' }],
    }
    runSolver()

    expect(await screen.findByText('Optimization finished!')).toBeInTheDocument()
    expect(screen.queryByText(/placed together/)).not.toBeInTheDocument()
    expect(screen.queryByText(/overridden/)).not.toBeInTheDocument()
  }
)

it("says that last year's cabins could not be read for the run", async () => {
  outcome.current = { success: true, stats: { last_year_unread: true } }
  runSolver()

  expect(await screen.findByText("Couldn't load last year's cabins")).toBeInTheDocument()
})
