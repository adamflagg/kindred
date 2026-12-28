/**
 * A board whose cabins or campers are not here yet says it is loading, and one whose read failed says so and offers a
 * retry. Neither is drawn as an empty board.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BunkRequestContextValue } from '../contexts/BunkRequestContext'

interface Read {
  data: unknown
  error?: Error
  isLoadingError?: boolean
  refetch: () => void
}
const reads = vi.hoisted(() => ({}) as { bunks: Read; campers: Read; count: Read })

const SESSION = { id: 's1', cm_id: 1001, name: 'Session 1', session_type: 'main', year: 2026 }
const SESSION_2 = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main', year: 2026 }

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
const at = vi.hoisted(() => ({ year: 2026, second: false }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => at.year }))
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
    session: at.second ? SESSION_2 : SESSION,
    allSessionsForLookup: [SESSION, SESSION_2],
    subSessions: [],
    agSessions: [],
    showAgArea: false,
    selectedSession: at.second ? '1002' : '1001',
  }),
  useSolverOperations: () => ({
    isSolving: false,
    isApplyingResults: false,
    capturedScenarioId: null,
    handleRunSolver: vi.fn(),
    handleClearAssignments: vi.fn(),
  }),
  useCamperMovement: () => ({ moveCamper: vi.fn() }),
  useSessionBunks: () => reads.bunks,
  useSessionCampers: () => reads.campers,
  useBunkRequestsCount: () => reads.count,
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
  socialGraphService: { getSessionSocialGraph: () => Promise.resolve(null) },
}))
vi.mock('./SolverProgressModal', () => ({
  default: () => null,
  useSolverProgress: () => ({}),
}))
vi.mock('./SolverDiagnosticsModal', () => ({ default: () => null }))
vi.mock('./BunkingBoardByArea', () => ({
  default: (props: { queueOpen?: boolean; onQueueOpenChange?: (open: boolean) => void }) => (
    <div>
      <p>the board</p>
      <p>{props.queueOpen === true ? 'the list is open' : 'the list is shut'}</p>
      <button onClick={() => props.onQueueOpenChange?.(false)}>Close the list</button>
    </div>
  ),
}))
vi.mock('./RequestReviewPanel', () => ({ default: () => null }))
vi.mock('./CampersView', () => ({ default: () => <div>the campers table</div> }))
vi.mock('./FriendGroupsView', () => ({ default: () => <div>the graph</div> }))
vi.mock('./NewScenarioModal', () => ({ default: () => null }))
vi.mock('./ScenarioManagementModal', () => ({ default: () => null }))
vi.mock('./session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./session')>()),
  SessionHeader: () => null,
  AreaFilterBar: (props: { onShowUnassigned?: () => void }) => (
    <button onClick={props.onShowUnassigned}>area stats</button>
  ),
  ClearAssignmentsDialog: () => null,
}))
const marks = vi.hoisted(() => ({ marksFailed: null as 'unread' | null, retryMarks: vi.fn() }))
vi.mock('../providers/BunkRequestProvider', async () => {
  const { BunkRequestContext } = await import('../contexts/BunkRequestContext')
  return {
    BunkRequestProvider: ({ children }: { children: React.ReactNode }) => (
      <BunkRequestContext value={marks as unknown as BunkRequestContextValue}>
        {children}
      </BunkRequestContext>
    ),
  }
})
vi.mock('../providers/CamperHistoryProvider', () => ({
  CamperHistoryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('./notes/SubjectNotesScope', () => ({
  SubjectNotesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const { default: SessionView } = await import('./SessionView')

const page = (tab: string) => (
  <MemoryRouter initialEntries={[`/summer/session/1/${tab}`]}>
    <Routes>
      <Route path="/summer/session/:sessionId/*" element={<SessionView />} />
    </Routes>
  </MemoryRouter>
)
const renderTab = (tab: string) => render(page(tab))

function failed(): Read {
  return {
    data: undefined,
    error: new Error('read timed out'),
    isLoadingError: true,
    refetch: vi.fn(),
  }
}

/** Not answered yet: the first try, or the quiet second one after a failure. */
const loading = (): Read => ({ data: undefined, refetch: vi.fn() })

beforeEach(() => {
  at.year = 2026
  at.second = false
  reads.bunks = { data: [], refetch: vi.fn() }
  reads.campers = { data: [], refetch: vi.fn() }
  reads.count = { data: 3, refetch: vi.fn() }
  marks.marksFailed = null
})

const ERROR = 'Failed to load board data: read timed out'

it('opens the list of campers to place from the figures beside the tabs', () => {
  renderTab('bunks')
  const figures = screen.getByRole('button', { name: 'area stats' })
  expect(figures.closest('nav')).toContainElement(screen.getByRole('link', { name: 'Bunks' }))
  fireEvent.click(figures)
  expect(screen.getByText('the list is open')).toBeInTheDocument()
  fireEvent.click(figures)
  expect(screen.getByText('the list is shut')).toBeInTheDocument()
  fireEvent.click(figures)
  fireEvent.click(screen.getByRole('button', { name: 'Close the list' }))
  expect(screen.getByText('the list is shut')).toBeInTheDocument()
})

// A camper's panel, opened from the list, keeps the list up beside it: the press on the switcher then closes neither.
// By season too: CampMinder reuses a session's id across years.
it.each([
  ['another session', { second: true }],
  ['another season', { year: 2025 }],
])('shuts the list of campers to place when %s opens', (_, next) => {
  const { rerender } = renderTab('bunks')
  fireEvent.click(screen.getByRole('button', { name: 'area stats' }))
  expect(screen.getByText('the list is open')).toBeInTheDocument()
  Object.assign(at, next)
  rerender(page('bunks'))
  expect(screen.getByText('the list is shut')).toBeInTheDocument()
})

describe('SessionView when a read fails', () => {
  it.each([
    ['bunks', 'campers', 'the board'],
    ['bunks', 'bunks', 'the board'],
    ['campers', 'campers', 'the campers table'],
    ['campers', 'bunks', 'the campers table'],
  ] as const)('on the %s tab, a failed %s read replaces %s', (tab, read, content) => {
    reads[read] = failed()
    renderTab(tab)

    expect(screen.getByText(ERROR)).toBeVisible()
    expect(screen.getByText(content)).not.toBeVisible()
    expect(screen.queryByText('area stats')).not.toBeInTheDocument()
  })

  it('tries only the failed read again', () => {
    reads.campers = failed()
    renderTab('bunks')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(reads.campers.refetch).toHaveBeenCalledOnce()
    expect(reads.bunks.refetch).not.toHaveBeenCalled()
  })

  it('leaves the other tabs alone', () => {
    reads.campers = failed()
    renderTab('friends')

    expect(screen.getByText('the graph')).toBeVisible()
    expect(screen.queryByText(ERROR)).not.toBeInTheDocument()
  })

  it('keeps the board on screen when only a later refresh failed', () => {
    const campers = { ...failed(), data: [], isLoadingError: false }
    reads.campers = campers
    renderTab('bunks')

    expect(screen.getByText('the board')).toBeVisible()
    expect(screen.queryByText(ERROR)).not.toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(campers.refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the board and says so when only the request marks could not be read', () => {
    marks.marksFailed = 'unread'
    renderTab('bunks')

    expect(screen.getByText('the board')).toBeVisible()
    expect(screen.getByText(/Couldn't load the request marks/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(marks.retryMarks).toHaveBeenCalledOnce()
    expect(reads.campers.refetch).not.toHaveBeenCalled()
  })

  it('says nothing about the marks on the campers tab, which has none', () => {
    marks.marksFailed = 'unread'
    renderTab('campers')

    expect(screen.getByText('the campers table')).toBeVisible()
    expect(screen.getByText(/Couldn't load the request marks/)).not.toBeVisible()
  })

  it('shows no number on a tab whose count could not be read, never 0', () => {
    reads.campers = failed()
    reads.count = failed()
    renderTab('friends')

    expect(screen.getByRole('link', { name: 'Campers' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Requests' })).toBeInTheDocument()
  })
})

const LOADING = 'Loading the board...'

describe('SessionView while a read is still being tried', () => {
  it.each([
    ['bunks', 'campers', 'the board'],
    ['bunks', 'bunks', 'the board'],
    ['campers', 'campers', 'the campers table'],
    ['campers', 'bunks', 'the campers table'],
  ] as const)('on the %s tab, a pending %s read stands in for %s', (tab, read, content) => {
    reads[read] = loading()
    renderTab(tab)

    expect(screen.getByText(LOADING)).toBeVisible()
    expect(screen.getByText(content)).not.toBeVisible()
    expect(screen.queryByText('area stats')).not.toBeInTheDocument()
  })

  it('leaves the other tabs alone, with no number on a tab still being counted', () => {
    reads.campers = loading()
    reads.count = loading()
    renderTab('friends')

    expect(screen.getByText('the graph')).toBeVisible()
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Campers' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Requests' })).toBeInTheDocument()
  })

  it('says one failed when the other is still loading', () => {
    reads.campers = failed()
    reads.bunks = loading()
    renderTab('bunks')

    expect(screen.getByText(ERROR)).toBeVisible()
    expect(screen.queryByText(LOADING)).not.toBeInTheDocument()
  })
})
