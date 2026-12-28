/** SessionView's own navigations keep the season a link named (`?year=`), and no other page state. */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const can = vi.hoisted(() => ({ manage: true }))
const board = vi.hoisted(() => ({ campers: [] as unknown[], seeds: [] as unknown[] }))
const getSessionSocialGraph = vi.hoisted(() => vi.fn(() => Promise.resolve(null)))

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }
const SESSION_2 = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main', year: 2026 }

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
  usePermissions: () => ({ hasPermission: () => can.manage, isAdmin: can.manage }),
}))
vi.mock('../hooks/session', () => ({
  useSessionHierarchy: () => ({
    session: SESSION,
    allSessionsForLookup: [SESSION, SESSION_2],
    subSessions: [],
    agSessions: [],
    showAgArea: false,
    selectedSession: '1001',
  }),
  useSolverOperations: () => ({
    isSolving: false,
    isApplyingResults: false,
    capturedScenarioId: null,
    handleRunSolver: vi.fn(),
    handleClearAssignments: vi.fn(),
  }),
  useCamperMovement: () => ({ moveCamper: vi.fn() }),
  useSessionBunks: () => ({ data: [] }),
  useSessionCampers: () => ({ data: board.campers }),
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
vi.mock('../hooks/useSolverConfig', () => ({
  useSolverConfigValue: (_key: string, fallback: unknown) => fallback,
}))
vi.mock('../services/socialGraph', () => ({
  socialGraphService: { getSessionSocialGraph },
}))
vi.mock('./SolverProgressModal', () => ({
  default: () => null,
  useSolverProgress: () => ({}),
}))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({ default: () => null }))
vi.mock('./RequestReviewPanel', () => ({
  default: ({ seedPersons }: { seedPersons: unknown[] }) => {
    board.seeds = seedPersons
    return null
  },
}))
vi.mock('./CampersView', () => ({ default: () => null }))
vi.mock('./FriendGroupsView', () => ({ default: () => null }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./session')>()),
  SessionHeader: ({ onSessionChange }: { onSessionChange: (cmId: string) => void }) => (
    <button
      onClick={() => {
        onSessionChange('1002')
      }}
    >
      switch session
    </button>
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

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
      </Routes>
      <Where />
    </MemoryRouter>
  )
}

beforeEach(() => {
  can.manage = true
  getSessionSocialGraph.mockClear()
})

describe('SessionView keeps the linked season', () => {
  it('when switching to another session, along with the tab', () => {
    renderAt('/summer/session/1/campers?year=2026&units=ridge')
    fireEvent.click(screen.getByText('switch session'))
    expect(screen.getByTestId('where')).toHaveTextContent(
      /^\/summer\/session\/2\/campers\?year=2026$/
    )
  })

  it('when a viewer is turned away from the Requests tab', () => {
    can.manage = false
    renderAt('/summer/session/1/requests?year=2026')
    expect(screen.getByTestId('where')).toHaveTextContent(
      /^\/summer\/session\/1\/bunks\?year=2026$/
    )
  })
})

// No screen reads the answer: the API keeps the graph it builds, and a cabin's graph window is built from that.
it('asks for the session graph when the board opens, so the first cabin graph is quick', () => {
  renderAt('/summer/session/1/bunks')
  expect(getSessionSocialGraph).toHaveBeenCalledWith(1001, 2026, expect.anything(), null)
})

// The Requests tab's search reads these before it has fetched anybody itself, so a nickname has to be in them.
it("hands the Requests tab its campers' nicknames with their names", () => {
  board.campers = [
    {
      person_cm_id: 7,
      first_name: 'Theodore',
      last_name: 'Winterbourne',
      preferred_name: 'Teddy',
      grade: 6,
    },
  ]
  renderAt('/summer/session/1/requests?year=2026')
  board.campers = []
  expect(board.seeds).toEqual([
    expect.objectContaining({ cm_id: 7, first_name: 'Theodore', preferred_name: 'Teddy' }),
  ])
})
