// Commit A for plan 04 (tables, Family Camp lodging admin): aliases, units and weekend status.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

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
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../components/admin/lodging/LodgingAreasDrawer', () => ({
  LodgingAreasDrawer: () => <div>AREAS DRAWER</div>,
}))

Element.prototype.scrollIntoView = vi.fn()

import { LodgingAliasesPanel } from '../../components/admin/lodging/LodgingAliasesPanel'
import { LodgingUnitsPanel } from '../../components/admin/lodging/LodgingUnitsPanel'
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
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Family Camp lodging tables', () => {
  it('lodging-aliases-panel', async () => {
    vi.useRealTimers()
    const { container } = render(<LodgingAliasesPanel />, { wrapper })
    await waitFor(() => screen.getByText('North Lodge - Whole'), CAPTURE_WAIT)
    expectFixture('table', 'lodging-aliases-panel', tablesOf(container))
  })

  it('lodging-units-panel', async () => {
    vi.useRealTimers()
    const { container } = render(<LodgingUnitsPanel />, { wrapper })
    await waitFor(() => screen.getByText('Cabin A'), CAPTURE_WAIT)
    // One area folded and one open (with a building and its room), so each row kind is drawn.
    fireEvent.click(screen.getByRole('button', { name: /South Zone/ }))
    expectFixture('table', 'lodging-units-panel', tablesOf(container))
  })
})
