// Capture proof for family `state` (07a, commit A): config-table loading and saving, and the
// populate-from-previous-year apply. The mock shapes follow the components' own tests.
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { PopulateFromPreviousYear } from '../../components/admin/PopulateFromPreviousYear'
import { SessionConfigTable } from '../../components/admin/SessionConfigTable'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

const never = () => new Promise<never>(() => {})
const mockGetFullList = vi.hoisted(() => vi.fn())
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
    collection: (name: string) => ({
      getFullList: (...args: unknown[]) => mockGetFullList(name, ...args),
      create: () => new Promise(() => {}),
      update: () => new Promise(() => {}),
    }),
    autoCancellation: vi.fn(),
  },
}))
const mockFetchWithAuth = vi.hoisted(() => vi.fn())
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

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

// SessionConfigTable reads the collections in a fixed order per read of getFullList.
const SESSIONS = [
  {
    cm_id: 1001,
    name: 'Starter Camp',
    session_type: 'main',
    start_date: '2026-06-10',
    year: 2026,
    parent_id: null,
  },
  {
    cm_id: 1002,
    name: 'Session 2',
    session_type: 'main',
    start_date: '2026-06-15',
    year: 2026,
    parent_id: null,
  },
]

beforeEach(() => {
  mockGetFullList.mockReset()
  mockFetchWithAuth.mockReset()
  serveFacts({
    previous: [priceRow(1001, 3400), priceRow(1002, 6800)],
    current: [priceRow(1001, 3500), priceRow(1002, 7000)],
  })
})

describe('state capture: session config table', () => {
  it('SessionConfigTable loading', () => {
    mockGetFullList.mockReturnValue(never())
    renderCapture(<SessionConfigTable />)
    const el = screen.getByText('Loading session config...')
    expectFixture(
      'state',
      'session-config-table-loading',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
  it('SessionConfigTable saving', async () => {
    mockGetFullList
      .mockResolvedValueOnce(SESSIONS)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    renderCapture(<SessionConfigTable />)
    await screen.findByText('Starter Camp', undefined, CAPTURE_WAIT)
    const inputs = screen.getAllByRole('spinbutton')
    await userEvent.type(inputs[2] as HTMLElement, '100')
    await userEvent.click(screen.getByRole('button', { name: /save config/i }))
    const btn = await screen.findByRole('button', { name: /saving/i }, CAPTURE_WAIT)
    expectFixture('state', 'session-config-table-saving', normalisedOuterHtml(btn))
  })
})

describe('state capture: populate from previous year', () => {
  it('PopulateFromPreviousYear applying', async () => {
    setupMocks()
    renderCapture(<PopulateFromPreviousYear />)
    await screen.findByText(/populate from 2025/i, undefined, CAPTURE_WAIT)
    await userEvent.click(screen.getByRole('button', { name: /preview/i }))
    await screen.findByRole('heading', { name: /registration dates/i }, CAPTURE_WAIT)
    await userEvent.click(screen.getByRole('button', { name: /apply/i }))
    const btn = (await screen.findByText(/applying/i, undefined, CAPTURE_WAIT)).closest(
      'button'
    ) as HTMLElement
    expectFixture('state', 'populate-from-previous-year-applying', normalisedOuterHtml(btn))
  })
})
