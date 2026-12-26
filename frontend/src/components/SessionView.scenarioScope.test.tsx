/**
 * SessionView tells the scenario provider which session it shows after it has drawn, so for one render the open
 * scenario may still be the last session's. Nothing may be read, moved, solved or shown in it.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }

const opened = vi.hoisted(() => ({ scenario: null as { id: string } | null }))
const useSessionCampers = vi.hoisted(() => vi.fn())
const useSolverOperations = vi.hoisted(() => vi.fn())
const useCamperMovement = vi.hoisted(() => vi.fn())
const getSessionSocialGraph = vi.hoisted(() => vi.fn())

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: opened.scenario,
    isProductionMode: opened.scenario === null,
    scenarios: [],
    loadScenarios: vi.fn(),
    selectScenario: vi.fn(),
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({ setSessionPbId: vi.fn() }),
}))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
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
  useSolverOperations,
  useCamperMovement,
  useSessionBunks: () => ({ data: [] }),
  useSessionCampers,
  useBunkRequestsCount: () => ({ data: 3 }),
  useLockedBunks: () => ({ lockedBunkCmIds: new Set<number>(), unlockAll: vi.fn() }),
  useResetPartialResolveOnSessionChange: () => undefined,
}))
vi.mock('../hooks/useSolverConfig', () => ({
  useSolverConfigValue: (_key: string, fallback: unknown) => fallback,
}))
vi.mock('../services/socialGraph', () => ({ socialGraphService: { getSessionSocialGraph } }))
vi.mock('./SolverProgressModal', () => ({ default: () => null, useSolverProgress: () => ({}) }))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({
  default: ({ isProductionMode }: { isProductionMode: boolean }) => (
    <div>board: {isProductionMode ? 'CampMinder' : 'scenario'}</div>
  ),
}))
vi.mock('./RequestReviewPanel', () => ({ default: () => null }))
vi.mock('./CampersView', () => ({ default: () => null }))
vi.mock('./FriendGroupsView', () => ({ default: () => null }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./session', () => ({
  SessionHeader: (header: {
    isProductionMode: boolean
    currentScenario: { id: string } | null
  }) => (
    <div>
      header: {header.isProductionMode ? 'CampMinder' : 'scenario'} {header.currentScenario?.id}
    </div>
  ),
  SessionTabs: () => null,
  AreaFilterBar: () => null,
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

function show(scenario: { id: string; name: string; session_cm_id: number }) {
  opened.scenario = scenario
  render(
    <MemoryRouter initialEntries={['/summer/session/1/bunks']}>
      <Routes>
        <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  useSessionCampers.mockReturnValue({ data: [] })
  useSolverOperations.mockReturnValue({})
  useCamperMovement.mockReturnValue({})
  getSessionSocialGraph.mockResolvedValue(null)
})

it("treats another session's scenario as CampMinder everywhere on the board", () => {
  show({ id: 'theirs', name: 'Theirs', session_cm_id: 1002 })

  expect(useSessionCampers).toHaveBeenCalledWith(expect.objectContaining({ scenarioId: undefined }))
  expect(useSolverOperations).toHaveBeenCalledWith(
    expect.objectContaining({ currentScenario: null })
  )
  expect(useCamperMovement).toHaveBeenCalledWith(expect.objectContaining({ currentScenario: null }))
  expect(getSessionSocialGraph).toHaveBeenCalledWith(1001, 2026, expect.anything(), null)
  expect(screen.getByText('header: CampMinder')).toBeInTheDocument()
  expect(screen.getByText('board: CampMinder')).toBeInTheDocument()
})

it("uses this session's own scenario", () => {
  show({ id: 'ours', name: 'Ours', session_cm_id: 1001 })

  expect(useSessionCampers).toHaveBeenCalledWith(expect.objectContaining({ scenarioId: 'ours' }))
  expect(getSessionSocialGraph).toHaveBeenCalledWith(1001, 2026, expect.anything(), 'ours')
  expect(screen.getByText('header: scenario ours')).toBeInTheDocument()
  expect(screen.getByText('board: scenario')).toBeInTheDocument()
})
