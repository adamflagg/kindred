import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import PostCheckPopout from './index'
import { solverService } from '../../services/solver'
import { unpairedLight } from '../../test/unpairedLight'

// OD-59 (owner 12-08, A): validating needs bunking.manage on the server, so the popout gates it as SessionHeader does.
const { perms } = vi.hoisted(() => ({ perms: { granted: ['bunking.manage'] as string[] } }))
import { lineageMap } from '../../test/lineageFixtures'
import { seasonIndex } from '../../utils/sessionForSeason'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => perms.granted.includes(p),
    hasAnyPermission: (...ps: string[]) => ps.some((p) => perms.granted.includes(p)),
  }),
}))

// Mock AuthContext so the component can call useAuth()
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
}))

// Mock the Modal so PostValidationResultsModal renders its children inline
vi.mock('../../kit/Modal', () => ({
  Modal: ({
    isOpen,
    children,
    header,
    footer,
  }: {
    isOpen: boolean
    children: React.ReactNode
    header?: React.ReactNode
    footer?: React.ReactNode
  }) => {
    if (!isOpen) return null
    return (
      <div data-testid="modal">
        {header}
        {children}
        {footer}
      </div>
    )
  },
}))

// BunkRequestProvider mocked to avoid PocketBase queries
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { sessionCmId: number; children: React.ReactNode }) => (
    <div data-testid="bunk-request-provider">{children}</div>
  ),
}))

// Mock useApiWithAuth — the popout calls solverService which needs fetchWithAuth
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))

// Mock useCurrentYear
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2025,
  useCurrentYear: () => ({
    currentYear: 2025,
    setCurrentYear: vi.fn(),
    availableYears: [2025],
    isTransitioning: false,
    isYearReady: true,
  }),
}))

// Mock solverService so we control what validateBunking and preValidateRequests return
vi.mock('../../services/solver', () => ({
  solverService: {
    validateBunking: vi.fn().mockResolvedValue({
      statistics: {
        total_campers: 50,
        assigned_campers: 48,
        unassigned_campers: 2,
        total_requests: 20,
        satisfied_requests: 18,
        request_satisfaction_rate: 0.9,
        bunks_at_capacity: 4,
        bunks_under_capacity: 0,
        bunks_over_capacity: 0,
        material_parent_requests: 0,
        satisfied_material_parent_requests: 0,
        material_parent_request_satisfaction_rate: 0,
        campers_with_unsatisfied_material_parent_requests: 0,
        // Include a not-bunk-with violation so "Families to contact" section renders
        negative_request_violations_detail: [
          {
            requester_cm_id: '1001',
            target_cm_id: '1002',
            requester_name: 'Emma Johnson',
            target_name: 'Liam Garcia',
            bunk_cm_id: '2001',
            bunk_name: 'Pine 3',
            session_cm_id: '1000001',
            requester_grade: 5,
          },
        ],
        field_stats: {},
      },
      issues: [],
      validated_at: '2025-06-01T12:00:00Z',
    }),
    preValidateRequests: vi.fn().mockResolvedValue({
      impossibility_report: {
        total_impossible: 0,
        affected_campers: 0,
        by_reason: {},
        flat: [],
        mp_campers_entirely_impossible: [],
      },
    }),
  },
}))

// Mock PocketBase. A single stable getFullList mock is shared across every
// pb.collection(...) call, so per-test overrides (mockResolvedValueOnce /
// mockRejectedValueOnce) actually drive what the component sees — the previous
// `collection: () => ({ getFullList: vi.fn() })` minted a fresh fn per call, so
// overrides landed on a throwaway and tests passed for the wrong reason (#1549).
const { mockGetFullList } = vi.hoisted(() => ({ mockGetFullList: vi.fn() }))

const DEFAULT_SESSIONS = [
  {
    id: 'sess-pb-1',
    cm_id: 1000001,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2025-07-01',
    end_date: '2025-07-15',
    year: 2025,
    parent_id: '',
  },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({ getFullList: mockGetFullList })),
  },
}))

const { seasons } = vi.hoisted((): { seasons: { index: unknown } } => ({
  seasons: {
    index: {
      lineages: { byRef: new Map(), byKey: new Map(), yearsByCmId: new Map() },
      sessions: [],
    },
  },
}))
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: seasons.index, error: null, retry: vi.fn() }),
}))

const { pdfProps } = vi.hoisted(() => ({ pdfProps: vi.fn() }))
vi.mock('../../components/PdfExport/LazyPdfExportButton', () => ({
  LazyPdfExportButton: (props: unknown) => {
    pdfProps(props)
    return null
  },
}))

const renderRoute = (path: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/session/:sessionId/post-check" element={<PostCheckPopout />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  return qc
}

beforeEach(() => {
  vi.clearAllMocks()
  perms.granted = ['bunking.manage']
  mockGetFullList.mockResolvedValue(DEFAULT_SESSIONS)
})

describe('PostCheckPopout', () => {
  it('renders post-check modal contents bare (no main app shell) when segment resolves', async () => {
    renderRoute('/session/2/post-check?scenario=abc')
    await waitFor(() => {
      expect(screen.getByText(/families to contact/i)).toBeInTheDocument()
    })
    // App shell elements MUST NOT render
    expect(screen.queryByTestId('main-app-sidebar')).toBeNull()
    expect(screen.queryByTestId('main-app-header')).toBeNull()
  })

  it('stands on the card colour, so the window is dark in dark mode like the one over the board', async () => {
    renderRoute('/session/2/post-check')
    const heading = await screen.findByRole('heading', { name: 'Families to contact' })
    const page = heading.closest('.min-h-screen') as HTMLElement
    expect(page).toHaveClass('bg-card')
    expect(unpairedLight(page)).toEqual([])
  })

  it('exports a PDF named for the session, the season on screen and the plan in the address', async () => {
    renderRoute('/session/2/post-check?scenario=abc')
    await waitFor(() => expect(pdfProps).toHaveBeenCalled())
    expect(pdfProps.mock.lastCall?.[0]).toMatchObject({
      sessionCmId: 1000001,
      sessionName: 'Session 2',
      year: 2025,
      scenarioId: 'abc',
    })
  })

  it('shows "Session not found" when the session list loads but has no match', async () => {
    // Empty session list → segment "2" can't resolve. With the stable mock this
    // override actually drives the component's fetch (proving the empty-list
    // path, not a coincidental segment mismatch).
    mockGetFullList.mockResolvedValueOnce([])
    renderRoute('/session/2/post-check')
    await waitFor(() => {
      expect(screen.getByText(/session not found/i)).toBeInTheDocument()
    })
  })

  it('opens the same session of the season for an address from another one', async () => {
    seasons.index = seasonIndex(
      lineageMap([
        { year: 2024, cm_id: 1050, key: 'TWO' },
        { year: 2025, cm_id: DEFAULT_SESSIONS[0]?.cm_id ?? 0, key: 'TWO' },
      ]),
      [{ year: 2024, cm_id: 1050, name: 'Session B', session_type: 'main' }]
    )
    renderRoute('/session/session-b/post-check')
    expect(await screen.findByText(/families to contact/i)).toBeInTheDocument()
  })

  it('names a session with nothing this season', async () => {
    seasons.index = seasonIndex(lineageMap([{ year: 2024, cm_id: 1050 }]), [
      { year: 2024, cm_id: 1050, name: 'Session B', session_type: 'main' },
    ])
    renderRoute('/session/session-b/post-check')
    expect(await screen.findByText('Session B has no 2025 session')).toBeInTheDocument()
  })

  it('keeps the results under one line when a later refresh of either read fails', async () => {
    const client = renderRoute('/session/2/post-check?scenario=abc')
    await screen.findByText(/families to contact/i)
    mockGetFullList.mockRejectedValue(new Error('offline'))
    vi.mocked(solverService.validateBunking).mockRejectedValueOnce(new Error('offline'))
    await act(() => client.refetchQueries())
    expect(screen.getByText(/families to contact/i)).toBeInTheDocument()
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it("checks again from the line about last year's cabins, which then goes", async () => {
    const results = await vi.mocked(solverService.validateBunking)('1', 2025, undefined, vi.fn())
    vi.mocked(solverService.validateBunking).mockResolvedValueOnce({
      ...results,
      last_year_unread: true,
    } as typeof results)
    renderRoute('/session/2/post-check')
    expect(await screen.findByText(/Couldn't load last year's cabins/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/Couldn't load last year's cabins/)).toBeNull())
    expect(screen.getByText(/families to contact/i)).toBeInTheDocument()
  })

  it('shows an error state (not "Session not found") when the session query fails', async () => {
    // A network/PB failure must render an explicit error, not collapse into the
    // not-found state (frontend/CLAUDE.md: all 4 query states handled). #1549.
    mockGetFullList.mockRejectedValueOnce(new Error('network down'))
    renderRoute('/session/2/post-check')
    await waitFor(() => {
      expect(screen.getByText(/failed to load sessions/i)).toBeInTheDocument()
    })
    expect(screen.queryByText(/session not found/i)).toBeNull()
  })

  it('never validates for a viewer without bunking.manage: they get the access page, not a 403 (OD-59)', async () => {
    perms.granted = ['bunking.view']
    renderRoute('/session/2/post-check')
    expect(await screen.findByText('Access Restricted')).toBeInTheDocument()
    expect(solverService.validateBunking).not.toHaveBeenCalled()
    expect(screen.queryByText(/failed to load results/i)).toBeNull()
  })
})
