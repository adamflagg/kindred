// Kit capture 02b (cards): Family Camp lodging admin card surfaces: registry panels, the cabin
// conflict queue, the roll-forward panel and the attribution row. Mocks follow
// tables.lodging.capture.test.tsx and each component's own test; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const listLodgingAliases = vi.fn()
const listLodgingUnits = vi.fn()
const listLodgingAreas = vi.fn()
const listCabinConflicts = vi.fn()
const mockFetchWithAuth = vi.fn()

vi.mock('../../services/lodgingCrud', () => ({
  listLodgingAliases: (...args: unknown[]) => listLodgingAliases(...args),
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAreas: (...args: unknown[]) => listLodgingAreas(...args),
  listCabinConflicts: (...args: unknown[]) => listCabinConflicts(...args),
  dismissCabinConflict: vi.fn(),
  createLodgingAlias: vi.fn(),
  updateLodgingAlias: vi.fn(),
  deleteLodgingAlias: vi.fn(),
  deactivateLodgingUnit: vi.fn(),
  confirmLodgingUnits: vi.fn(),
  createLodgingUnit: vi.fn(),
  updateLodgingUnit: vi.fn(),
  setWeekendSessionStatus: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../components/admin/lodging/LodgingAreasDrawer', () => ({
  LodgingAreasDrawer: () => <div>AREAS DRAWER</div>,
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const sessionsQuery = {
  data: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
}
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => sessionsQuery,
}))

Element.prototype.scrollIntoView = vi.fn()

import { CabinConflictQueue } from '../../components/admin/lodging/CabinConflictQueue'
import { LodgingAliasesPanel } from '../../components/admin/lodging/LodgingAliasesPanel'
import { LodgingUnitsPanel } from '../../components/admin/lodging/LodgingUnitsPanel'
import { SeasonRollForwardPanel } from '../../components/admin/lodging/SeasonRollForwardPanel'
import { SessionAttributionRow } from '../../components/admin/lodging/SessionAttributionRow'
import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import type { SessionAttributionQueueItem } from '../../hooks/useSessionAttributionQueue'
import { CAPTURE_WAIT } from './wait'

const ALIAS_ROWS = [
  {
    id: 'a1',
    alias_string: 'North Lodge - Whole',
    member_units: ['u1', 'u2'],
    valid_from_year: 2025,
    valid_to_year: 0,
    source_field: 'Family Camp Cabin',
    notes: '',
    expand: {
      member_units: [
        { id: 'u1', name: 'North Lodge Front', code: 'north-lodge-front' },
        { id: 'u2', name: 'North Lodge Back', code: 'north-lodge-back' },
      ],
    },
  },
  {
    id: 'a2',
    alias_string: 'CabinA (legacy label)',
    member_units: ['u3'],
    valid_from_year: 0,
    valid_to_year: 0,
    source_field: '',
    notes: '',
    expand: { member_units: [{ id: 'u3', name: 'Cabin A', code: 'cabin-a' }] },
  },
  {
    id: 'a3',
    alias_string: 'Old Hall',
    member_units: ['u4'],
    valid_from_year: 0,
    valid_to_year: 2024,
    source_field: '',
    notes: '',
    expand: { member_units: [{ id: 'u4', name: 'Old Hall', code: 'old-hall' }] },
  },
]

const AREAS = [
  { id: 'area_2', name: 'South Zone', code: 'SOUTH', map_x: 0, map_y: 0, sort_order: 2 },
  { id: 'area_1', name: 'North Zone', code: 'NORTH', map_x: 0, map_y: 0, sort_order: 1 },
]

function unit(over: Record<string, unknown>) {
  return {
    area: 'area_1',
    name: 'Cabin A',
    code: 'cabin-a',
    parent_unit: '',
    map_x: 0,
    map_y: 0,
    sleeps: 0,
    beds: null,
    bathroom: 'none',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    has_tub: false,
    has_crib: false,
    has_changing_table: false,
    has_shared_fridge: false,
    inventory_class: 'family_pool',
    is_confirmed: false,
    is_active: true,
    is_container: false,
    notes: '',
    ...over,
  }
}

const UNITS = [
  unit({ id: 'u1', name: 'Cabin A', code: 'cabin-a', area: 'area_1', sleeps: 0 }),
  unit({
    id: 'u2',
    name: 'North Lodge',
    code: 'north-lodge',
    area: 'area_2',
    sleeps: 7,
    is_confirmed: true,
    is_container: true,
  }),
  unit({ id: 'u3', name: 'Cabin B', code: 'cabin-b', area: 'area_1', sleeps: 4 }),
  unit({
    id: 'u4',
    name: 'Cabin B Loft',
    code: 'cabin-b-loft',
    area: 'area_1',
    sleeps: 2,
    parent_unit: 'u3',
  }),
]

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026, 2027],
  isTransitioning: false,
  isYearReady: true,
}

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentYearContext.Provider value={YEAR_CONTEXT}>{children}</CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

const CONFLICT = {
  id: 'c1',
  rawValue: 'Cabin B',
  personCmId: 1000002,
  adultName: 'Samuel Johnson',
  weekends: [{ sessionCmId: 1000101, name: 'Family Camp 3', sessionType: 'family' }],
}

const ROLL_PLAN = {
  from_year: 2025,
  to_year: 2026,
  areas_to_create: 3,
  units_to_create: 12,
  areas_present: 1,
  units_present: 2,
  unit_codes: ['cabin-a'],
  skipped_codes: [],
}

const ATTRIBUTION: SessionAttributionQueueItem = {
  id: 'q1',
  rawValue: 'Willow 1',
  sourceField: 'Family Camp Cabin',
  householdCmId: 2000001,
  personCmId: 0,
  occurrences: 3,
  firstSeen: '2026-08-18 00:00:00.000Z',
  lastSeen: '2026-08-23 00:00:00.000Z',
  resolvedUnitNames: ['Willow 1'],
  candidates: [
    {
      sessionCmId: 940000010,
      short: 'Family Camp 2',
      dateRange: 'Aug 20–23, 2026',
      isSuggested: true,
    },
    {
      sessionCmId: 940000012,
      short: 'Family Camp 6',
      dateRange: 'Sep 24–27, 2026',
      isSuggested: false,
    },
  ],
  isStale: false,
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  listLodgingAliases.mockReset().mockResolvedValue(ALIAS_ROWS)
  listLodgingAreas.mockReset().mockResolvedValue(AREAS)
  listLodgingUnits.mockReset().mockResolvedValue(UNITS)
  listCabinConflicts.mockReset().mockResolvedValue([CONFLICT])
  mockFetchWithAuth.mockReset().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve(ROLL_PLAN),
  })
  sessionsQuery.data = {
    year: 2026,
    sessions: [
      {
        session_id: 'sess_1',
        session_cm_id: 1000001,
        name: 'Family Camp 1',
        session_type: 'family',
        start_date: '2026-05-22 07:00:00.000Z',
        end_date: '2026-05-25 07:00:00.000Z',
        status: 'active',
      },
    ],
  }
})
afterEach(() => {
  vi.useRealTimers()
})

describe('card surfaces: lodging admin', () => {
  it('card-lodging-aliases-panel', async () => {
    const { container } = render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => screen.getByText('North Lodge - Whole'), CAPTURE_WAIT)
    fireEvent.click(screen.getByRole('button', { name: /New alias/ }))
    await waitFor(() => {
      if (screen.queryByText('Loading units…')) throw new Error('form still loading')
    }, CAPTURE_WAIT)
    const cards = Array.from(container.querySelectorAll('div.card-lodge'))
    const form = cards.find(
      (c) => c.classList.contains('p-4') && !c.classList.contains('overflow-x-auto')
    )
    const table = cards.find((c) => c.classList.contains('overflow-x-auto'))
    if (!form || !table) throw new Error('alias cards not found')
    expectFixture('card', 'lodging-aliases-panel-140', normalisedOuterHtml(form))
    expectFixture('card', 'lodging-aliases-panel-190', normalisedOuterHtml(table))
  })

  it('card-lodging-units-panel', async () => {
    const { container } = render(<LodgingUnitsPanel />, { wrapper })
    await waitFor(() => screen.getByText('Cabin A'), CAPTURE_WAIT)
    fireEvent.click(screen.getByRole('button', { name: /South Zone/ }))
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('units card not found')
    expectFixture('card', 'lodging-units-panel-370', normalisedOuterHtml(card))
  })

  it('card-weekend-status-panel', () => {
    const { container } = render(<WeekendStatusPanel />, { wrapper })
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('status card not found')
    expectFixture('card', 'weekend-status-panel-112', normalisedOuterHtml(card))
  })

  it('card-cabin-conflict-queue', async () => {
    const { container } = render(<CabinConflictQueue />, { wrapper })
    await screen.findByText(/CampMinder has a different cabin/, undefined, CAPTURE_WAIT)
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('conflict card not found')
    expectFixture('card', 'cabin-conflict-queue-98', normalisedOuterHtml(card))
  })

  it('card-season-roll-forward-panel', async () => {
    const { container } = render(<SeasonRollForwardPanel />, { wrapper })
    await screen.findByRole('button', { name: /carry.*forward/i }, CAPTURE_WAIT)
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('roll-forward card not found')
    expectFixture('card', 'season-roll-forward-panel-182', normalisedOuterHtml(card))
  })

  it('card-session-attribution-row', () => {
    const { container } = render(
      <SessionAttributionRow item={ATTRIBUTION} onConfirm={vi.fn()} isConfirming={false} />
    )
    const card = container.querySelector('div.card-lodge')
    if (!card) throw new Error('attribution card not found')
    expectFixture('card', 'session-attribution-row-153', normalisedOuterHtml(card))
  })
})
