import { render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CHIP_TONES } from '../../kit/chipLooks'
import type { RosterPartyRow } from '../../types/lodging'
import { HousingNeedDetails } from './HousingNeedDetails'

const DEFAULT_MEDICAL = {
  bathroom_explain: 'Grandmother cannot manage the walk at night.',
  accommodation_explain: '',
  cpap_info: '',
  special_needs_info: '',
  allergy_info: 'Tree nut',
  dietary_info: 'Vegetarian',
  physician_info: 'On file',
  additional_info: 'A birthday on Saturday',
  allergy_gate: 'yes',
  dietary_gate: 'yes',
  special_needs_gate: 'no',
  physician_gate: 'yes',
  cpap_gate: 'no',
}

// Mutable so individual tests can drive the fetch/permission/error axes
// without a fresh `vi.mock` factory per test -- the same closure-over-a-`let`
// shape `canRead` already used here.
let medical: typeof DEFAULT_MEDICAL
let medicalError: Error | null
let canRead: boolean
let medicalLoading: boolean
let personNarrative:
  { person_cm_id: number; year: number; accommodation_explain: string } | undefined
// OD-52: per-person words, keyed by CampMinder id, for a card holding several
// Adult Reg adults. A person absent here falls back to `personNarrative`.
let narrativeByPerson: Record<number, string>
const usePersonNeedNarrative = vi.fn((year: number, person: number | null, _enabled: boolean) => ({
  data:
    person !== null && narrativeByPerson[person] !== undefined
      ? { person_cm_id: person, year, accommodation_explain: narrativeByPerson[person] }
      : personNarrative,
  isLoading: false,
  error: null,
}))
const useHouseholdMedical = vi.fn(
  (_year: number, _household: number | null, _enabled: boolean) => ({
    data: medical,
    isLoading: medicalLoading,
    error: medicalError,
  })
)

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: (year: number, household: number | null, enabled: boolean) =>
    useHouseholdMedical(year, household, enabled),
  usePersonNeedNarrative: (year: number, person: number | null, enabled: boolean) =>
    usePersonNeedNarrative(year, person, enabled),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => canRead }),
}))

beforeEach(() => {
  medical = { ...DEFAULT_MEDICAL }
  medicalError = null
  canRead = true
  medicalLoading = false
  personNarrative = undefined
  narrativeByPerson = {}
  usePersonNeedNarrative.mockClear()
  useHouseholdMedical.mockClear()
})

function party(flags: Record<string, boolean>) {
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

describe('HousingNeedDetails', () => {
  it('renders one row per need, carrying the family words', () => {
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    expect(screen.getByText('Bathroom in unit')).toBeInTheDocument()
    expect(screen.getByText(/Grandmother cannot manage/)).toBeInTheDocument()
  })

  it('renders no gate pill', () => {
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    // Positive assertion first: a component returning null would also pass
    // the two negatives below, which is what made this test vacuous.
    expect(screen.getByText('Bathroom in unit')).toBeInTheDocument()
    expect(screen.queryByText('Yes')).not.toBeInTheDocument()
    expect(screen.queryByText('No')).not.toBeInTheDocument()
  })

  it('cuts allergies, dietary, physician and additional entirely', () => {
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    // Positive assertion first, for the same reason as the gate-pill test
    // above: the four negatives below would also pass a component that
    // rendered nothing at all.
    expect(screen.getByText('Bathroom in unit')).toBeInTheDocument()
    expect(screen.queryByText(/Tree nut/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Vegetarian/)).not.toBeInTheDocument()
    expect(screen.queryByText(/On file/)).not.toBeInTheDocument()
    expect(screen.queryByText(/birthday on Saturday/)).not.toBeInTheDocument()
  })

  it('keeps the need row but drops its words without bunking.manage', () => {
    canRead = false
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    expect(screen.getByText('Bathroom in unit')).toBeInTheDocument()
    expect(screen.queryByText(/Grandmother cannot manage/)).not.toBeInTheDocument()
  })

  it('renders nothing for a household that asked for nothing', () => {
    const { container } = render(
      <HousingNeedDetails party={party({})} householdCmId={1000001} year={2026} />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('promotes the blocker above everything', () => {
    render(
      <HousingNeedDetails
        party={party({
          needs_accommodation: true,
          accommodation_is_mandatory: true,
          needs_private_bathroom: true,
        })}
        householdCmId={1000001}
        year={2026}
      />
    )
    const rows = screen.getAllByTestId(/^need-row-/)
    expect(rows[0]).toHaveAttribute('data-testid', 'need-row-blocker')
  })

  // `accommodation_explain` is read directly by the accommodation/blocker row
  // AND returned again by `needExplainTexts` for BOTH `fridge` and
  // `step_free` (`needGlyphs.ts` lists it as the sole `explainSources` for
  // each) -- so a household asking for accommodation, a fridge and a
  // step-free room used to see the identical paragraph under three
  // consecutive labels. Measured on the 2026 roster's 392 rostered
  // households: 10 see it repeated -- 9 twice, 1 three times -- which is all
  // 6 fridge households and 5 of the 7 step-free ones. This is the same
  // defect the owner ruled on 2026-08-23 for `bathroom_explain`/`step_free`
  // (see `needGlyphs.ts`'s own note on that ruling): one glyph, one
  // paragraph, never re-quoted under a second label.
  it('dedupes accommodation_explain across the accommodation, fridge and step-free rows', () => {
    medical.accommodation_explain = 'Needs level ground and an outlet near the bed.'
    render(
      <HousingNeedDetails
        party={party({
          needs_accommodation: true,
          needs_fridge: true,
          needs_step_free: true,
        })}
        householdCmId={1000001}
        year={2026}
      />
    )
    // All three rows still render -- the glyph and label carry the need;
    // only the duplicate TEXT is suppressed.
    expect(screen.getByTestId('need-row-accommodation')).toBeInTheDocument()
    expect(screen.getByTestId('need-row-fridge')).toBeInTheDocument()
    expect(screen.getByTestId('need-row-step_free')).toBeInTheDocument()
    expect(screen.getAllByText('Needs level ground and an outlet near the bed.')).toHaveLength(1)
  })

  // Regression (fix round 2): `dedupe()` mutates `seenTexts` as a SIDE
  // EFFECT, so it must only run for a row that is actually about to be
  // pushed. Round 1 computed `accommodationText` unconditionally, before the
  // `mandatory`/`needs_accommodation` branch decided whether any row would
  // consume it -- so a household with neither flag set still poisoned
  // `seenTexts` with `accommodation_explain`, and a later `fridge` or
  // `step_free` row (both of which read the same field through
  // `needExplainTexts`) rendered with zero text instead of one paragraph.
  //
  // This is LATENT, not live: `AccessibilityFlagSummary`'s own schema
  // comment (`api/schemas/lodging.py`) documents `needs_fridge` and
  // `needs_step_free` as "NOT GATED on `needs_accommodation`" as a CODE
  // decision, but on the current snapshot every household raising either
  // flag also raises `needs_accommodation` (6 of 6 fridge, 9 of 9 mobility;
  // kindred#2572's re-measure), so the failing combination hits zero
  // households today. It is worth fixing anyway because nothing in the data
  // model enforces that co-occurrence -- the Family Camp Information form is
  // documented as a re-submittable, per-child "drift engine"
  // (`docs/reference/family-camp-field-provenance.md` §3c), and 3 ungated
  // rows already exist (narrating through the bathroom question instead).
  // One of them gaining accommodation text turns this live.
  it('renders the fridge paragraph for a household that asks for a fridge alone', () => {
    medical.accommodation_explain = 'Needs a fridge for insulin storage.'
    render(
      <HousingNeedDetails
        party={party({ needs_fridge: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    expect(screen.getByTestId('need-row-fridge')).toBeInTheDocument()
    expect(screen.getByText('Needs a fridge for insulin storage.')).toBeInTheDocument()
  })

  it('renders the shared paragraph once, under the first of two ungated rows', () => {
    medical.accommodation_explain = 'Needs a fridge for insulin storage.'
    render(
      <HousingNeedDetails
        party={party({ needs_fridge: true, needs_step_free: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    const fridgeRow = screen.getByTestId('need-row-fridge')
    const stepFreeRow = screen.getByTestId('need-row-step_free')
    expect(screen.getAllByText('Needs a fridge for insulin storage.')).toHaveLength(1)
    expect(within(fridgeRow).queryByText('Needs a fridge for insulin storage.')).toBeInTheDocument()
    expect(
      within(stepFreeRow).queryByText('Needs a fridge for insulin storage.')
    ).not.toBeInTheDocument()
  })

  it('renders an inline error and no spinner when the medical fetch fails', () => {
    medicalError = new Error('Could not load medical detail.')
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
      />
    )
    // No spinner: the row paints immediately off the roster boolean alone,
    // and the label is its own placeholder while the narrative loads (see
    // `needExplainTexts`'s own note). The error surfaces beside that row
    // rather than blocking it.
    expect(screen.getByText('Bathroom in unit')).toBeInTheDocument()
    expect(screen.getByText('Could not load medical detail.')).toBeInTheDocument()
  })

  it('says it is loading when the only row would come from the narrative', () => {
    // The special-needs row is the ONLY one with no flag behind it, so a
    // household whose sole disclosure is `special_needs_info` renders nothing
    // until the query settles -- and an empty section is indistinguishable
    // from "nothing on file". 18 of the 392 rostered 2026 households.
    // Found by CodeRabbit on kindred#2577.
    medicalLoading = true
    medical = { ...DEFAULT_MEDICAL, bathroom_explain: '', special_needs_info: '' }
    const { container } = render(
      <HousingNeedDetails party={party({})} householdCmId={1000001} year={2026} />
    )
    expect(screen.getByTestId('housing-need-loading')).toBeInTheDocument()
    expect(container).not.toBeEmptyDOMElement()
  })

  it('does not say it is loading once a clean empty result is in', () => {
    medicalLoading = false
    medical = { ...DEFAULT_MEDICAL, bathroom_explain: '', special_needs_info: '' }
    const { container } = render(
      <HousingNeedDetails party={party({})} householdCmId={1000001} year={2026} />
    )
    expect(screen.queryByTestId('housing-need-loading')).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })

  it('never says it is loading for a viewer without bunking.manage', () => {
    // `canRead` false means the query never runs, so `isLoading` can never be
    // true for them -- but pin it, because a future refactor that drops the
    // `enabled` guard would otherwise show them a spinner for a fetch that
    // is not happening.
    canRead = false
    medicalLoading = true
    const { container } = render(
      <HousingNeedDetails party={party({})} householdCmId={1000001} year={2026} />
    )
    expect(screen.queryByTestId('housing-need-loading')).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Jotform says (kindred#2759)', () => {
  const adult = (flags: NonNullable<RosterPartyRow['flags']>): RosterPartyRow => ({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000004,
    display_name: 'Olivia Chen',
    flags,
  })
  const says = (need: 'accommodation' | 'cpap', registration: string, jotform: string) => ({
    need,
    registration,
    jotform,
    submitted_at: '2026-08-31 09:00:00',
  })

  it('adds a muted line under the matching registration row, tagged by source', () => {
    render(
      <HousingNeedDetails
        party={adult({ needs_accommodation: true })}
        householdCmId={null}
        year={2026}
        jotformSays={[says('accommodation', 'Yes', 'No')]}
        sourceTag="Registration"
      />
    )
    const row = screen.getByTestId('need-row-accommodation')
    expect(within(row).getByText('Registration')).toBeInTheDocument()
    const line = within(row).getByTestId('jotform-says-accommodation')
    // Owner review 2026-09-24: no "Jotform says" prefix -- the source tag
    // already says Jotform -- and the answer is a coloured Yes/No pill in the
    // SharePreferenceChip grammar.
    expect(line).not.toHaveTextContent('Jotform says')
    expect(within(line).getByText('Jotform · Aug 31')).toBeInTheDocument()
    const chip = within(line).getByTestId('jotform-answer-accommodation')
    expect(chip).toHaveTextContent(/^No$/)
    expect(chip.className).toContain('rounded-full')
    expect(chip.className).toContain('bg-red-100')
    expect(line).toHaveTextContent('No (registration: Yes)')
  })

  it('hangs the CPAP disagreement under the power row', () => {
    render(
      <HousingNeedDetails
        party={adult({ needs_power: true })}
        householdCmId={null}
        year={2026}
        jotformSays={[says('cpap', 'Yes', 'No')]}
        sourceTag="Registration"
      />
    )
    expect(
      within(screen.getByTestId('need-row-power')).getByTestId('jotform-says-cpap')
    ).toHaveTextContent('No (registration: Yes)')
    expect(screen.getByTestId('jotform-answer-cpap')).toHaveTextContent(/^No$/)
  })

  it('gives a Jotform-only need its own row instead of dropping it', () => {
    render(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        year={2026}
        jotformSays={[says('accommodation', 'No', 'Yes'), says('cpap', 'blank', 'Yes')]}
        sourceTag="Registration"
      />
    )
    const orphan = screen.getByTestId('need-row-jotform-accommodation')
    expect(orphan).not.toHaveTextContent('Jotform says')
    expect(orphan).toHaveTextContent('Yes (registration: No)')
    const chip = within(orphan).getByTestId('jotform-answer-accommodation')
    expect(chip).toHaveTextContent(/^Yes$/)
    expect(chip.className).toContain(CHIP_TONES.ok)
    expect(within(orphan).getByText('Jotform · Aug 31')).toBeInTheDocument()
    expect(screen.getByTestId('need-row-jotform-cpap')).toHaveTextContent('Power (CPAP)')
  })

  it('tags no row when no second source sits beside registration', () => {
    render(
      <HousingNeedDetails
        party={adult({ needs_accommodation: true })}
        householdCmId={null}
        year={2026}
      />
    )
    expect(
      within(screen.getByTestId('need-row-accommodation')).queryByText('Registration')
    ).toBeNull()
  })
})

describe('the guest’s own words (2026-10-07)', () => {
  const adult = (flags: NonNullable<RosterPartyRow['flags']>): RosterPartyRow => ({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000004,
    display_name: 'Olivia Chen',
    flags,
  })
  const accommodation = (answer: string, registration: string, details: string) => ({
    answer,
    registration,
    details,
    submitted_at: '2026-09-10 09:00:00',
  })
  const disagreement = (registration: string, jotform: string) => ({
    need: 'accommodation' as const,
    registration,
    jotform,
    submitted_at: '2026-09-10 09:00:00',
  })

  it('shows a Jotform comment when Jotform and registration both say No', () => {
    render(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformSays={[]}
        jotformAccommodation={accommodation('No', 'No', 'Light sleeper, a quiet cabin please')}
        sourceTag="Registration"
      />
    )
    const row = screen.getByTestId('need-row-jotform-accommodation')
    expect(row).toHaveTextContent('Accommodation')
    expect(within(row).getByText('Registration: No')).toBeInTheDocument()
    const line = within(row).getByTestId('jotform-says-accommodation')
    expect(within(line).getByText('Jotform · Sep 10')).toBeInTheDocument()
    // Owner ruling 2026-10-07: the Yes/No shows on agreement too.
    expect(within(line).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^No$/)
    expect(line).not.toHaveTextContent('(registration:')
    expect(within(row).getByTestId('jotform-details-accommodation')).toHaveTextContent(
      'Light sleeper, a quiet cabin please'
    )
  })

  it('prints a disagreement’s comment exactly once, under the pill line', () => {
    render(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformSays={[disagreement('No', 'Yes')]}
        jotformAccommodation={accommodation('Yes', 'No', 'Bottom bunk please')}
        sourceTag="Registration"
      />
    )
    const row = screen.getByTestId('need-row-jotform-accommodation')
    const line = within(row).getByTestId('jotform-says-accommodation')
    expect(within(line).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^Yes$/)
    expect(line).toHaveTextContent('Yes (registration: No)')
    expect(line).not.toHaveTextContent('Bottom bunk please')
    expect(within(row).getAllByText('Bottom bunk please')).toHaveLength(1)
  })

  it('renders the comment verbatim, "N/A" included', () => {
    render(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformAccommodation={accommodation('No', 'No', '  N/A  ')}
        sourceTag="Registration"
      />
    )
    expect(screen.getByTestId('jotform-details-accommodation')).toHaveTextContent(/^N\/A$/)
  })

  it('draws no pill for an unanswered question, and nothing at all with no comment', () => {
    const { rerender } = render(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformAccommodation={accommodation('', 'blank', 'Bottom bunk')}
        sourceTag="Registration"
      />
    )
    expect(screen.queryByTestId('jotform-answer-accommodation')).toBeNull()
    expect(screen.getByText('Registration: blank')).toBeInTheDocument()

    rerender(
      <HousingNeedDetails
        party={adult({})}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformAccommodation={accommodation('No', 'No', '')}
        sourceTag="Registration"
      />
    )
    expect(screen.queryByTestId('need-row-jotform-accommodation')).toBeNull()
  })

  it('puts the CampMinder explanation and the Jotform comment under one Accommodation row', () => {
    personNarrative = {
      person_cm_id: 1000004,
      year: 2026,
      accommodation_explain: 'Recovering from foot surgery',
    }
    render(
      <HousingNeedDetails
        party={adult({ needs_accommodation: true })}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        jotformSays={[]}
        jotformAccommodation={accommodation('Yes', 'Yes', 'Walking boot until October')}
        sourceTag="Registration"
      />
    )
    expect(usePersonNeedNarrative).toHaveBeenLastCalledWith(2026, 1000004, true)
    const row = screen.getByTestId('need-row-accommodation')
    expect(within(row).getByText('Registration')).toBeInTheDocument()
    expect(within(row).getByText('Recovering from foot surgery')).toBeInTheDocument()
    const line = within(row).getByTestId('jotform-says-accommodation')
    expect(within(line).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^Yes$/)
    expect(within(row).getByTestId('jotform-details-accommodation')).toHaveTextContent(
      'Walking boot until October'
    )
    expect(screen.queryByTestId('need-row-jotform-accommodation')).toBeNull()
  })

  it('fetches the guest’s narrative only when an Accommodation row will hold it', () => {
    personNarrative = { person_cm_id: 1000004, year: 2026, accommodation_explain: 'Never shown' }
    render(
      <HousingNeedDetails
        party={adult({ needs_power: true })}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        sourceTag="Registration"
      />
    )
    expect(usePersonNeedNarrative).toHaveBeenLastCalledWith(2026, 1000004, false)
    expect(screen.queryByText('Never shown')).toBeNull()
  })

  it('never fetches the guest’s narrative without bunking.manage', () => {
    canRead = false
    render(
      <HousingNeedDetails
        party={adult({ needs_accommodation: true })}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        sourceTag="Registration"
      />
    )
    expect(usePersonNeedNarrative).toHaveBeenLastCalledWith(2026, 1000004, false)
  })

  it('never reads a household narrative for a guest', () => {
    // The household mock answers whatever it is asked; a guest must not ask.
    render(
      <HousingNeedDetails
        party={adult({ needs_private_bathroom: true })}
        householdCmId={null}
        personCmId={1000004}
        year={2026}
        sourceTag="Registration"
      />
    )
    expect(screen.queryByText(/Grandmother cannot manage/)).toBeNull()
  })
})

describe('the section around the rows (owner ruling 2026-10-07)', () => {
  const frame = (rows: ReactNode) => <section aria-label="Housing needs">{rows}</section>

  it('is drawn when it has rows', () => {
    render(
      <HousingNeedDetails
        party={party({ needs_private_bathroom: true })}
        householdCmId={1000001}
        year={2026}
        frame={frame}
      />
    )
    expect(
      within(screen.getByRole('region', { name: 'Housing needs' })).getByTestId('need-row-bathroom')
    ).toBeInTheDocument()
  })

  it('is not drawn at all when it has no rows', () => {
    medical = { ...DEFAULT_MEDICAL, bathroom_explain: '', special_needs_info: '' }
    const { container } = render(
      <HousingNeedDetails party={party({})} householdCmId={1000001} year={2026} frame={frame} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Adult Reg adults’ own words (OD-52)', () => {
  const GRACE = { personCmId: 1000050, name: 'Grace Chen' }
  const LIAM = { personCmId: 1000051, name: 'Liam Chen' }

  it('reads each adult’s own text on an adults-only card, labelled, and no household row', () => {
    narrativeByPerson = { 1000050: 'Grace needs a ground-floor bed.', 1000051: 'Liam uses a cane.' }
    medical = {
      ...DEFAULT_MEDICAL,
      accommodation_explain: 'A grandchild’s answer from another weekend.',
    }
    render(
      <HousingNeedDetails
        party={party({ needs_accommodation: true })}
        householdCmId={null}
        adultRegWords={[GRACE, LIAM]}
        year={2026}
      />
    )
    expect(useHouseholdMedical).not.toHaveBeenCalledWith(2026, expect.anything(), true)
    expect(usePersonNeedNarrative).toHaveBeenCalledWith(2026, 1000050, true)
    expect(usePersonNeedNarrative).toHaveBeenCalledWith(2026, 1000051, true)
    const row = screen.getByTestId('need-row-accommodation')
    expect(within(row).getByTestId('adult-reg-words-1000050')).toHaveTextContent(
      'Grace Chen: Grace needs a ground-floor bed.'
    )
    expect(within(row).getByTestId('adult-reg-words-1000051')).toHaveTextContent(
      'Liam Chen: Liam uses a cane.'
    )
    expect(screen.queryByText(/grandchild/)).toBeNull()
  })

  it('shows a joined adult’s own text, named, beside the family’s', () => {
    narrativeByPerson = { 1000050: 'Grace needs a ground-floor bed.' }
    medical = { ...DEFAULT_MEDICAL, accommodation_explain: 'The family asks for a quiet unit.' }
    render(
      <HousingNeedDetails
        party={party({ needs_accommodation: true })}
        householdCmId={1000001}
        adultRegWords={[GRACE]}
        year={2026}
      />
    )
    const row = screen.getByTestId('need-row-accommodation')
    expect(within(row).getByText('The family asks for a quiet unit.')).toBeInTheDocument()
    expect(within(row).getByTestId('adult-reg-words-1000050')).toHaveTextContent(
      'Grace Chen: Grace needs a ground-floor bed.'
    )
  })

  it('draws nothing for an adult who wrote nothing', () => {
    render(
      <HousingNeedDetails
        party={party({ needs_accommodation: true })}
        householdCmId={null}
        adultRegWords={[GRACE]}
        year={2026}
      />
    )
    expect(screen.queryByTestId('adult-reg-words-1000050')).toBeNull()
  })

  it('never fetches an adult’s words without bunking.manage', () => {
    canRead = false
    render(
      <HousingNeedDetails
        party={party({ needs_accommodation: true })}
        householdCmId={null}
        adultRegWords={[GRACE]}
        year={2026}
      />
    )
    expect(usePersonNeedNarrative).not.toHaveBeenCalledWith(2026, 1000050, true)
  })
})
