// Capture proof for family `button` (12b, commit A): the two forestSaveDim faces of Populate from previous
// year (the Preview toggle and the Apply button), drawn from the UNMIGRATED code. Harness copied from
// tables.populate.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

// Track which collection is being queried
const mockGetFullList = vi.fn()
const mockCreate = vi.fn()
const mockUpdate = vi.fn()

// Sessions pair with last year's through the lineage map: the fixtures keep ids 1001 and 1002 in
// both seasons, each on its id lineage.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../test/lineageFixtures')
  const kept = [2025, 2026].flatMap((year) => [
    { year, cm_id: 1001 },
    { year, cm_id: 1002 },
  ])
  return { useSessionLineages: vi.fn(() => loadedLineages(lineageMap(kept))) }
})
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

const { PopulateFromPreviousYear } = await import('../../components/admin/PopulateFromPreviousYear')

beforeEach(() => {
  vi.clearAllMocks()
  serveFacts()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('button capture 12b: populate from previous year', () => {
  it('PopulateFromPreviousYear.tsx:375 preview and :499 apply (KIT_BTN since C2)', async () => {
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
    render(<PopulateFromPreviousYear />, { wrapper: createWrapper() })
    await waitFor(() => screen.getByText(/populate from 2025/i), CAPTURE_WAIT)
    const preview = screen.getByRole('button', { name: /preview/i })
    expectFixture('button', 'populate-from-previous-year-375', snip([preview]))
    await userEvent.setup().click(preview)
    await waitFor(
      () => screen.getByRole('heading', { name: /session grade config/i }),
      CAPTURE_WAIT
    )
    expectFixture(
      'button',
      'populate-from-previous-year-499',
      snip([screen.getByRole('button', { name: /apply/i })])
    )
  })
})
