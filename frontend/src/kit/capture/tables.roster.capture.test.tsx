// Commit A for plan 04 (tables, Family Camp roster): both grains, every attention band.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { HouseholdRosterTable } from '../../components/weekend/HouseholdRosterTable'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: () => ({
    history: [],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useWeekendRoster', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useWeekendRoster')>()
  return {
    ...actual,
    useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  }
})
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  const displayName = overrides.display_name ?? 'The Johnson Family'
  return {
    grain: 'household',
    household_cm_id: 2000001,
    person_cm_id: 0,
    display_name: displayName,
    adults: [{ adult_number: 1, display_name: displayName, relationship: 'Parent' }],
    children: [{ person_cm_id: 1000001, display_name: 'Emma Johnson', age: 9, grade: 4 }],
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
    ...overrides,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('HouseholdRosterTable', () => {
  it('household-roster-table', () => {
    const { container } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Settled Family', unit_name: 'Ridge A' }),
          party({ display_name: 'Waiting Family', unit_name: '', household_cm_id: 2000002 }),
          party({
            display_name: 'Unverified Family',
            unit_name: 'Ridge B',
            household_cm_id: 2000003,
            share: {
              preference: 'yes_share',
              preference_raw: 'Open to sharing',
              proximity: [],
              request_text: 'Near the Garcia family',
            },
            flags: {
              needs_private_bathroom: true,
              needs_power: true,
              needs_accommodation: true,
              accommodation_is_mandatory: false,
              has_infant: true,
            },
          }),
        ]}
      />,
      { wrapper }
    )
    expectFixture('table', 'household-roster-table', tablesOf(container))
  })

  it('household-roster-table-person', () => {
    const { container } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            grain: 'person',
            display_name: 'Olivia Chen',
            children: [],
            household_cm_id: 0,
            person_cm_id: 1000005,
            unit_name: 'Ridge A',
          }),
          party({
            grain: 'person',
            display_name: 'Riley Sam',
            children: [],
            household_cm_id: 0,
            person_cm_id: 1000006,
          }),
        ]}
      />,
      { wrapper }
    )
    expectFixture('table', 'household-roster-table-person', tablesOf(container))
  })
})
