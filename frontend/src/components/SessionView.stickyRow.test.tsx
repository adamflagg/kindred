/** The board's row of tabs and figures stays in view as the page scrolls: under the green bar, not behind it. */
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

import { standInAppHeader } from '../test/appHeader'

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: null,
    isProductionMode: true,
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
  useSolverOperations: () => ({}),
  useCamperMovement: () => ({}),
  useSessionBunks: () => ({ data: [] }),
  useSessionCampers: () => ({ data: [] }),
  useBunkRequestsCount: () => ({ data: 3 }),
  useLockedBunks: () => ({ lockedBunkCmIds: new Set<number>(), unlockAll: vi.fn() }),
  useResetPartialResolveOnSessionChange: () => undefined,
}))
vi.mock('../hooks/useSolverConfig', () => ({
  useSolverConfigValue: (_key: string, fallback: unknown) => fallback,
}))
vi.mock('../services/socialGraph', () => ({
  socialGraphService: { getSessionSocialGraph: vi.fn().mockResolvedValue(null) },
}))
vi.mock('./SolverProgressModal', () => ({ default: () => null, useSolverProgress: () => ({}) }))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({ default: () => null }))
vi.mock('./RequestReviewPanel', () => ({ default: () => null }))
vi.mock('./CampersView', () => ({ default: () => null }))
vi.mock('./FriendGroupsView', () => ({ default: () => null }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./session', () => ({
  SessionHeader: () => null,
  SessionTabs: ({ figures }: { figures: React.ReactNode }) => <nav>{figures}</nav>,
  AreaFilterBar: () => <span>the figures</span>,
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

it("sticks right under the app's header", () => {
  const removeHeader = standInAppHeader(65)
  try {
    render(
      <MemoryRouter initialEntries={['/summer/session/1/bunks']}>
        <Routes>
          <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
        </Routes>
      </MemoryRouter>
    )
    expect(screen.getByText('the figures').closest('.sticky')).toHaveStyle({ top: '65px' })
  } finally {
    removeHeader()
  }
})
