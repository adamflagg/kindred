// Commit A for plan 13 (weekend group): the weekend lander, the household journey rail and dot,
// and the map popover key/value lists, pinned on the unmigrated code.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import type {
  HouseholdJourney,
  HouseholdJourneyRow,
  LodgingUnitRow,
  RosterPartyRow,
} from '../../types/lodging'
import type { MapUnit } from '../../components/weekend/mapModel'
import { MapUnitPopover } from '../../components/weekend/MapUnitPopover'
import { HouseholdJourneyCard } from '../../components/weekend/HouseholdJourneyCard'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'

const summaryQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }
const journeyResult = {
  value: { data: undefined, isLoading: false, error: null } as {
    data: HouseholdJourney | undefined
    isLoading: boolean
    error: Error | null
  },
}
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => summaryQuery,
  useHouseholdJourney: () => journeyResult.value,
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
  useYear: () => 2026,
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

const { default: WeekendSessionList } = await import('../../pages/WeekendSessionList')

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

const counts = {
  parties_total: 60,
  parties_assigned: 50,
  parties_unassigned: 10,
  units_family_available: 79,
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: weekend', () => {
  it('lander: the weekend list box, one weekend in each of the four statuses', () => {
    summaryQuery.data = {
      year: 2026,
      weekends: [
        {
          session: {
            session_id: 'sess_1',
            session_cm_id: 1000001,
            name: 'Family Camp 1',
            session_type: 'family',
            start_date: '2026-05-22 07:00:00.000Z',
            end_date: '2026-05-25 07:00:00.000Z',
          },
          counts,
        },
        {
          session: {
            session_id: 'sess_2',
            session_cm_id: 1000002,
            name: 'Family Camp 2',
            session_type: 'family',
            start_date: '2026-06-30 07:00:00.000Z',
            end_date: '2026-07-03 07:00:00.000Z',
          },
          counts,
        },
        {
          session: {
            session_id: 'sess_3',
            session_cm_id: 1000003,
            name: "Women's Weekend",
            session_type: 'adult',
            start_date: '2026-10-15 07:00:00.000Z',
            end_date: '2026-10-18 07:00:00.000Z',
          },
          counts,
        },
        {
          session: {
            session_id: 'sess_4',
            session_cm_id: 1000004,
            name: "Men's Weekend",
            session_type: 'adult',
            start_date: '2026-11-05 07:00:00.000Z',
            end_date: '2026-11-08 07:00:00.000Z',
            status: 'cancelled',
          },
          counts,
        },
      ],
    }
    const view = render(<WeekendSessionList />, { wrapper })
    const box = view.container.querySelector('div.overflow-hidden.rounded-xl.border-stone-200')
    if (!box) throw new Error('lander box not found')
    expectFixture('lander', 'weekend-session-list', normalisedOuterHtml(box))
    // Kit capture 02b: the same element is also the stone-xl card surface.
    expectFixture('card', 'weekend-session-list-375', normalisedOuterHtml(box))
  })

  it('timeline: the household journey rail and dots', () => {
    const journeyRow = (overrides: Partial<HouseholdJourneyRow>): HouseholdJourneyRow => ({
      year: 2025,
      housing: 'placed',
      cabin_name: 'Cedar Lodge - Room 2',
      adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
      children: [
        {
          person_cm_id: 1000001,
          display_name: 'Emma Johnson',
          last_name: 'Johnson',
          age: 9,
          grade: 4,
        },
      ],
      ...overrides,
    })
    journeyResult.value = {
      data: {
        household_cm_id: 2000001,
        family_name: '',
        years: [
          journeyRow({ year: 2026 }),
          journeyRow({ year: 2025 }),
          journeyRow({ year: 2024, cabin_name: 'Birch Lodge - Room 1' }),
        ],
      },
      isLoading: false,
      error: null,
    }
    const view = render(
      <MemoryRouter>
        <HouseholdJourneyCard householdCmId={2000001} currentYear={2026} />
      </MemoryRouter>
    )
    expectFixture('timeline', 'household-journey', normalisedHtml(view.container))
    // Kit capture 02b: the card surface and its band, as drawn at the root.
    expectFixture(
      'card',
      'household-journey-card-426',
      normalisedOuterHtml(view.container.firstElementChild as Element)
    )
  })

  it('keyvalue: the map popover unit and building lists', () => {
    const unit = (overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow => ({
      unit_id: 'u1',
      code: 'cedar-1',
      name: 'Cedar 1',
      area_code: 'CG',
      area_name: 'Cedar Grove',
      sleeps: 2,
      bathroom: 'shared',
      bathroom_group: '',
      near_bathhouse: false,
      has_power: false,
      has_ac: false,
      has_fridge: false,
      is_accessible: false,
      power_coverage: 'none',
      ac_coverage: 'none',
      fridge_coverage: 'none',
      has_ramp: '',
      ramp_coverage: 'none',
      is_confirmed: false,
      is_active: true,
      is_container: false,
      inventory_class: 'family_pool',
      shareability: 'single_party',
      family_available_override: null,
      reason: '',
      is_family_available: true,
      map_x: 0.4,
      map_y: 0.5,
      ...overrides,
    })
    const party = (name: string): RosterPartyRow => ({
      grain: 'household',
      household_cm_id: 9001,
      person_cm_id: 0,
      display_name: name,
      adults: [],
      children: [],
      party_size: 3,
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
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
    })
    const mapUnit = (u: LodgingUnitRow, parties: RosterPartyRow[] = []): MapUnit => ({
      unit: u,
      parties,
      consent: null,
      hue: 'hsl(160 45% 42%)',
      buildingCode: u.code,
      roomCount: 1,
      capacity: u.sleeps ?? null,
      spanWidth: 0,
      x: 0.4,
      y: 0.5,
    })

    const single = render(
      <MapUnitPopover
        units={[mapUnit(unit(), [party('Johnson')])]}
        hue="hsl(160 45% 42%)"
        onOpenParty={vi.fn()}
      />
    )
    expectFixture(
      'keyvalue',
      'map-unit-popover-unit',
      normalisedOuterHtml(single.container.querySelector('dl')!)
    )
    single.unmount()
    const building = render(
      <MapUnitPopover
        units={[
          mapUnit(unit({ unit_id: 'u1', code: 'cedar-back', name: 'Cedar Lodge Back' }), [
            party('Johnson'),
          ]),
          mapUnit(unit({ unit_id: 'u2', code: 'cedar-loft', name: 'Cedar Lodge Loft' })),
        ]}
        hue="hsl(160 45% 42%)"
        onOpenParty={vi.fn()}
      />
    )
    expectFixture(
      'keyvalue',
      'map-unit-popover-building',
      normalisedOuterHtml(building.container.querySelector('dl')!)
    )
  })
})
