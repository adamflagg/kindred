// Capture proof for family `chip` (03b, commit A): the family card's share-wording chip and the
// housing-need detail chips (Jotform Yes / No, Blocker).
import { DndContext } from '@dnd-kit/core'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { FamilyCard } from '../../components/weekend/FamilyCard'
import { HousingNeedDetails } from '../../components/weekend/HousingNeedDetails'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    permissions: [],
    isAdmin: false,
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({
    data: { bathroom_explain: '', accommodation_explain: 'Needs level ground.' },
    isLoading: false,
    error: null,
  }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
}))

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: ({ children }: { children: ReactNode }) => <>{children}</>,
  }
})

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 101,
    display_name: 'Johnson',
    adults: [{ adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' }],
    children: [
      { person_cm_id: 9001, display_name: 'Noah Johnson', age: 8, grade: 3 },
      { person_cm_id: 9002, display_name: 'Ava Johnson', age: 5, grade: 0 },
    ],
    party_size: 4,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    ...overrides,
  }
}

function adult(flags: NonNullable<RosterPartyRow['flags']>): RosterPartyRow {
  return {
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000004,
    display_name: 'Olivia Chen',
    flags,
  }
}

const says = (need: 'accommodation' | 'cpap', registration: string, jotform: string) => ({
  need,
  registration,
  jotform,
  submitted_at: '2026-08-31 09:00:00',
})

function blank(flags: Record<string, boolean>) {
  return {
    grain: 'household',
    household_cm_id: 1000001,
    children: [],
    adults: [],
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      needs_fridge: false,
      needs_step_free: false,
      has_infant: false,
      has_child_under_two: false,
      ...flags,
    },
  } as never
}

describe('chip capture 03b: weekend family card and housing needs', () => {
  it('components/weekend/FamilyCard.tsx:233 the declined share-wording chip', () => {
    const { container } = render(
      <DndContext>
        <FamilyCard
          party={party({
            share: {
              preference: 'no_share',
              proximity: [],
              request_text: '',
              eligibility: 'declined',
              eligibility_source: 'form',
            },
          })}
          sharedSlot={true}
          onOpen={vi.fn()}
        />
      </DndContext>
    )
    expectFixture('chip', 'family-card-declined-share-chip', normalisedHtml(container))
  })

  it('components/weekend/HousingNeedDetails.tsx:182 Jotform yes and no', () => {
    const { container } = render(
      <div>
        <HousingNeedDetails
          party={adult({ needs_accommodation: true })}
          householdCmId={null}
          year={2026}
          jotformSays={[says('accommodation', 'Yes', 'No')]}
          sourceTag="Registration"
        />
        <HousingNeedDetails
          party={adult({ needs_accommodation: true })}
          householdCmId={null}
          year={2026}
          jotformSays={[says('accommodation', 'No', 'Yes')]}
          sourceTag="Registration"
        />
      </div>
    )
    expectFixture('chip', 'housing-need-details-jotform-yes-no', normalisedHtml(container))
  })

  it('components/weekend/HousingNeedDetails.tsx:476 blocker', () => {
    const { container } = render(
      <HousingNeedDetails
        party={blank({ needs_accommodation: true, accommodation_is_mandatory: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    expectFixture('chip', 'housing-need-details-blocker', normalisedHtml(container))
  })
})
