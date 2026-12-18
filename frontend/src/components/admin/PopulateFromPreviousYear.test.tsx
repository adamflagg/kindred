/**
 * TDD tests for PopulateFromPreviousYear component.
 * Written FIRST before implementation.
 *
 * Tests the UI states: hidden, banner, no-sessions warning,
 * preview expanded, applying.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { queryKeys } from '../../utils/queryKeys'
import { useSessionLineages } from '../../hooks/useSessionLineages'
import { lineageMap, loadedLineages, type LineageSpec } from '../../test/lineageFixtures'

// Track which collection is being queried
const mockGetFullList = vi.fn()
const mockCreate = vi.fn()
const mockUpdate = vi.fn()

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: (name: string) => {
      // Store the collection name so tests can differentiate calls
      const fn = (...args: unknown[]) => mockGetFullList(name, ...args)
      return {
        getFullList: fn,
        create: mockCreate,
        update: mockUpdate,
      }
    },
    autoCancellation: vi.fn(),
  },
}))

// Last year's prices are read, and this year's written, through the season-facts endpoint.
const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

const priceRow = (
  cm_id: number,
  price: number | null = null,
  extra: {
    family_rate_standard?: number | null
    family_rate_infant?: number | null
    not_running?: boolean
    placeholder?: boolean
    cancelled?: boolean
  } = {}
) => ({
  cm_id,
  price,
  family_rate_standard: extra.family_rate_standard ?? null,
  family_rate_infant: extra.family_rate_infant ?? null,
  not_running: extra.not_running ?? false,
  placeholder: extra.placeholder ?? false,
  cancelled: extra.cancelled ?? false,
})

/** Serve GET /api/season-facts/{year}: last year priced, this year blank unless `current` says otherwise. */
function serveFacts({
  previous = [priceRow(1001, 3400), priceRow(1002, 6800)],
  current = [priceRow(1001), priceRow(1002)],
  locked = false,
}: { previous?: unknown[]; current?: unknown[]; locked?: boolean } = {}) {
  mockFetchWithAuth.mockImplementation((url: string) => {
    const year = Number(/season-facts\/(\d+)/.exec(url)?.[1])
    return Promise.resolve(
      jsonResponse(200, {
        year,
        application_deadline: null,
        locked: year === 2026 ? locked : true,
        prices: year === 2026 ? current : previous,
      })
    )
  })
}

const putCalls = () =>
  mockFetchWithAuth.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
// Sessions pair with last year's through the lineage map. By default it holds the fixtures' kept
// ids (1001, 1002 in both seasons) with their id lineage.
const KEPT_IDS: LineageSpec[] = [2025, 2026].flatMap((year) => [
  { year, cm_id: 1001 },
  { year, cm_id: 1002 },
])
vi.mock('../../hooks/useSessionLineages', () => ({ useSessionLineages: vi.fn() }))
const mapLoaded = (specs: LineageSpec[] = KEPT_IDS) =>
  vi
    .mocked(useSessionLineages)
    .mockReturnValue(
      loadedLineages(lineageMap(specs)) as unknown as ReturnType<typeof useSessionLineages>
    )

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

// ── Helpers ──────────────────────────────────────────────────────────

function createWrapper(year = 2026) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })

  const mockYearContext: CurrentYearContextType = {
    currentYear: year,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025, 2024],
    isTransitioning: false,
    isYearReady: true,
  }

  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <CurrentYearContext value={mockYearContext}>{children}</CurrentYearContext>
    </QueryClientProvider>
  )
}

const makePrevSessions = () => [
  {
    cm_id: 1001,
    name: 'Session 1',
    session_type: 'main',
    year: 2025,
    start_date: '2025-06-10',
  },
  {
    cm_id: 1002,
    name: 'Session 2',
    session_type: 'main',
    year: 2025,
    start_date: '2025-06-20',
  },
]

const makeCurSessions = () => [
  {
    cm_id: 1001,
    name: 'Session 1',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-10',
  },
  {
    cm_id: 1002,
    name: 'Session 2',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-20',
  },
]

const makePrevRegDates = () => [
  {
    id: 'prev_reg1',
    category: 'registration',
    subcategory: '2025',
    config_key: 'priority_reg_date',
    value: '2024-11-10',
  },
  {
    id: 'prev_reg2',
    category: 'registration',
    subcategory: '2025',
    config_key: 'early_reg_date',
    value: '2024-11-13',
  },
  {
    id: 'prev_reg3',
    category: 'registration',
    subcategory: '2025',
    config_key: 'open_reg_date',
    value: '2024-11-20',
  },
]

const makePrevGradeConfig = () => [
  {
    id: 'prev_grade1',
    category: 'session_availability',
    subcategory: '2025',
    config_key: '1001',
    value: { min_grade: 3, max_grade: 6, capacity_override: null },
  },
  {
    id: 'prev_grade2',
    category: 'session_availability',
    subcategory: '2025',
    config_key: '1002',
    value: { min_grade: 4, max_grade: 8, capacity_override: null },
  },
]

const makePrevBudgetConfig = () => [
  {
    id: 'prev_budget1',
    category: 'budget',
    subcategory: '2025',
    config_key: 'session_1001',
    // Last year's row still holds the old fee; import must leave it behind.
    value: { participant_goal: 150, session_fee: 3500 },
  },
]

/**
 * Set up mockGetFullList to return data based on collection name and filter params.
 * The mock receives (collectionName, options) from our mock setup.
 */
function setupMocks({
  prevSessions = makePrevSessions(),
  curSessions = makeCurSessions(),
  prevRegDates = makePrevRegDates(),
  prevGradeConfig = makePrevGradeConfig(),
  prevBudgetConfig = makePrevBudgetConfig(),
  curRegDates = [] as unknown[],
  curGradeConfig = [] as unknown[],
  curBudgetConfig = [] as unknown[],
  prevOtherSessions = [] as unknown[],
  curOtherSessions = [] as unknown[],
}: {
  prevSessions?: unknown[]
  curSessions?: unknown[]
  prevRegDates?: unknown[]
  prevGradeConfig?: unknown[]
  prevBudgetConfig?: unknown[]
  curRegDates?: unknown[]
  curGradeConfig?: unknown[]
  curBudgetConfig?: unknown[]
  /** Sessions outside the summer and teen types (Family Camp): only the unfiltered read of a year returns them. */
  prevOtherSessions?: unknown[]
  curOtherSessions?: unknown[]
} = {}) {
  mockGetFullList.mockImplementation((collection: string, options?: { filter?: string }) => {
    const filter = options?.filter ?? ''

    if (collection === 'camp_sessions') {
      const all = !filter.includes('session_type')
      // A typed read returns only the other sessions whose type it names.
      const named = (rows: unknown[]) =>
        rows.filter((r) =>
          filter.includes(`session_type = "${(r as { session_type: string }).session_type}"`)
        )
      if (filter.includes('2025'))
        return Promise.resolve(
          all
            ? [...prevSessions, ...prevOtherSessions]
            : [...prevSessions, ...named(prevOtherSessions)]
        )
      if (filter.includes('2026'))
        return Promise.resolve(
          all ? [...curSessions, ...curOtherSessions] : [...curSessions, ...named(curOtherSessions)]
        )
      return Promise.resolve([])
    }

    if (collection === 'config') {
      // Registration dates
      if (filter.includes('registration') && filter.includes('2025'))
        return Promise.resolve(prevRegDates)
      if (filter.includes('registration') && filter.includes('2026'))
        return Promise.resolve(curRegDates)

      // Grade/session_availability
      if (filter.includes('session_availability') && filter.includes('2025'))
        return Promise.resolve(prevGradeConfig)
      if (filter.includes('session_availability') && filter.includes('2026'))
        return Promise.resolve(curGradeConfig)

      // Budget
      if (filter.includes('budget') && filter.includes('2025'))
        return Promise.resolve(prevBudgetConfig)
      if (filter.includes('budget') && filter.includes('2026'))
        return Promise.resolve(curBudgetConfig)
    }

    return Promise.resolve([])
  })
}

// Lazy import to ensure mocks are in place
async function getComponent() {
  const mod = await import('./PopulateFromPreviousYear')
  return mod.PopulateFromPreviousYear
}

// ── Tests ────────────────────────────────────────────────────────────

describe('PopulateFromPreviousYear', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serveFacts()
    mapLoaded()
  })

  it('renders nothing when previous year has no sessions', async () => {
    setupMocks({ prevSessions: [] })

    const Component = await getComponent()
    const { container } = render(<Component />, { wrapper: createWrapper() })

    // Give queries time to settle
    await waitFor(() => {
      expect(mockGetFullList).toHaveBeenCalled()
    })

    // Component should render nothing
    expect(container.innerHTML).toBe('')
  })

  it('renders nothing when previous year has no config at all', async () => {
    setupMocks({
      prevRegDates: [],
      prevGradeConfig: [],
      prevBudgetConfig: [],
    })

    const Component = await getComponent()
    const { container } = render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(mockGetFullList).toHaveBeenCalled()
    })

    expect(container.innerHTML).toBe('')
  })

  it('shows banner when previous year config exists', async () => {
    setupMocks()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })
  })

  it('shows warning when current year has no sessions', async () => {
    setupMocks({ curSessions: [] })

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/no sessions found/i)).toBeInTheDocument()
    })

    // The preview button should be disabled
    const button = screen.getByRole('button', { name: /run a sync first/i })
    expect(button).toBeDisabled()
  })

  it('expands preview panel when button is clicked', async () => {
    setupMocks()
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    // Click the preview button
    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Should show the preview section heading (exact match to avoid matching description text)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /registration dates/i })).toBeInTheDocument()
    })
  })

  it('shows shifted registration dates in preview', async () => {
    setupMocks()
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // The shifted dates: 2024-11-10 → 2025-11-10
    await waitFor(() => {
      expect(screen.getByText(/2025-11-10/)).toBeInTheDocument()
    })
  })

  it('shows session grade config in preview', async () => {
    setupMocks()
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Should show the session grade config section heading
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /session grade config/i })).toBeInTheDocument()
    })
  })

  it('marks existing values as already set in preview', async () => {
    const curRegDates = [
      {
        id: 'cur_reg1',
        category: 'registration',
        subcategory: '2026',
        config_key: 'priority_reg_date',
        value: '2025-11-09',
      },
    ]
    setupMocks({ curRegDates })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Should indicate some items are already set (multiple cells may say this)
    await waitFor(() => {
      const alreadySetElements = screen.getAllByText(/already set/i)
      expect(alreadySetElements.length).toBeGreaterThan(0)
    })
  })

  it('disables Apply button when all values already exist', async () => {
    const curRegDates = makePrevRegDates().map((r) => ({
      ...r,
      id: `cur_${r.config_key}`,
      subcategory: '2026',
    }))
    const curGradeConfig = makePrevGradeConfig().map((r) => ({
      ...r,
      id: `cur_${r.config_key}`,
      subcategory: '2026',
    }))
    const curBudgetConfig = makePrevBudgetConfig().map((r) => ({
      ...r,
      id: `cur_${r.config_key}`,
      subcategory: '2026',
    }))

    setupMocks({ curRegDates, curGradeConfig, curBudgetConfig })
    // Every price last year had is already set this year.
    serveFacts({ current: [priceRow(1001, 3500), priceRow(1002, 7000)] })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    await waitFor(() => {
      const applyButton = screen.getByRole('button', { name: /nothing to populate/i })
      expect(applyButton).toBeDisabled()
    })
  })

  it('creates config records when Apply is clicked', async () => {
    setupMocks()
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /registration dates/i })).toBeInTheDocument()
    })

    const applyButton = screen.getByRole('button', { name: /apply/i })
    await user.click(applyButton)

    // Should call create for each new config record
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalled()
    })
  })

  it('invalidates session availability after Apply (kindred cache-gap audit risk 3)', async () => {
    // PopulateFromPreviousYear writes to the same `session_availability` config
    // category the Session Availability metrics endpoint reads. Without this
    // invalidation, the board shows stale grade/threshold config for up to the
    // query's staleTime after a populate.
    setupMocks()
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    const mockYearContext: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026, 2025, 2024],
      isTransitioning: false,
      isYearReady: true,
    }

    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <CurrentYearContext value={mockYearContext}>{children}</CurrentYearContext>
      </QueryClientProvider>
    )

    const Component = await getComponent()
    render(<Component />, { wrapper: Wrapper })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /registration dates/i })).toBeInTheDocument()
    })

    const applyButton = screen.getByRole('button', { name: /apply/i })
    await user.click(applyButton)

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: queryKeys.sessionAvailabilityRoot() })
      )
    })
  })

  // Populate writes budget + registration config, both of which the forecast
  // endpoint reads — and forecast responses sit in the API's 2 h server-side
  // metrics_cache. The server cache must be cleared, BEFORE the forecast
  // refetch fires, or the refetch just reads the stale cached body.
  async function applyPopulate(queryClient: QueryClient) {
    setupMocks()
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const mockYearContext: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026, 2025, 2024],
      isTransitioning: false,
      isYearReady: true,
    }
    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <CurrentYearContext value={mockYearContext}>{children}</CurrentYearContext>
      </QueryClientProvider>
    )

    const Component = await getComponent()
    render(<Component />, { wrapper: Wrapper })
    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: /preview/i }))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /registration dates/i })).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: /apply/i }))
  }

  const forecastInvalidated = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.some(
      (c) =>
        JSON.stringify((c[0] as { queryKey?: unknown }).queryKey) ===
        JSON.stringify(queryKeys.forecastRoot())
    )

  it('clears the server metrics cache before refetching forecast after Apply', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    let releaseServerInvalidate: () => void = () => {}
    vi.mocked(globalThis.fetch).mockImplementation((input) => {
      if (String(input) === '/api/metrics/cache/invalidate') {
        return new Promise<Response>((resolve) => {
          releaseServerInvalidate = () => resolve(new Response('{"cleared":1}'))
        })
      }
      return Promise.resolve(new Response('{}'))
    })

    await applyPopulate(queryClient)

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/metrics/cache/invalidate',
        expect.objectContaining({ method: 'POST' })
      )
    )
    // Server cache still clearing — a forecast refetch now would read stale data.
    expect(forecastInvalidated(invalidateSpy)).toBe(false)

    releaseServerInvalidate()
    await waitFor(() => expect(forecastInvalidated(invalidateSpy)).toBe(true))
    // Analytics › Today reads the same goals and beds (#3207 PR 8)
    expect(
      invalidateSpy.mock.calls.some(
        (c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey) === '["metrics","today"]'
      )
    ).toBe(true)
  })

  it('still invalidates forecast when the server cache clear fails', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    vi.mocked(globalThis.fetch).mockImplementation((input) =>
      String(input) === '/api/metrics/cache/invalidate'
        ? Promise.reject(new Error('network down'))
        : Promise.resolve(new Response('{}'))
    )

    await applyPopulate(queryClient)

    await waitFor(() => expect(forecastInvalidated(invalidateSpy)).toBe(true))
  })

  it('skips creating records that already exist', async () => {
    // priority_reg_date already exists for 2026
    const curRegDates = [
      {
        id: 'cur_reg1',
        category: 'registration',
        subcategory: '2026',
        config_key: 'priority_reg_date',
        value: '2025-11-09',
      },
    ]
    setupMocks({ curRegDates })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /registration dates/i })).toBeInTheDocument()
    })

    const applyButton = screen.getByRole('button', { name: /apply/i })
    await user.click(applyButton)

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalled()
    })

    // Verify priority_reg_date was NOT created (it already exists)
    const createCalls = mockCreate.mock.calls
    const createdKeys = createCalls.map(
      (call: unknown[]) => (call[0] as Record<string, unknown>)['config_key']
    )
    expect(createdKeys).not.toContain('priority_reg_date')
  })

  it('shows summary counts in preview', async () => {
    setupMocks()
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Should show how many items will be created
    await waitFor(() => {
      // 3 reg dates + 2 grade configs + 1 budget = 6 items to create
      // (plus threshold if present in the mock data)
      const toCreateText = screen.getByText(/to create/i)
      expect(toCreateText).toBeInTheDocument()
    })
  })

  // Session lineages PR3: a renamed session pairs through its lineage map, not its name.
  const renamed = (curName: string) => ({
    prevSessions: [
      {
        cm_id: 9100005,
        name: 'Session C',
        session_type: 'main',
        year: 2025,
        start_date: '2025-06-10',
      },
    ],
    curSessions: [
      {
        cm_id: 9100004,
        name: curName,
        session_type: 'main',
        year: 2026,
        start_date: '2026-06-10',
      },
    ],
    prevGradeConfig: [
      {
        id: 'prev_grade_c',
        category: 'session_availability',
        subcategory: '2025',
        config_key: '9100005',
        value: { min_grade: 2, max_grade: 5, capacity_override: null },
      },
    ],
    prevRegDates: [],
    prevBudgetConfig: [],
  })

  const openPreview = async () => {
    const user = userEvent.setup()
    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })
    await user.click(screen.getByRole('button', { name: /preview/i }))
  }

  it('shows previous session name for a renamed session paired through its lineage', async () => {
    setupMocks(renamed('Session C2'))
    mapLoaded([
      { year: 2026, cm_id: 9100004, key: 'SUM:C' },
      { year: 2025, cm_id: 9100005, key: 'SUM:C' },
    ])

    await openPreview()

    // Should show the previous session name in parens
    await waitFor(() => {
      expect(screen.getByText(/was Session C\b/)).toBeInTheDocument()
    })
    expect(screen.getByText('alias')).toBeInTheDocument()
  })

  // Owner pick B: the "(was …)" name sits on a smaller muted line under the session name, so a
  // long old name never widens the Session column and squeezes the others.
  const expectAliasOnSecondLine = (sessionName: string, previousName: string) => {
    const alias = screen.getByText(`(was ${previousName})`)
    expect(alias.tagName).toBe('DIV')
    expect(alias).toHaveClass('text-muted-foreground', 'text-xs', 'font-normal')
    const cell = alias.closest('td')
    expect(cell?.firstChild?.textContent).toBe(sessionName)
  }

  it("puts a renamed session's old name on a second line in the session tables", async () => {
    setupMocks(renamed('Session C2'))
    mapLoaded([
      { year: 2026, cm_id: 9100004, key: 'SUM:C' },
      { year: 2025, cm_id: 9100005, key: 'SUM:C' },
    ])

    await openPreview()

    await waitFor(() => {
      expect(screen.getByText(/was Session C\b/)).toBeInTheDocument()
    })
    expectAliasOnSecondLine('Session C2', 'Session C')
  })

  it('does not pair a new id with last year by name', async () => {
    setupMocks(renamed('Session C'))
    mapLoaded([
      { year: 2026, cm_id: 9100004 },
      { year: 2025, cm_id: 9100005 },
    ])

    await openPreview()

    await waitFor(() => {
      expect(screen.getByText(/1 unmatched session/)).toBeInTheDocument()
    })
    expect(screen.queryByText('Session Grade Config')).not.toBeInTheDocument()
  })

  it('builds no preview until the lineage map has loaded', async () => {
    setupMocks()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)

    await openPreview()

    // The sessions and config are in; only the map is missing
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /preview/i })).toBeEnabled()
    })
    expect(screen.queryByText(/to create/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Session Grade Config')).not.toBeInTheDocument()
  })

  it('says the lineage map failed, with Try again that refetches it, instead of an empty preview', async () => {
    setupMocks()
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)

    await openPreview()

    await waitFor(() => {
      expect(screen.getByText(/Failed to load session pairing data: timeout/)).toBeInTheDocument()
    })
    expect(screen.queryByText(/to create/i)).not.toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('uses update instead of create for items with existingRecordId', async () => {
    // Current year has grade config records with all-null values (empty but existing)
    const curGradeConfig = [
      {
        id: 'cur_grade1',
        category: 'session_availability',
        subcategory: '2026',
        config_key: '1001',
        value: { min_grade: null, max_grade: null, capacity_override: null },
      },
    ]

    setupMocks({
      curGradeConfig,
      prevRegDates: [],
      prevBudgetConfig: [],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    mockUpdate.mockResolvedValue({ id: 'cur_grade1' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /session grade config/i })).toBeInTheDocument()
    })

    const applyButton = screen.getByRole('button', { name: /apply/i })
    await user.click(applyButton)

    await waitFor(() => {
      // Should use update for the existing empty record, not create
      expect(mockUpdate).toHaveBeenCalledWith('cur_grade1', expect.any(Object))
    })

    // Should NOT have called create for this item
    const createCalls = mockCreate.mock.calls
    const createdKeys = createCalls.map(
      (call: unknown[]) => (call[0] as Record<string, unknown>)['config_key']
    )
    expect(createdKeys).not.toContain('1001')
  })

  it('displays unmatched session names in summary', async () => {
    // Current year has sessions that don't exist in previous year
    const curSessions = [
      ...makeCurSessions(),
      {
        cm_id: 9001,
        name: 'Brand New Session',
        session_type: 'main',
        year: 2026,
        start_date: '2026-07-01',
      },
      {
        cm_id: 9002,
        name: 'Quest Extended',
        session_type: 'quest',
        year: 2026,
        start_date: '2026-07-15',
      },
    ]

    setupMocks({ curSessions })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Should show the unmatched session names
    await waitFor(() => {
      expect(screen.getByText(/Brand New Session/)).toBeInTheDocument()
      expect(screen.getByText(/Quest Extended/)).toBeInTheDocument()
    })
  })

  it('treats current config with all-null values as populatable', async () => {
    // Current year has grade config records but all values are null
    const curGradeConfig = [
      {
        id: 'cur_grade1',
        category: 'session_availability',
        subcategory: '2026',
        config_key: '1001',
        value: { min_grade: null, max_grade: null, capacity_override: null },
      },
      {
        id: 'cur_grade2',
        category: 'session_availability',
        subcategory: '2026',
        config_key: '1002',
        value: { min_grade: null, max_grade: null, capacity_override: null },
      },
    ]

    setupMocks({ curGradeConfig })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })

    await waitFor(() => {
      expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument()
    })

    const previewButton = screen.getByRole('button', { name: /preview/i })
    await user.click(previewButton)

    // Grade items should show as "new" (populatable), not "already set"
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /session grade config/i })).toBeInTheDocument()
    })

    // All grade items should be marked "new" not "already set"
    const newBadges = screen.getAllByText('new')
    expect(newBadges.length).toBeGreaterThanOrEqual(2) // both sessions
  })

  it("import carries a teen-type session's grades and goal like any session row", async () => {
    const teen = (year: number) => [
      {
        cm_id: 4005,
        name: 'Winter Retreat',
        session_type: 'teen',
        year,
        start_date: `${year}-12-26`,
      },
    ]
    setupMocks({
      prevOtherSessions: teen(2025),
      curOtherSessions: teen(2026),
      prevGradeConfig: [
        {
          id: 'prev_teen_grade',
          category: 'session_availability',
          subcategory: '2025',
          config_key: '4005',
          value: { min_grade: 9, max_grade: 12, capacity_override: null },
        },
      ],
      prevBudgetConfig: [
        {
          id: 'prev_teen_budget',
          category: 'budget',
          subcategory: '2025',
          config_key: 'session_4005',
          value: { participant_goal: 40 },
        },
      ],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))
    await user.click(await screen.findByRole('button', { name: /^apply/i }))

    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ config_key: '4005', category: 'session_availability' })
      )
    )
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ config_key: 'session_4005', category: 'budget' })
    )
  })

  it("import carries last year's prices", async () => {
    setupMocks()
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))

    expect(await screen.findByRole('heading', { name: /session fees/i })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^apply/i }))

    // Prices go through the endpoint, never into config rows.
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const [url, init] = putCalls()[0] as [string, RequestInit]
    expect(url).toBe('/api/season-facts/2026/session-prices')
    expect(JSON.parse(init.body as string)).toEqual({
      prices: [
        { cm_id: 1001, price: 3400, family_rate_standard: null, family_rate_infant: null },
        { cm_id: 1002, price: 6800, family_rate_standard: null, family_rate_infant: null },
      ],
    })
    // The budget row carries the goal and no fee.
    const budget = mockCreate.mock.calls.find(
      (c) => (c[0] as Record<string, unknown>)['category'] === 'budget'
    )
    expect(budget).toBeDefined()
    expect((budget![0] as { value: unknown }).value).toEqual({ participant_goal: 150 })
    expect(JSON.stringify(mockCreate.mock.calls)).not.toContain('session_fee')
  })

  it('imports no prices into a locked season, and says so', async () => {
    setupMocks()
    serveFacts({ locked: true })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))

    expect(await screen.findByText(/session fees are locked/i)).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^apply/i }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalled())
    expect(putCalls()).toHaveLength(0)
  })

  it("import carries every section's prices, shaped by the session's type, and skips a read-only or hidden target", async () => {
    const other = (year: number) => [
      { cm_id: 4001, name: 'Family Weekend 1', session_type: 'family', year },
      { cm_id: 4002, name: 'Family Weekend 2', session_type: 'family', year },
      { cm_id: 4003, name: 'Adult Weekend', session_type: 'adult', year },
      { cm_id: 4004, name: 'Bar Mitzvah Weekend', session_type: 'bmitzvah', year },
      { cm_id: 4005, name: 'Winter Retreat', session_type: 'teen', year },
      { cm_id: 4006, name: 'Not Running Weekend', session_type: 'adult', year },
      { cm_id: 4007, name: 'Cancelled Weekend', session_type: 'adult', year },
      { cm_id: 4008, name: 'Visitor Holder', session_type: 'other', year },
    ]
    // Scan decision 4 (owner, approved): an id CampMinder reused for a session of another type carries no fee.
    const reused = (year: number, session_type: string) => [
      { cm_id: 4009, name: 'Reused Id', session_type, year },
    ]
    setupMocks({
      prevOtherSessions: [...other(2025), ...reused(2025, 'adult')],
      curOtherSessions: [...other(2026), ...reused(2026, 'bmitzvah')],
    })
    serveFacts({
      previous: [
        priceRow(1001, 3400),
        priceRow(1002, 6800),
        priceRow(4001, null, { family_rate_standard: 450, family_rate_infant: 120 }),
        // A price on a family session cannot be carried (the server takes rates there): skipped.
        priceRow(4002, 999),
        priceRow(4003, 300),
        priceRow(4004, 300),
        priceRow(4005, 700),
        priceRow(4006, 310),
        priceRow(4007, 310),
        priceRow(4008, 310),
        priceRow(4009, 310),
      ],
      current: [
        priceRow(1001),
        priceRow(1002),
        priceRow(4001),
        priceRow(4002),
        priceRow(4003),
        priceRow(4004),
        priceRow(4005),
        priceRow(4006, null, { not_running: true }),
        priceRow(4007, null, { cancelled: true }),
        priceRow(4008, null, { placeholder: true }),
        priceRow(4009),
      ],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))
    expect(await screen.findByRole('heading', { name: /session fees/i })).toBeInTheDocument()
    expect(screen.getByText('Family Weekend 1')).toBeInTheDocument()
    expect(screen.queryByText('Family Weekend 2')).toBeNull()
    for (const name of [
      'Not Running Weekend',
      'Cancelled Weekend',
      'Visitor Holder',
      'Reused Id',
    ]) {
      expect(screen.queryByText(name)).toBeNull()
    }
    await user.click(await screen.findByRole('button', { name: /^apply/i }))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: unknown[]
    }
    const none = { family_rate_standard: null, family_rate_infant: null }
    expect(body.prices).toEqual([
      { cm_id: 1001, price: 3400, ...none },
      { cm_id: 1002, price: 6800, ...none },
      { cm_id: 4001, price: null, family_rate_standard: 450, family_rate_infant: 120 },
      { cm_id: 4003, price: 300, ...none },
      { cm_id: 4004, price: 300, ...none },
      { cm_id: 4005, price: 700, ...none },
    ])
  })

  it("carries a renamed session's prices through the same lineage pairing as its session match", async () => {
    // Family Camp weekends are lineage sessions too: a weekend CampMinder files under a new id and a
    // new name this season pairs with last year's only through its lineage row, never by name.
    setupMocks({
      prevOtherSessions: [
        { cm_id: 4101, name: 'Family Weekend 1', session_type: 'family', year: 2025 },
        { cm_id: 4102, name: 'Family Weekend 2', session_type: 'family', year: 2025 },
      ],
      curOtherSessions: [
        { cm_id: 4201, name: 'Family Weekend One', session_type: 'family', year: 2026 },
        { cm_id: 4202, name: 'Family Weekend 2', session_type: 'family', year: 2026 },
      ],
    })
    mapLoaded([
      ...KEPT_IDS,
      { year: 2025, cm_id: 4101, key: 'FC:1' },
      { year: 2026, cm_id: 4201, key: 'FC:1' },
      // Same name, new id, no lineage row: a new session, so no fee carries
      { year: 2025, cm_id: 4102, type: 'family' },
      { year: 2026, cm_id: 4202, type: 'family' },
    ])
    serveFacts({
      previous: [
        priceRow(1001, 3400),
        priceRow(1002, 6800),
        priceRow(4101, null, { family_rate_standard: 450, family_rate_infant: 120 }),
        priceRow(4102, null, { family_rate_standard: 460, family_rate_infant: 130 }),
      ],
      current: [priceRow(1001), priceRow(1002), priceRow(4201), priceRow(4202)],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))
    expect(await screen.findByRole('heading', { name: /session fees/i })).toBeInTheDocument()
    expect(screen.getByText(/was Family Weekend 1/)).toBeInTheDocument()
    // Owner pick B: the fee table's old name sits on its own line under the session name too
    const feeAlias = screen.getByText('(was Family Weekend 1)')
    expect(feeAlias.tagName).toBe('DIV')
    expect(feeAlias).toHaveClass('text-muted-foreground', 'text-xs', 'font-normal')
    expect(feeAlias.closest('td')?.firstChild?.textContent).toBe('Family Weekend One')
    await user.click(await screen.findByRole('button', { name: /^apply/i }))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: unknown[]
    }
    const none = { family_rate_standard: null, family_rate_infant: null }
    expect(body.prices).toEqual([
      { cm_id: 1001, price: 3400, ...none },
      { cm_id: 1002, price: 6800, ...none },
      { cm_id: 4201, price: null, family_rate_standard: 450, family_rate_infant: 120 },
    ])
  })

  it('carries no fee across an id the lineage map files under two different sessions', async () => {
    // Scan decision 4 on the prices PR, now through the lineage: CampMinder reused the id for
    // another kind of session, so the map holds the two seasons under different lineages.
    setupMocks({
      prevOtherSessions: [{ cm_id: 4009, name: 'Reused Id', session_type: 'teen', year: 2025 }],
      curOtherSessions: [{ cm_id: 4009, name: 'Reused Id', session_type: 'bmitzvah', year: 2026 }],
    })
    mapLoaded([
      ...KEPT_IDS,
      { year: 2025, cm_id: 4009, type: 'teen' },
      { year: 2026, cm_id: 4009, type: 'bmitzvah' },
    ])
    serveFacts({
      previous: [priceRow(1001, 3400), priceRow(1002, 6800), priceRow(4009, 700)],
      current: [priceRow(1001), priceRow(1002), priceRow(4009)],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const user = userEvent.setup()

    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))
    expect(await screen.findByRole('heading', { name: /session fees/i })).toBeInTheDocument()
    expect(screen.queryByText('Reused Id')).toBeNull()
    await user.click(await screen.findByRole('button', { name: /^apply/i }))

    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: Array<{ cm_id: number }>
    }
    expect(body.prices.map((p) => p.cm_id)).toEqual([1001, 1002])
  })

  // ── Registration follow-ups (2026-12-18) ──

  const openAndApply = async () => {
    const user = userEvent.setup()
    const Component = await getComponent()
    render(<Component />, { wrapper: createWrapper() })
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: /preview/i }))
    const apply = await screen.findByRole('button', { name: /^apply/i })
    return { user, apply }
  }

  it('never carries an AG fee: AG sessions are not fee targets, kept id or new', async () => {
    // AG sessions ride with their parent (`parent_id`): their fee is the parent's (owner, 2026-12-18).
    const ag = (cm_id: number, year: number) => ({
      cm_id,
      name: `AG Cabin ${cm_id}`,
      session_type: 'ag',
      parent_id: 1002,
      year,
      start_date: `${year}-06-20`,
    })
    setupMocks({
      prevSessions: [...makePrevSessions(), ag(2001, 2025)],
      curSessions: [...makeCurSessions(), ag(2001, 2026), ag(2002, 2026)],
    })
    serveFacts({
      previous: [
        priceRow(1001, 3400),
        priceRow(1002, 6800),
        { ...priceRow(2001, 6800), inherits_from: 1002 },
      ],
      current: [
        priceRow(1001),
        priceRow(1002),
        { ...priceRow(2001), inherits_from: 1002 },
        { ...priceRow(2002), inherits_from: 1002 },
      ],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const { user, apply } = await openAndApply()
    const fees = screen.getByRole('heading', { name: /session fees/i }).parentElement!
    expect(fees.textContent).not.toContain('AG Cabin')
    await user.click(apply)
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: Array<{ cm_id: number }>
    }
    expect(body.prices.map((p) => p.cm_id)).toEqual([1001, 1002])
  })

  it('skips a half-filled Family Camp row, lists it with the reason, and carries the rest (a)', async () => {
    setupMocks({
      prevOtherSessions: [
        { cm_id: 4001, name: 'Family Weekend 1', session_type: 'family', year: 2025 },
        { cm_id: 4002, name: 'Family Weekend 2', session_type: 'family', year: 2025 },
      ],
      curOtherSessions: [
        { cm_id: 4001, name: 'Family Weekend 1', session_type: 'family', year: 2026 },
        { cm_id: 4002, name: 'Family Weekend 2', session_type: 'family', year: 2026 },
      ],
    })
    serveFacts({
      previous: [
        priceRow(1001, 3400),
        priceRow(1002, 6800),
        priceRow(4001, null, { family_rate_standard: 450, family_rate_infant: 120 }),
        priceRow(4002, null, { family_rate_standard: 450 }),
      ],
      current: [priceRow(1001), priceRow(1002), priceRow(4001), priceRow(4002)],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const { user, apply } = await openAndApply()
    expect(screen.getByText(/not imported/i)).toBeInTheDocument()
    expect(
      screen.getByText(
        /Family Weekend 2: last year had a fee but no infant fee; Family Camp needs both/
      )
    ).toBeInTheDocument()
    await user.click(apply)
    await waitFor(() => expect(putCalls()).toHaveLength(1))
    const body = JSON.parse((putCalls()[0]![1] as RequestInit).body as string) as {
      prices: Array<{ cm_id: number }>
    }
    expect(body.prices.map((p) => p.cm_id)).toEqual([1001, 1002, 4001])
  })

  it('fills a budget row that holds only the old fee in place, keeping the fee, never a second row (c)', async () => {
    setupMocks({
      curBudgetConfig: [
        {
          id: 'cur_budget1',
          category: 'budget',
          subcategory: '2026',
          config_key: 'session_1001',
          value: { session_fee: 3500 },
        },
      ],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    mockUpdate.mockResolvedValue({ id: 'cur_budget1' })
    const { user, apply } = await openAndApply()
    await user.click(apply)
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('cur_budget1', {
        value: { session_fee: 3500, participant_goal: 150 },
      })
    )
    expect(
      mockCreate.mock.calls.some(
        (c) => (c[0] as { config_key: string }).config_key === 'session_1001'
      )
    ).toBe(false)
  })

  it('carries the SCIT and TLI grade ranges (d)', async () => {
    const teenGrades = { min_grade: 11, max_grade: 12, capacity_override: null }
    setupMocks({
      prevGradeConfig: [
        ...makePrevGradeConfig(),
        {
          id: 'prev_grade_scit',
          category: 'session_availability',
          subcategory: '2025',
          config_key: 'type_scit',
          value: teenGrades,
        },
      ],
    })
    mockCreate.mockResolvedValue({ id: 'new_rec' })
    const { user, apply } = await openAndApply()
    await user.click(apply)
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith({
        category: 'session_availability',
        subcategory: '2026',
        config_key: 'type_scit',
        value: teenGrades,
      })
    )
  })

  it("reads this year's config under the keys every writer refreshes (b)", async () => {
    setupMocks()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    })
    const mockYearContext: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026, 2025, 2024],
      isTransitioning: false,
      isYearReady: true,
    }
    const Component = await getComponent()
    render(
      <QueryClientProvider client={queryClient}>
        <CurrentYearContext value={mockYearContext}>
          <Component />
        </CurrentYearContext>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText(/populate from 2025/i)).toBeInTheDocument())
    for (const category of ['registration', 'session_availability', 'budget'])
      expect(queryClient.getQueryState(queryKeys.populateConfig(category, 2026, ''))).toBeDefined()
  })
})
