/** Pre-Check says whether Optimize will stop, so it is asked about the board Optimize would run on: this scenario and
 * the cabins locked on it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

const fetchWithAuth = vi.hoisted(() => vi.fn())

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth }),
}))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: { id: 'scn1', name: 'Draft A', session_cm_id: 1001 },
    isProductionMode: false,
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
    handleRunSolver: () => Promise.resolve({}),
    handleClearAssignments: vi.fn(),
  }),
  useCamperMovement: () => ({ moveCamper: vi.fn() }),
  useSessionBunks: () => ({ data: [{ cm_id: 201 }, { cm_id: 202 }] }),
  useSessionCampers: () => ({ data: [] }),
  useBunkRequestsCount: () => ({ data: 3 }),
  useLockedBunks: () => ({
    lockedBunkCmIds: new Set([202, 999]),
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
  socialGraphService: { getSessionSocialGraph: () => Promise.resolve(null) },
}))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({ default: () => null }))
vi.mock('./RequestReviewPanel', () => ({ default: () => null }))
vi.mock('./CampersView', () => ({ default: () => null }))
vi.mock('./FriendGroupsView', () => ({ default: () => null }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./ValidateBunkingButton', () => ({ default: () => null }))
vi.mock('../hooks/useSessionList', () => ({ useSessionList: () => ({ data: [] }) }))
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

it('asks about the scenario on screen and its locked cabins', async () => {
  fetchWithAuth.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve('') })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/summer/session/1/bunks']}>
        <Routes>
          <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click(screen.getByTitle('Pre-check requests for issues before running the solver'))

  await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
  const [url, options] = fetchWithAuth.mock.calls[0] as [string, { body: string }]
  expect(url).toMatch(/\/solver\/pre-validate$/)
  // 999 is a cabin from another session, which the solver isn't sent either.
  expect(JSON.parse(options.body)).toMatchObject({
    session_cm_id: 1001,
    scenario: 'scn1',
    locked_bunk_cm_ids: [202],
  })
})
