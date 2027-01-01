// Commit A for plan 01, Weekend group: the need filter, the year-members weekend tabs, the unplaced queue's filter
// chips and the Assign modal's group chips, pinned on the unmigrated code. Mocks follow the call sites' own
// tests (HouseholdRosterTable, HouseholdYearMembersModal, FloatingUnplacedBadge, AssignFamilyModal).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { AssignFamilyModal } from '../../components/weekend/AssignFamilyModal'
import { FloatingUnplacedBadge } from '../../components/weekend/FloatingUnplacedBadge'
import { HouseholdRosterTable } from '../../components/weekend/HouseholdRosterTable'
import { HouseholdYearMembersModal } from '../../components/weekend/HouseholdYearMembersModal'
import type { HouseholdJourneyRow, LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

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
vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
}))

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 101,
    display_name: 'The Johnson Family',
    sort_name: 'Johnson',
    adults: [{ adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' }],
    children: [{ person_cm_id: 9001, display_name: 'Noah Johnson', age: 8, grade: 3 }],
    party_size: 3,
    unit_code: '',
    unit_name: '',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    ...overrides,
  }
}

const needy = party({
  household_cm_id: 202,
  sort_name: 'Bennett',
  children: [{ person_cm_id: 9102, display_name: 'Liam Bennett', age: 7, grade: 2 }],
  flags: { needs_private_bathroom: true },
})

function unit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'ridge-1',
    name: 'Ridge 1',
    sleeps: 4,
    bathroom: 'none',
    has_power: false,
    power_coverage: 'none',
    has_ac: false,
    has_fridge: false,
    has_shared_fridge: false,
    fridge_coverage: 'none',
    has_ramp: '',
    ramp_coverage: 'none',
    is_confirmed: true,
    is_active: true,
    is_container: false,
    is_family_available: true,
    ...overrides,
  }
}

describe('plan 01 capture: Weekend switches', () => {
  it('switch: the roster need filter, one need picked', () => {
    render(<HouseholdRosterTable year={2026} parties={[party(), needy]} />, { wrapper })
    const first = document.querySelector('button[aria-pressed]')
    expect(first).not.toBeNull()
    fireEvent.click(first!)
    const buttons = document.querySelectorAll('button[aria-pressed]')
    expect(buttons.length).toBeGreaterThan(1)
    expectFixture('switch', 'roster-need-filter', normalisedOuterHtml(first!.parentElement!))
  })

  it('switch: the year-members weekend tabs', () => {
    const FC1 = {
      session_cm_id: 940000009,
      name: 'Family Camp 1: Memorial Day Weekend',
      start_date: '2025-05-23',
    }
    const FC4 = {
      session_cm_id: 940000011,
      name: 'Family Camp 4: Labor Day Weekend',
      start_date: '2025-09-05',
    }
    const row: HouseholdJourneyRow = {
      year: 2025,
      housing: 'placed',
      cabin_name: 'Cedar Lodge - Room 2',
      adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
      sessions: [FC1, FC4],
      children: [
        {
          person_cm_id: 1000001,
          display_name: 'Emma Johnson',
          last_name: 'Johnson',
          age: 9,
          grade: 4,
          session_cm_ids: [940000009, 940000011],
        },
        {
          person_cm_id: 1000002,
          display_name: 'Liam Johnson',
          last_name: 'Johnson',
          age: 7,
          grade: 2,
          session_cm_ids: [940000009],
        },
      ],
    }
    render(
      <MemoryRouter>
        <HouseholdYearMembersModal
          isOpen
          onClose={vi.fn()}
          row={row}
          familyLabel="The Johnson Family"
        />
      </MemoryRouter>
    )
    expectFixture(
      'switch',
      'year-members-weekends',
      normalisedOuterHtml(screen.getByTestId('year-members-weekend-tabs'))
    )
  })

  it('switch: the unplaced queue filters on a family weekend, one chip picked', async () => {
    render(<FloatingUnplacedBadge parties={[party(), needy]} onOpenParty={vi.fn()} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: /unplaced parties/i }))
    const row = screen.getByTestId('unplaced-filters')
    const enabled = within(row)
      .getAllByRole('button')
      .find((button) => !(button as HTMLButtonElement).disabled)
    expect(enabled).toBeDefined()
    await userEvent.click(enabled!)
    expectFixture('switch', 'unplaced-filters-family', normalisedOuterHtml(row))
  })

  it('switch: the unplaced queue filters on an adult weekend, with the age order', async () => {
    const guest = party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 9201,
      display_name: 'Maya Park',
      sort_name: 'Park',
      adults: [{ adult_number: 1, display_name: 'Maya Park', age: 28.4 }],
      children: [],
      party_size: 1,
    })
    render(<FloatingUnplacedBadge parties={[guest]} onOpenParty={vi.fn()} sessionType="adult" />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /unplaced parties/i }))
    expectFixture(
      'switch',
      'unplaced-filters-adult',
      normalisedOuterHtml(screen.getByTestId('unplaced-filters'))
    )
  })

  it('switch: the Assign modal group chips, one chip picked', async () => {
    render(
      <AssignFamilyModal
        isOpen
        onClose={vi.fn()}
        unit={unit()}
        parties={[needy, party()]}
        units={[]}
        occupants={2}
        onSelect={vi.fn()}
        onWriteIn={vi.fn()}
      />
    )
    const chips = screen.getByTestId('assign-group-chips')
    await userEvent.click(within(chips).getByRole('button', { name: /bathroom in unit/i }))
    expectFixture('switch', 'assign-group-chips', normalisedOuterHtml(chips))
  })
})
