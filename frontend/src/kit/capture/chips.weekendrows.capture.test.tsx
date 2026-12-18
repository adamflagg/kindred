// Capture proof for family `chip` (03b, commit A): Family Camp roster rows, details panel and header chips.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { CabinWeekendChip } from '../../components/weekend/CabinWeekendChip'
import { FamilyDetailsPanel } from '../../components/weekend/FamilyDetailsPanel'
import { HouseholdRosterRow } from '../../components/weekend/HouseholdRosterRow'
import { PushWriteInsEntry } from '../../components/weekend/PushWriteInsEntry'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
  useHouseholdJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))

vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: () => ({
    history: [],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
  }),
}))

const preview = { data: undefined as unknown }
vi.mock('../../hooks/usePushPreview', () => ({
  usePushPreview: () => ({ data: preview.data, isPending: false, error: null }),
}))
vi.mock('../../components/weekend/PushWriteInsModal', () => ({ PushWriteInsModal: () => null }))

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 101,
    display_name: 'Johnson',
    family_name: 'The Johnson Family',
    adults: [{ adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' }],
    children: [
      { person_cm_id: 9001, display_name: 'Noah Johnson', last_name: 'Johnson', age: 8, grade: 3 },
    ],
    party_size: 2,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    is_merged_slot: false,
    is_returning: true,
    flags: { needs_power: true },
    ...overrides,
  }
}

function client(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

describe('chip capture 03b: Family Camp rows and header', () => {
  it('components/weekend/HouseholdRosterRow.tsx:165 returning, first-time, merged slot', () => {
    const { container } = render(
      <table>
        <tbody>
          <HouseholdRosterRow party={party()} showRequests={false} onOpen={vi.fn()} />
          <HouseholdRosterRow
            party={party({ household_cm_id: 102, display_name: 'Garcia', is_returning: false })}
            showRequests={false}
            onOpen={vi.fn()}
          />
          <HouseholdRosterRow
            party={party({ household_cm_id: 103, display_name: 'Smith', is_merged_slot: true })}
            showRequests={false}
            onOpen={vi.fn()}
          />
        </tbody>
      </table>
    )
    expectFixture('chip', 'household-roster-row-returning-first-merged', normalisedHtml(container))
  })

  it('components/weekend/FamilyDetailsPanel.tsx:192 merged slot', () => {
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <FamilyDetailsPanel
            party={party({ is_merged_slot: true })}
            year={2026}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('chip', 'family-details-panel-merged-slot', normalisedHtml(document.body))
  })

  it('components/weekend/PushWriteInsEntry.tsx:107 the count, 0 and 4', () => {
    const row = {
      unit_id: 'u',
      unit_code: 'u',
      unit_name: 'u',
      occupant_name: 'Kitchen crew',
      note: '',
      party_size: null,
      sleeps: null,
    }
    const view = (rowsCount: number) => ({
      year: 2026,
      session_cm_id: 1000001,
      scenario: 's',
      digest: 'd'.repeat(64),
      buildings:
        rowsCount === 0
          ? []
          : [
              {
                key: 'yurt-5',
                label: 'yurt-5',
                cls: 'add',
                live: [],
                draft: Array(rowsCount).fill(row),
              },
            ],
    })
    preview.data = view(0)
    const zero = render(
      <PushWriteInsEntry year={2026} sessionCmId={1000001} scenario="scn" canManage />
    )
    const zeroHtml = normalisedHtml(zero.container)
    zero.unmount()
    preview.data = view(4)
    const four = render(
      <PushWriteInsEntry year={2026} sessionCmId={1000001} scenario="scn" canManage />
    )
    expectFixture('chip', 'push-write-ins-entry-zero', zeroHtml)
    expectFixture('chip', 'push-write-ins-entry-four', normalisedHtml(four.container))
  })

  it('components/weekend/CabinWeekendChip.tsx:15 one and three', () => {
    const { container } = render(
      <div>
        <CabinWeekendChip count={1} onClick={() => {}} />
        <CabinWeekendChip count={3} onClick={() => {}} />
      </div>
    )
    expectFixture('chip', 'cabin-weekend-chip-one-three', normalisedHtml(container))
  })
})
