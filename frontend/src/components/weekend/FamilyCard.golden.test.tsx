/**
 * Render-identical pin for kindred#2532's extract. Recorded on main BEFORE
 * `PartyMarks` existed: the board card now shares its marks with the Roster
 * tab, and must still print byte for byte what it printed.
 *
 * `FamilyCardPreview`, not `FamilyCard`: the same two halves inside a plain
 * frame, without dnd-kit's per-mount ids in the output.
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { FamilyCardPreview } from './FamilyCard'

const CABIN = {
  code: 'cabin-3',
  name: 'Cabin 3',
  bathroom: 'none',
  power_coverage: 'all',
  fridge_coverage: 'none',
  ramp_coverage: 'none',
} as unknown as LodgingUnitRow

const FAMILY: RosterPartyRow = {
  grain: 'household',
  household_cm_id: 1000001,
  display_name: 'The Voss Household',
  adults: [
    { adult_number: 1, display_name: 'Quiana Voss' },
    { adult_number: 2, display_name: 'Jasper Voss' },
  ],
  children: [{ person_cm_id: 1200001, display_name: 'Shiloh Voss', last_name: 'Voss', age: 8 }],
  party_size: 3,
  is_returning: true,
  last_year_cabin: 'Cabin 4',
}

const GUEST: RosterPartyRow = {
  grain: 'person',
  person_cm_id: 1100001,
  display_name: 'Indigo Arakawa',
  adults: [{ adult_number: 1, display_name: 'Indigo Arakawa', age: 51 }],
  children: [],
  party_size: 1,
  is_returning: false,
  last_year_cabin: 'Creekside Yurt',
}

const CASES: ReadonlyArray<
  readonly [
    string,
    RosterPartyRow,
    { sessionType: string; unit?: LodgingUnitRow; shared?: boolean },
  ]
> = [
  [
    'family-every-mark',
    {
      ...FAMILY,
      share: {
        preference: 'yes_share',
        proximity: ['with', 'similar_ages', 'near'],
        wants_with_named: true,
        eligibility: 'open',
        request_blocks: [
          {
            source_field: 'Shared-request',
            authorship: 'family',
            entries: [{ text: 'Happy to share', contributors: [] }],
          },
        ],
      },
      flags: {
        needs_private_bathroom: true,
        needs_power: true,
        needs_fridge: true,
        needs_step_free: true,
        needs_accommodation: true,
        has_child_under_two: true,
        has_bed_exempt_child: true,
      },
      effective_bathroom: 'none',
    },
    { sessionType: 'family', unit: CABIN },
  ],
  [
    'family-declined-in-a-shared-cabin',
    { ...FAMILY, share: { preference: 'no_share', eligibility: 'declined' } },
    { sessionType: 'family', unit: CABIN, shared: true },
  ],
  [
    'family-one-adult-first-time',
    {
      ...FAMILY,
      adults: [{ adult_number: 1, display_name: 'Priya Thornquist' }],
      is_returning: false,
      flags: { has_child_under_two: true },
    },
    { sessionType: 'family' },
  ],
  [
    'lone-adult-reg-on-a-family-weekend',
    { ...GUEST, display_name: 'Alistair Bhatt', adult_reg: true },
    { sessionType: 'family', unit: CABIN },
  ],
  [
    'adult-guest-with-jotform',
    {
      ...GUEST,
      flags: { needs_private_bathroom: true, needs_power: true },
      effective_bathroom: 'none',
      bunking_request: {
        state: 'request',
        current_text: 'Soledad Upchurch',
        coming_with: ['solo', 'friends'],
        changed: true,
        versions: [],
      } as unknown as NonNullable<RosterPartyRow['bunking_request']>,
    },
    { sessionType: 'adult', unit: CABIN },
  ],
  ['adult-guest-jotform-withheld', GUEST, { sessionType: 'adult' }],
]

describe('FamilyCard — render-identical golden (kindred#2532 extract)', () => {
  it.each(CASES)('%s', async (name, party, { sessionType, unit, shared }) => {
    const { container } = render(
      <FamilyCardPreview
        party={party}
        unit={unit}
        sharedSlot={shared ?? false}
        sessionType={sessionType}
      />
    )
    await expect(container.innerHTML).toMatchFileSnapshot(
      `./__golden__/family-card.${name}.golden.txt`
    )
  })
})
