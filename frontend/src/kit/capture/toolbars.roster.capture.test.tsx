// Commit A for plan 06 (toolbars): the Family Camp roster's filter row, plain and with a need picked.
// Mocks follow tables.roster.capture.test.tsx and components/weekend/HouseholdRosterTable.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { HouseholdRosterTable } from '../../components/weekend/HouseholdRosterTable'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'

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

describe('plan 06 capture: roster filter row', () => {
  it('roster-filters and roster-filters-active', () => {
    const { container } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Settled Family', unit_name: 'Ridge A' }),
          party({
            display_name: 'Needs Family',
            household_cm_id: 2000002,
            flags: {
              needs_private_bathroom: true,
              needs_power: true,
              needs_accommodation: false,
              accommodation_is_mandatory: false,
              has_infant: false,
            },
          }),
        ]}
      />,
      { wrapper }
    )
    const rowOf = (): Element => {
      const first = need(container.querySelector('button[aria-pressed]'), 'need chip')
      return need(first.closest('[class~="mb-3"]'), 'roster row')
    }
    expectFixture('toolbar', 'roster-filters', outer(rowOf()))
    fireEvent.click(need(container.querySelector('button[aria-pressed]'), 'need chip'))
    expectFixture('toolbar', 'roster-filters-active', outer(rowOf()))
  })
})
