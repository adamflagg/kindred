// Commit A for plan 10 (page chrome): the sticky nav region of the summer session view, pinned on
// the unmigrated SessionView. Everything around the region (header, boards, modals, data hooks) is
// stubbed; SessionTabs and AreaFilterBar are the real ones.
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const SESSION = {
  id: 's1',
  cm_id: 1001,
  name: 'Session 1',
  session_type: 'main',
  start_date: '2026-06-15',
  end_date: '2026-07-01',
  year: 2026,
}

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useScenario', () => ({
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
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({ setSessionPbId: vi.fn() }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, isAdmin: true }),
}))
vi.mock('../../hooks/session', () => ({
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
    handleRunSolver: vi.fn(),
    handleClearAssignments: vi.fn(),
  }),
  useCamperMovement: () => ({ moveCamper: vi.fn() }),
  useSessionBunks: () => ({ data: [] }),
  useSessionCampers: () => ({ data: [] }),
  useBunkRequestsCount: () => ({ data: 3 }),
  useLockedBunks: () => ({
    lockedBunkCmIds: new Set<number>(),
    toggleBunkLock: vi.fn(),
    lockAll: vi.fn(),
    unlockAll: vi.fn(),
  }),
  useResetPartialResolveOnSessionChange: () => undefined,
}))
vi.mock('../../hooks/session/useLastUploadSummary', () => ({
  useLastUploadSummary: () => ({ runId: null, session: null, global: null }),
}))
vi.mock('../../hooks/useSolverConfig', () => ({
  useSolverConfigValue: (_key: string, fallback: unknown) => fallback,
}))
vi.mock('../../services/GraphCacheService', () => ({
  graphCacheService: { getSessionGraph: () => Promise.resolve(null) },
}))
vi.mock('../../services/socialGraph', () => ({ socialGraphService: {} }))
vi.mock('../../components/SolverProgressModal', () => ({
  default: () => null,
  useSolverProgress: () => ({}),
}))
vi.mock('../../components/SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('../../components/BunkingBoardByArea', () => ({ default: () => null }))
vi.mock('../../components/RequestReviewPanel', () => ({ default: () => null }))
vi.mock('../../components/CampersView', () => ({ default: () => null }))
vi.mock('../../components/FriendGroupsView', () => ({ default: () => null }))
vi.mock('../../components/NewScenarioModal', () => ({ default: () => null }))
vi.mock('../../components/ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('../../components/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/session')>()),
  SessionHeader: () => null,
  ClearAssignmentsDialog: () => null,
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../../providers/CamperHistoryProvider', () => ({
  CamperHistoryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('../../components/notes/SubjectNotesScope', () => ({
  SubjectNotesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const { default: SessionView } = await import('../../components/SessionView')

describe('plan 10 capture: summer session view nav region', () => {
  it('sticky-session-view', () => {
    const view = render(
      <MemoryRouter initialEntries={['/summer/session/session-1/bunks']}>
        <Routes>
          <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
        </Routes>
      </MemoryRouter>
    )
    const el = view.container.querySelector('nav')?.closest('.sticky')
    if (!el) throw new Error('no anchor')
    expectFixture('nav', 'sticky-session-view', normalisedOuterHtml(el))
  })
})
