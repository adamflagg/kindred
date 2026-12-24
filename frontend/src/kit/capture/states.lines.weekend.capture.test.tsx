// Capture proof for family `state` (07b, commit A): weekend and family camp empty and loading
// panels. Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import type { RosterPartyRow } from '../../types/lodging'

interface Query {
  data: unknown
  isLoading: boolean
  error: Error | null
}
const hooks = vi.hoisted(
  (): {
    summary: Query
    groups: Query & { isPending: boolean }
    medicalLoading: boolean
    journey: Query
  } => ({
    summary: { data: undefined, isLoading: false, error: null },
    groups: { data: { groups: [] }, isLoading: false, isPending: false, error: null },
    medicalLoading: true,
    journey: { data: undefined, isLoading: false, error: null },
  })
)
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => hooks.summary,
  useHouseholdMedical: () => ({ data: undefined, isLoading: hooks.medicalLoading, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
  useHouseholdJourney: () => hooks.journey,
}))
vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => hooks.groups,
  useFriendGroupMutations: () => ({
    createGroup: vi.fn(),
    updateGroup: vi.fn(),
    updateGroupAsync: vi.fn().mockResolvedValue({}),
    deleteGroup: vi.fn(),
    isPending: false,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
  useYear: () => 2026,
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

import { HouseholdJourneyCard } from '../../components/weekend/HouseholdJourneyCard'
import { HouseholdRosterTable } from '../../components/weekend/HouseholdRosterTable'
import { HouseholdYearMembersModal } from '../../components/weekend/HouseholdYearMembersModal'
import { HousingNeedDetails } from '../../components/weekend/HousingNeedDetails'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import WeekendSessionList from '../../pages/WeekendSessionList'

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  hooks.summary = { data: undefined, isLoading: false, error: null }
  hooks.groups = { data: { groups: [] }, isLoading: false, isPending: false, error: null }
  hooks.medicalLoading = true
  hooks.journey = { data: undefined, isLoading: false, error: null }
})

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 2000001,
    person_cm_id: 0,
    display_name: 'The Johnson Family',
    adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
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

describe('state capture: weekend panels', () => {
  it('WeekendSessionList empty', () => {
    hooks.summary = { data: { year: 2026, weekends: [] }, isLoading: false, error: null }
    render(<WeekendSessionList />, { wrapper })
    expectFixture(
      'state',
      'weekend-session-list-empty',
      normalisedOuterHtml(screen.getByText('No weekends found').parentElement as Element)
    )
  })
  it('HouseholdRosterTable empty', () => {
    render(<HouseholdRosterTable year={2026} parties={[]} />, { wrapper })
    expectFixture(
      'state',
      'household-roster-table-empty',
      normalisedOuterHtml(
        screen.getByText('No one is enrolled for this weekend.').parentElement as Element
      )
    )
  })
  it('HouseholdRosterTable no match', async () => {
    render(<HouseholdRosterTable year={2026} parties={[party()]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    expectFixture(
      'state',
      'household-roster-table-no-match',
      normalisedOuterHtml(
        screen.getByText(/No one matches the selected housing needs/).parentElement as Element
      )
    )
  })
  it('HouseholdJourneyCard no history', () => {
    hooks.journey = {
      data: { household_cm_id: 2000001, family_name: '', years: [] },
      isLoading: false,
      error: null,
    }
    render(<HouseholdJourneyCard householdCmId={2000001} currentYear={2026} />, { wrapper })
    expectFixture(
      'state',
      'household-journey-card-none',
      normalisedOuterHtml(
        screen.getByText('No family camp history on file').parentElement as Element
      )
    )
  })
  it('HousingNeedDetails loading', () => {
    render(<HousingNeedDetails party={party()} householdCmId={2000001} year={2026} />, {
      wrapper,
    })
    expectFixture(
      'state',
      'housing-need-details-loading',
      normalisedOuterHtml(screen.getByTestId('housing-need-loading'))
    )
  })
  it('WeekendFriendGroups no households', () => {
    hooks.groups = {
      data: {
        groups: [
          {
            group_id: 'g1',
            name: 'Pine Group',
            color: '#ec4899',
            members: [],
            origin: 'staff_manual',
          },
        ],
      },
      isLoading: false,
      isPending: false,
      error: null,
    }
    render(
      <WeekendFriendGroups
        year={2026}
        sessionCmId={1000001}
        parties={[party()]}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    expectFixture(
      'state',
      'weekend-friend-groups-no-households',
      normalisedOuterHtml(screen.getByText('No households in this group yet.'))
    )
  })
  // Scan follow-up (#3582): fixtures generated on the unmigrated base tree, asserted at head.
  it('WeekendFriendGroups no households enrolled (family and adult)', () => {
    const family = render(
      <WeekendFriendGroups
        year={2026}
        sessionCmId={1000001}
        parties={[]}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    expectFixture(
      'state',
      'weekend-friend-groups-no-households-enrolled',
      normalisedOuterHtml(screen.getByText(/No households are registered for this weekend yet/))
    )
    family.unmount()
    render(
      <WeekendFriendGroups
        year={2026}
        sessionCmId={1000001}
        parties={[]}
        canManage
        sessionType="adult"
      />,
      { wrapper }
    )
    expectFixture(
      'state',
      'weekend-friend-groups-adult-weekend',
      normalisedOuterHtml(screen.getByText(/Friend groups are authored at household grain/))
    )
  })
  it('WeekendFriendGroups no groups yet', () => {
    render(
      <WeekendFriendGroups
        year={2026}
        sessionCmId={1000001}
        parties={[party()]}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    expectFixture(
      'state',
      'weekend-friend-groups-none-yet',
      normalisedOuterHtml(
        screen.getByText('None yet. Pick two or more families below to make one.')
      )
    )
  })
  it('HouseholdYearMembersModal no members', () => {
    render(
      <HouseholdYearMembersModal
        isOpen
        onClose={vi.fn()}
        row={{ year: 2025, housing: 'placed', cabin_name: '', adults: [], children: [] }}
        familyLabel="The Johnson Family"
      />,
      { wrapper }
    )
    expectFixture(
      'state',
      'household-year-members-modal-none',
      normalisedOuterHtml(screen.getByText('No members on file for this year.'))
    )
    void fireEvent
  })
})
