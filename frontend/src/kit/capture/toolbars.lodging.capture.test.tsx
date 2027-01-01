// Commit A for plan 06 (toolbars): the lodging units and aliases intro rows, the aliases filter row, the
// units bulk bar and the friend-group bulk bar, pinned on the unmigrated code. Mocks follow
// tables.lodging.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

const listLodgingAliases = vi.fn()
const listLodgingUnits = vi.fn()
const listLodgingAreas = vi.fn()

vi.mock('../../services/lodgingCrud', () => ({
  listLodgingAliases: (...args: unknown[]) => listLodgingAliases(...args),
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAreas: (...args: unknown[]) => listLodgingAreas(...args),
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

const sessionsQuery = {
  data: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
}
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => sessionsQuery,
}))

Element.prototype.scrollIntoView = vi.fn()

import { LodgingAliasesPanel } from '../../components/admin/lodging/LodgingAliasesPanel'
import { LodgingUnitsPanel } from '../../components/admin/lodging/LodgingUnitsPanel'
import { UnitBulkBar } from '../../components/admin/lodging/UnitBulkBar'
import { FriendGroupActionBar } from '../../components/weekend/FriendGroupActionBar'
import type { RosterPartyRow } from '../../types/lodging'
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
  availableYears: [2026],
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  listLodgingAliases.mockReset().mockResolvedValue(ALIAS_ROWS)
  listLodgingAreas.mockReset().mockResolvedValue(AREAS)
  listLodgingUnits.mockReset().mockResolvedValue(UNITS)
  sessionsQuery.data = {
    year: 2026,
    sessions: [
      {
        session_id: 'sess_2',
        session_cm_id: 1000002,
        name: "Women's Weekend",
        session_type: 'adult',
        start_date: '2026-10-15 07:00:00.000Z',
        end_date: '2026-10-18 07:00:00.000Z',
        status: 'cancelled',
      },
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

function household(name: string, id: number): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: id,
    person_cm_id: 0,
    display_name: name,
    adults: [{ adult_number: 1, display_name: name, relationship: 'Parent' }],
    children: [{ person_cm_id: id + 100, display_name: 'Emma Johnson', age: 9, grade: 4 }],
    party_size: 2,
    unit_code: '',
    unit_name: '',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    share: { preference: 'unknown', preference_raw: '', proximity: [], request_text: '' },
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  }
}

describe('plan 06 capture: Family Camp lodging toolbars', () => {
  it('lodging-units-intro', async () => {
    vi.useRealTimers()
    render(<LodgingUnitsPanel />, { wrapper })
    const intro = await screen.findByText(
      /Amenity values seeded from historical occupancy/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture(
      'toolbar',
      'lodging-units-intro',
      outer(need(intro.parentElement, 'units intro row'))
    )
  })

  it('lodging-aliases-intro and lodging-aliases-filter', async () => {
    vi.useRealTimers()
    render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => screen.getByText('North Lodge - Whole'), CAPTURE_WAIT)
    const intro = screen.getByText(/A wrong string, unit, or year window here/)
    expectFixture(
      'toolbar',
      'lodging-aliases-intro',
      outer(need(intro.parentElement, 'aliases intro row'))
    )
    const filter = screen.getByLabelText('Filter aliases')
    expectFixture(
      'toolbar',
      'lodging-aliases-filter',
      outer(need(filter.closest('[class~="min-h-[30px]"]'), 'aliases filter row'))
    )
  })

  it('unit-bulk-bar', () => {
    render(<UnitBulkBar count={3} onConfirm={vi.fn()} onClear={vi.fn()} />)
    expectFixture(
      'toolbar',
      'unit-bulk-bar',
      outer(need(screen.getByText('3 selected').parentElement, 'bar'))
    )
  })

  it('friend-group-bar (one household, then two)', () => {
    const props = {
      name: '',
      onNameChange: vi.fn(),
      color: '#6366f1',
      onColorChange: vi.fn(),
      onClear: vi.fn(),
      onCreate: vi.fn(),
      isPending: false,
      groups: [],
      onAddToGroup: vi.fn(),
      isAddingToGroup: false,
    }
    const one = render(
      <FriendGroupActionBar {...props} selected={[household('The Johnson Family', 2000001)]} />,
      { wrapper }
    )
    expectFixture(
      'toolbar',
      'friend-group-bar-one',
      outer(
        need(one.container.querySelector('[data-testid="friend-group-action-bar"]'), 'friend bar')
      )
    )
    one.unmount()
    const two = render(
      <FriendGroupActionBar
        {...props}
        selected={[
          household('The Johnson Family', 2000001),
          household('The Garcia Family', 2000002),
        ]}
      />,
      { wrapper }
    )
    expectFixture(
      'toolbar',
      'friend-group-bar-two',
      outer(
        need(two.container.querySelector('[data-testid="friend-group-action-bar"]'), 'friend bar')
      )
    )
  })
})
