/**
 * The Assign modal — AS2 and W3, kindred#2072.
 *
 * This file is the specification for `AssignFamilyModal.tsx`, and the W3 rules
 * are written as assertions rather than as prose precisely because each of
 * them is the kind of thing a reviewer would soften into a nicety:
 *
 *   - ONE live input, and it IS the occupant name. No separate occupant field.
 *   - It never locks. Typing continues through the moment the last match
 *     disappears.
 *   - ONLY the region below it swaps. Header, input and footer stay put, so
 *     the panel does not jump under the cursor.
 *   - Backspacing back into a match swaps it back, and the flip commits
 *     nothing.
 *   - `Enter` saves from a FIELD, never from the search box. That is what
 *     stops a mistyped family name silently becoming a write-in instead of a
 *     placement — the ruling, not a keybinding detail.
 *
 * Vocabulary: `docs/reference/weekend-card-vocabulary.md` §6.
 *
 * Fictional data throughout.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { KIT_FIELD_LABEL } from '../../kit/tokens'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { AssignFamilyModal } from './AssignFamilyModal'
import { unplacedFilterGroupsFor } from './unplacedFilters'
import { aidOptions, aidPicked, aidPicker, chooseAid } from '../../test/aidPicker'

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

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 101,
    display_name: 'Johnson',
    sort_name: 'Johnson',
    adults: [{ adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' }],
    children: [{ person_cm_id: 9001, display_name: 'Noah Johnson', age: 8, grade: 3 }],
    party_size: 3,
    unit_code: '',
    unit_name: '',
    ...overrides,
  }
}

const NGUYEN = party({
  household_cm_id: 102,
  display_name: 'Nguyen',
  sort_name: 'Nguyen',
  adults: [{ adult_number: 1, display_name: 'Mai Nguyen', relationship: 'Mother' }],
  // `last_name` is what the surname lift reads — an only child with a blank
  // one prints whole, which is a real case (`householdIdentity.test.ts` pins
  // it) but not the one this fixture is here to exercise.
  children: [
    { person_cm_id: 9002, display_name: 'Isla Nguyen', last_name: 'Nguyen', age: 3, grade: 0 },
  ],
  party_size: 2,
  last_year_cabin: 'Lakeside',
})

function renderModal(overrides: Partial<Parameters<typeof AssignFamilyModal>[0]> = {}) {
  const props = {
    isOpen: true,
    onClose: vi.fn(),
    unit: unit(),
    parties: [party(), NGUYEN],
    units: [],
    occupants: 2,
    onSelect: vi.fn(),
    onWriteIn: vi.fn(),
    ...overrides,
  }
  return { ...render(<AssignFamilyModal {...props} />), props }
}

function searchBox() {
  return screen.getByRole('searchbox')
}

describe('AssignFamilyModal — the header states beds FREE (owner ruling 2026-08-19)', () => {
  /*
   * ⚠️ THIS IS A STAFF-FACING NUMBER, AND IT IS A DIFFERENT ONE FROM THE
   * CARD'S. The unit card says placed-of-capacity (`2/4`, red when over); this
   * says how many beds are LEFT. Owner ruling, verbatim:
   *
   *   "The modal states beds FREE because that is the question being asked at
   *    the point of placement — will this party fit in what is left. The
   *    card's N/M is unchanged and over-capacity still means placed exceeds
   *    capacity everywhere on the board."
   *
   * Two framings of one arithmetic, neither redefined. The card's own figure
   * is pinned in `LodgingUnitCard.test.tsx` and this must never be "made
   * consistent" with it.
   */
  it('names the cabin and says how many beds are left', () => {
    renderModal({ unit: unit({ sleeps: 4 }), occupants: 2 })
    expect(screen.getByRole('dialog')).toHaveTextContent('Assign to Ridge 1')
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('2 of 4 beds free')
  })

  it('states 0 free for a room whose unsized write-in takes the whole card', () => {
    // ⚠️ REVERSED BY THE OWNER, 2026-08-29 (kindred#2543): *"sure modal can
    // follow the floor, roll that fix in as well."* This asserted
    // `Sleeps 4 · occupancy not counted (write-in)` — the header declining to
    // state any remainder because nobody had sized the cover. Rewritten FROM
    // THE RULING rather than to match the new code; that sentence no longer
    // exists anywhere, because the only state that produced it now publishes.
    //
    // An unsized cover is charged the WHOLE capacity of the unit it NAMES, and
    // this cover publishes no `unit_sleeps`, so the charge is the whole card.
    // Zero is a bound, not a guess: `free_family_spots` closes the same cabin
    // and the stats bar has always said 0 for it. The header now agrees.
    renderModal({
      unit: unit({
        sleeps: 4,
        write_ins: [
          {
            unit_id: 'u1',
            unit_code: 'ridge-1',
            unit_name: 'Ridge 1',
            occupant_name: 'Emma Johnson',
            note: '',
          },
        ],
      }),
      occupants: 0,
    })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('0 of 4 beds free')
    expect(screen.getByTestId('assign-capacity')).not.toHaveTextContent('not counted')
  })

  it('states the real remainder once every write-in is counted (kindred#2503)', () => {
    // ⚠️ THE REFUSAL NARROWS, IT DOES NOT DISAPPEAR. The test above pins the
    // case that still has no count; this one pins the case that now has one.
    // `writeInDemand`'s `sized` count folds into the header's own arithmetic
    // via `consumed`, so a fully-counted card states a real lower bound
    // instead of declining the question outright.
    renderModal({
      unit: unit({
        sleeps: 4,
        write_ins: [
          {
            unit_id: 'u1',
            unit_code: 'ridge-1',
            unit_name: 'Ridge 1',
            occupant_name: 'Liam Garcia',
            note: '',
            party_size: 2,
          },
        ],
      }),
      occupants: 0,
    })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('2 of 4 beds free')
  })

  it('states the FLOOR a partly-counted card leaves', () => {
    // ⚠️ ALSO REVERSED 2026-08-29 (kindred#2543). This was NIT E, and it
    // asserted the header still declined whenever even one cover lacked a
    // recorded size — "a LOWER bound, not a fact". The owner ruled the lower
    // bound is exactly what the header should state, so all four surfaces
    // answer one cabin the same way. Rewritten from the ruling.
    //
    // kindred#2543's worked example: a container of 10, one cover sized at 2,
    // one unsized cover on a MEASURED 3-bed room. 5 charged, 5 free.
    //
    // ⚠️ IT IS A FLOOR PRINTED IN A SENTENCE THAT READS LIKE A FACT, and that
    // is the cost the owner accepted rather than one this test overlooked:
    // reported free ≤ true free, so "5 of 10 beds free" may understate a cabin
    // where the unsized occupant is one person and 7 are really free. Verbatim:
    // *"if that slightly undercounts 'real' availability, staff will know that
    // when looking over the shared cabins."* It can never OVERSTATE, which is
    // the direction that would place a family into a bed that is not there.
    renderModal({
      unit: unit({
        sleeps: 10,
        write_ins: [
          {
            unit_id: 'u2',
            unit_code: 'ridge-1a',
            unit_name: 'Ridge 1A',
            occupant_name: 'Liam Garcia',
            note: '',
            relation: 'descendant',
            party_size: 2,
            unit_sleeps: 3,
          },
          {
            unit_id: 'u3',
            unit_code: 'ridge-1b',
            unit_name: 'Ridge 1B',
            occupant_name: 'Emma Johnson',
            note: '',
            relation: 'descendant',
            party_size: null,
            unit_sleeps: 3,
          },
        ],
      }),
      occupants: 0,
    })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('5 of 10 beds free')
  })

  it('still records nothing for a written-into cabin nobody has measured', () => {
    // CASE 1 of kindred#2543, and the one state the ruling did NOT move.
    // `writeInDemand`'s `consumed` is 0 there and means nothing — no capacity
    // to subtract it from — so a header reading it would advertise an
    // unmeasured, written-into cabin as wholly free. `usable` is what tells
    // that apart from the two floors above.
    renderModal({
      unit: unit({
        sleeps: null,
        write_ins: [
          {
            unit_id: 'u1',
            unit_code: 'ridge-1',
            unit_name: 'Ridge 1',
            occupant_name: 'Emma Johnson',
            note: '',
            party_size: 2,
          },
        ],
      }),
      occupants: 0,
    })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('Capacity not recorded')
    expect(screen.getByTestId('assign-capacity')).not.toHaveTextContent('beds free')
  })

  it('never counts an ancestor\u2019s whole-card claim as people PLACED', () => {
    // kindred#2540 final scan, FINDING 2. `consumed` is the WHOLE CARD on an
    // ancestor cover \u2014 a house let whole leaves a room inside it nothing to
    // offer \u2014 so `occupants + consumed` cleared capacity the instant any
    // family was placed there, and the header read
    // `Over capacity \u2014 12 placed, sleeps 10` with TWO people in the room.
    // Twelve is a number nobody recorded, printed under the word "placed".
    //
    // The modal STAYS CALM about a write-in overage (owner ruling
    // 2026-08-23, declining FINDING 7: "0 free is clear enough"), so the fix
    // is not to make it shout a different number \u2014 it is that the sentence
    // counts placed families only, and the write-in is still paid for in the
    // free-bed arithmetic.
    renderModal({
      unit: unit({
        sleeps: 10,
        write_ins: [
          {
            unit_id: 'u-house',
            unit_code: 'house',
            unit_name: 'The house',
            occupant_name: 'Liam Garcia',
            note: '',
            relation: 'ancestor',
            unit_sleeps: 10,
          },
        ],
      }),
      occupants: 2,
    })
    const header = screen.getByTestId('assign-capacity')
    expect(header).not.toHaveTextContent('Over capacity')
    expect(header).not.toHaveTextContent('12')
    expect(header).toHaveTextContent('0 of 10 beds free')
  })

  it('still reports a room over-full from PLACED families as over capacity', () => {
    // The other half of FINDING 2's fix: narrowing the sentence to `occupants`
    // must not retire it. Five placed in a room of two still says so.
    renderModal({ unit: unit({ sleeps: 2 }), occupants: 5 })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent(
      'Over capacity \u2014 5 placed, sleeps 2'
    )
  })

  it('says nothing it cannot support when nobody has measured the room', () => {
    renderModal({ unit: unit({ sleeps: null }), occupants: 0 })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('Capacity not recorded')
  })

  it('reports an already-over-capacity room as over, never as a negative', () => {
    renderModal({ unit: unit({ sleeps: 2 }), occupants: 5 })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('Over capacity')
    expect(screen.getByTestId('assign-capacity').textContent).not.toContain('-3')
  })

  it('totals a combined house rather than reading its container row', () => {
    const house = unit({ code: 'house', is_container: true, is_combined: true, sleeps: 1 })
    const rooms = [
      unit({ unit_id: 'r1', code: 'r1', parent_code: 'house', sleeps: 3 }),
      unit({ unit_id: 'r2', code: 'r2', parent_code: 'house', sleeps: 2 }),
    ]
    renderModal({ unit: house, units: [house, ...rooms], occupants: 0 })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('6 of 6 beds free')
  })

  it('names what the room offers, in words — there is width for them here', () => {
    /*
     * ⚠️ THE FIXTURE FLIPPED FROM `has_power: true` TO `power_coverage: 'all'`,
     * AND THAT FLIP IS THE WHOLE POINT OF THIS CHANGE.
     *
     * As written, this test set `power_coverage: 'none'` (the base fixture)
     * AND `has_power: true`, then asserted the header printed "power" — so it
     * ruled FOR the raw flag on the one pair the resolved field exists to
     * arbitrate. That is not a stale string; it is the bug, pinned. The header
     * read raw `has_power` / `has_ac` while the candidate rows twelve lines
     * below graded `power_coverage`, so on a container the header omitted
     * "power" while every row under it drew a met plug.
     *
     * THE SPECIFICATION IS THE RESOLVED FIELD, not this test's old fixture:
     * `needGlyphs.ts` and `LodgingUnitCard.tsx` both already read the resolved
     * coverage, and the reason is measured — most of the 2026
     * family-pool containers record `has_power = 0` while every leaf beneath
     * them has power. The raw flag is the wrong answer on all of those.
     *
     * The fridge word is NEW. It is one of the four ruled need dimensions, the
     * rows below draw a fridge glyph, and a header silent about it was silent
     * about something the rows were speaking on.
     */
    renderModal({
      unit: unit({
        bathroom: 'shared',
        power_coverage: 'all',
        fridge_coverage: 'all',
        ac_coverage: 'all',
        // The raw twins say the opposite, and none of them is read.
        has_power: false,
        has_fridge: false,
        has_ac: false,
      }),
    })
    const capacity = screen.getByTestId('assign-capacity')
    expect(capacity).toHaveTextContent('bathroom')
    expect(capacity).toHaveTextContent('power')
    expect(capacity).toHaveTextContent('fridge')
    expect(capacity).toHaveTextContent('air conditioning')
  })

  it('never claims an amenity from the raw flag the resolved field arbitrates', () => {
    // The exact pair the old fixture ruled the wrong way round. A row that
    // records `has_power` on a container whose rooms have none is what
    // `power_coverage` was added to overrule.
    renderModal({ unit: unit({ has_power: true, has_ac: true, has_fridge: true }) })
    const capacity = screen.getByTestId('assign-capacity').textContent
    expect(capacity).not.toContain('power')
    expect(capacity).not.toContain('fridge')
    expect(capacity).not.toContain('air conditioning')
  })

  it('states a CONTAINER’s amenities, so the header cannot contradict its own rows', () => {
    /*
     * ⚠️ THE MEASURED DEFECT. The modal is mounted from `LodgingUnitCard` with
     * the DRAWN unit, so on a combined house the header said nothing about
     * power — the container's own `has_power` is 0 — while every candidate row
     * below it drew a met plug off `power_coverage`. One dialog, two answers,
     * twelve lines apart.
     *
     * Both halves are asserted together on purpose: this test fails if either
     * surface moves away from the other.
     */
    const house = unit({
      code: 'house',
      is_container: true,
      is_combined: true,
      // The container row's OWN fields, exactly as production records them.
      has_power: false,
      has_ac: false,
      // What the server resolved from the rooms beneath it.
      power_coverage: 'all',
      ac_coverage: 'all',
      bathroom: 'private',
    })
    renderModal({
      unit: house,
      units: [house],
      parties: [party({ household_cm_id: 107, flags: { needs_power: true } })],
    })
    const capacity = screen.getByTestId('assign-capacity')
    expect(capacity).toHaveTextContent('power')
    expect(capacity).toHaveTextContent('air conditioning')
    expect(capacity).toHaveTextContent('bathroom')

    const glyph = within(screen.getByTestId('candidate-household-107')).getByTestId(
      'need-glyph-power'
    )
    expect(glyph.className).not.toContain('bg-red-100')
  })

  it('says a building offers power when only SOME of its rooms do', () => {
    // The unit card's own predicate — presence, so `some` draws the plug: the
    // mark says the building offers power somewhere. Whether it reaches a
    // particular family is the need glyph's question, and that one grades
    // `some` separately (`someIs`).
    renderModal({ unit: unit({ power_coverage: 'some', fridge_coverage: 'some' }) })
    const capacity = screen.getByTestId('assign-capacity')
    expect(capacity).toHaveTextContent('power')
    expect(capacity).toHaveTextContent('fridge')
  })

  it('claims nothing on absent evidence — `unknown` is not a yes', () => {
    // Owner ruling 2026-08-20, on the glyphs: *"unknown values should not
    // equal fits… its unconfirmed information."* The same reading here, for
    // the same reason — a word in the header is a CLAIM about the room, and
    // there is no third state to fall back on. Most cabins carried an
    // unassessed grade on at least one dimension.
    renderModal({
      unit: unit({
        bathroom: 'unknown',
        power_coverage: 'unknown',
        fridge_coverage: 'unknown',
        ac_coverage: 'unknown',
      }),
    })
    // The capacity sentence and NOTHING else — no separator, no word.
    expect(screen.getByTestId('assign-capacity').textContent).toBe('2 of 4 beds free')
  })

  it('claims nothing when the server sent no coverage at all', () => {
    /*
     * The Pydantic-default gotcha: a field with a default renders OPTIONAL in
     * the generated types, so every coverage can arrive absent. Absent is
     * unknown, and unknown is not a yes.
     *
     * The keys are DELETED rather than set to `undefined`, because
     * `exactOptionalPropertyTypes` makes those two different things and only
     * this one is what the wire produces. `ac_coverage` is never in the base
     * fixture, so it is already absent here.
     */
    const noCoverage = unit()
    delete noCoverage.bathroom
    delete noCoverage.power_coverage
    delete noCoverage.fridge_coverage
    renderModal({ unit: noCoverage })
    expect(screen.getByTestId('assign-capacity').textContent).toBe('2 of 4 beds free')
  })
})

describe('AssignFamilyModal — it opens ready to be typed into', () => {
  /*
   * ⚠️ MEASURED DEFECT, FIXED 2026-08-20. The box carried React's `autoFocus`
   * and never kept it: `ui/Modal`'s focus effect runs after commit and lands
   * on `focusable[0]`, which is the CLOSE BUTTON — a custom header renders it
   * above the body. So the dialog opened with focus on a control that
   * swallows printable keys and closes on Space or Enter, and a staff member
   * who opened it and typed got nothing.
   *
   * Found in a browser by comparing against the design artifact, then
   * reproduced here. `ui/Modal`'s `initialFocusRef` is the fix and
   * `Modal.test.tsx` pins the primitive; this pins that THIS dialog uses it.
   */
  it('puts the caret in the search box, not on Close', async () => {
    // Awaited since spec 1c: initial focus moves in <Transition>'s
    // beforeEnter, a microtask after commit.
    renderModal()
    await waitFor(() => expect(searchBox()).toHaveFocus())
  })

  it('gives focus back to whatever opened it', async () => {
    /*
     * ⚠️ THE OTHER HALF OF THE FOCUS DEFECT, AND IT NEEDS ITS OWN PIN HERE.
     * `Modal.test.tsx` pins the primitive; this pins that THIS dialog still
     * benefits. Re-adding `autoFocus` to the search box would leave every
     * assertion above green — `initialFocusRef` still wins the opening focus —
     * while silently breaking restoration, because `ui/Modal` would capture an
     * `activeElement` React had already moved inside the dialog and would then
     * restore focus to a detached input. Measured before the fix: focus fell
     * to `<body>`, not to the Assign pill.
     */
    const opener = document.createElement('button')
    opener.textContent = 'Assign'
    document.body.appendChild(opener)
    opener.focus()

    const props = {
      isOpen: true,
      onClose: vi.fn(),
      unit: unit(),
      parties: [party(), NGUYEN],
      units: [],
      occupants: 2,
      onSelect: vi.fn(),
      onWriteIn: vi.fn(),
    }
    const { rerender } = render(<AssignFamilyModal {...props} />)
    await waitFor(() => expect(searchBox()).toHaveFocus())

    // The restore itself stays SYNCHRONOUS — D12 keeps release + restore in
    // the [isOpen] effect cleanup, which React runs on this rerender.
    rerender(<AssignFamilyModal {...props} isOpen={false} />)
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })

  it('takes a keystroke without a click first', async () => {
    const user = userEvent.setup()
    renderModal()
    await user.keyboard('Ngu')
    expect(searchBox()).toHaveValue('Ngu')
  })
})

describe('AssignFamilyModal — the geometry the owner ruled on 2026-08-20', () => {
  /*
   * ⚠️ CLASS ASSERTIONS, AND THE REASON IS NAMED RATHER THAN GLOSSED. jsdom has
   * no layout engine, so none of this can be checked as pixels here — a test
   * called "the rows are 6px apart" that renders in jsdom asserts nothing, and
   * that is exactly how a 133px jump survived this file for a whole release.
   *
   * The numbers behind every class below WERE measured, in Chromium, with the
   * real module mounted through Vite and diffed against the review artifact's
   * own computed styles. They are recorded in the PR body. What these tests do
   * is stop the class being changed silently; what the browser did is prove the
   * class produces the ruled number.
   *
   * They exist because three of the six rulings shipped with nothing pinning
   * them at all: the width, the whole vertical rhythm, and the type.
   */
  it('is 520px wide — the artifact’s own `.modalcard`, not a size step', () => {
    // `size="lg"` was 672px, a default nobody chose. Tailwind has no 520 step,
    // so this goes through `ui/Modal`'s opt-in rather than through `size`.
    renderModal()
    expect(screen.getByTestId('modal-content').className).toContain('max-w-[520px]')
  })

  it('keeps the artifact’s 14px inset and 9px rhythm on all three sections', () => {
    renderModal()
    const header = screen.getByRole('heading', { level: 2 }).parentElement
    const body = screen.getByTestId('assign-swap-region').parentElement
    const footer = screen.getByTestId('modal-footer').firstElementChild
    // 14px in, 9px of PLAIN GAP out — see the no-rule test below.
    expect(header?.className).toContain('px-3.5')
    expect(header?.className).toContain('pt-3.5')
    expect(header?.className).toContain('pb-[9px]')
    // 9px between the box and the separator, and again below the region.
    expect(body?.className).toContain('gap-[9px]')
    expect(body?.className).toContain('pb-[9px]')
    expect(footer?.className).toContain('py-[9px]')
  })

  it('centres the footer hint between the dashed rule and the card’s bottom', () => {
    /*
     * ⚠️ THIS SUPERSEDES TWO OF §3.3'S OWN NUMBERS (owner ruling 2026-08-20,
     * on looking at the built dialog): the artifact's `.mfoot{padding-top:4px}`
     * plus the card's 14px bottom inset put the hint 4px under the rule and
     * 14px above the card's edge, so the only line in that band sat hard
     * against the rule and read, in the owner's words, "kinda just off".
     *
     * 9px and 9px is the same 34px band with the text in the middle of it, so
     * the card's height does not move — this is an alignment ruling, not a
     * spacing one, and the card's own 14px inset is untouched everywhere else.
     */
    renderModal()
    const footer = screen.getByTestId('modal-footer').firstElementChild
    expect(footer?.className).toContain('py-[9px]')
    expect(footer?.className).not.toContain('pb-3.5')
  })

  it('centres its own close button in the header band', () => {
    /*
     * Owner ruling 2026-08-20, then kindred#2507 2026-08-21. The old `top-4`
     * default assumed a header at least 52px tall and this one is 51px, so the
     * button hung 1px past its own ground — 5px before the header rule came
     * out. This dialog is where that geometry (the artifact's 14px inset) was
     * first hit.
     *
     * ⚠️ THIS NO LONGER PINS AN OPT-IN. Centring is `ui/Modal`'s DEFAULT as of
     * kindred#2507, so this dialog's `closeAlign="center"` is gone as
     * redundant. The assertion stays exactly as it was and still passes,
     * which is the point: it now pins that the DEFAULT gives this dialog what
     * it used to have to ask for.
     *
     * The 18px in-flow mark once recorded here as the preferred option was
     * built, shown to the owner, and rejected on sight.
     */
    renderModal()
    const close = screen.getByRole('button', { name: /close/i })
    expect(close.className).toContain('-translate-y-1/2')
    expect(close.className).not.toContain('top-4')
  })

  it('puts NOTHING between the title and the search box but 9px of ground', () => {
    /*
     * ⚠️ THE HEADER RULE IS GONE, BY RULING (owner, 2026-08-20), and the line
     * this replaces was drawn by THIS dialog, never by `ui/Modal` — the
     * comment that used to sit at the code site claimed otherwise and was
     * wrong. `ui/Modal`'s custom-header slot renders `{header}` and a floating
     * close button and draws no rule of its own, so removing it moves no other
     * dialog.
     *
     * Measured in Chromium before the change: the title's ink ended ~10px
     * above the rule while the rule sat 4px above the search box, so the line
     * read as belonging to the input rather than as dividing anything. The
     * approved artifact has no rule at all — `.modalcard{gap:9px}` is plain
     * whitespace between `.mhead` and `.pinput` — and the 9px is now
     * undivided, carried entirely by the header's own bottom padding.
     */
    renderModal()
    const header = screen.getByRole('heading', { level: 2 }).parentElement
    const body = screen.getByTestId('assign-swap-region').parentElement
    expect(header?.className).not.toContain('border-b')
    // The whole 9px lives on the header now, so the body must not add to it.
    expect(body?.className).toContain('pt-0')
  })

  it('draws BOTH separators dashed, never one of each', () => {
    // `.mswap` and `.mfoot` are one ruled block. The footer's was solid while
    // its sibling 200px above it was dashed, which read as two grammars.
    renderModal()
    const footer = screen.getByTestId('modal-footer').firstElementChild
    expect(screen.getByTestId('assign-swap-region').className).toContain('border-dashed')
    expect(footer?.className).toContain('border-dashed')
  })

  it('gives the identity a line of its own, and never lets it be squeezed', () => {
    /*
     * ⚠️ OPTION A, owner 2026-08-20, and it exists to close a MEASURED defect.
     * At 520px the one-line row had four columns that refuse to shrink — the
     * bed count, the glyph strip, last year's cabin and the fit verdict — and
     * exactly one that yields: the family's name. On the worst case the board
     * can produce (five children, four glyphs, a 26-character cabin, an
     * over-capacity sentence) those four took 461px of a 476px track and the
     * identity rendered as `G.` — 12.7px, two characters.
     *
     * Line 1 is the identity and the bed count and nothing else, so nothing
     * can compete with it. The detail line carries the rest, and there the
     * CABIN is the flexible one — the most advisory of the three and the only
     * one still readable clipped.
     */
    renderModal({ parties: [NGUYEN] })
    const row = screen.getByTestId('candidate-household-102')
    const identityLine = row.firstElementChild?.firstElementChild
    const detailLine = row.firstElementChild?.lastElementChild

    // The name shares line 1 with the bed count only.
    expect(identityLine?.children).toHaveLength(2)
    expect(identityLine).toHaveTextContent('Isla (3) Nguyen')
    // The verdict is on the detail line, not competing with the name.
    expect(detailLine).toContainElement(screen.getByTestId('candidate-household-102-fit'))
    expect(detailLine).toHaveTextContent('Lakeside')
  })

  it('KEEPS the second line even when the verdict is all it carries', () => {
    /*
     * ⚠️ THIS REVERSES THE COLLAPSE THIS ROW SHIPPED WITH (owner, 2026-08-20),
     * and the reasoning it overturns is kept because it was not wrong, only
     * incomplete. The collapse existed so a household with no glyphs and no
     * last-year cabin would not pay a whole line for one word — the common
     * case must not cost 20px more than it did before.
     *
     * What it missed is that the collapse puts the verdict back on line 1,
     * where it competes with the identity — and the verdict is at its LONGEST
     * exactly when the row has nothing else on it, because an over-capacity
     * note is a sentence. Measured in Chromium: a three-child household with
     * no glyphs, no cabin and 9 beds against 4 rendered its name clipped at
     * 268px of the 335px it wanted. Line 2 gives the name the full 447px.
     *
     * It also settles a raggedness the collapse caused: rows were 53.5px with
     * a glyph, 50px without one and 31.5px collapsed, in one list.
     */
    renderModal({
      parties: [party({ household_cm_id: 120, flags: {}, last_year_cabin: '' })],
    })
    const row = screen.getByTestId('candidate-household-120')
    const detailLine = row.querySelector('[data-testid="candidate-detail-line"]')
    expect(detailLine).not.toBeNull()
    expect(detailLine).toContainElement(screen.getByTestId('candidate-household-120-fit'))
    // Line 1 is the identity and the bed count, and nothing has rejoined it.
    expect(row.firstElementChild?.firstElementChild?.children).toHaveLength(2)
  })

  it('omits the glyph strip on a row that has no glyphs, rather than a gap where one would be', () => {
    /*
     * ⚠️ MEASURED, owner ruling 2026-08-20. The strip rendered unconditionally
     * and an empty flex child still takes the line's 6px gap, so last year's
     * cabin started at x=404 while the name directly above it started at
     * x=398 — a 6px indent produced by a glyph that is not there. Rows WITH a
     * glyph put the cabin at x=424, so the indent did not line anything up
     * either.
     *
     * The alternative — reserving a fixed 20px slot so every cabin shares one
     * x — was mocked and rejected (owner, 2026-08-20): "drop the empty strip".
     */
    renderModal({
      parties: [party({ household_cm_id: 121, flags: {}, last_year_cabin: 'Willow Creek' })],
    })
    const detailLine = screen
      .getByTestId('candidate-household-121')
      .querySelector('[data-testid="candidate-detail-line"]')
    // The cabin IS the first thing on the line — no zero-width strip in front.
    expect(detailLine?.firstElementChild).toHaveTextContent('Willow Creek')
  })

  it('still draws the glyph strip first when there ARE glyphs', () => {
    // The negative pin's other half: dropping the strip must not drop the
    // glyphs with it, and they stay in front of the cabin.
    renderModal({
      unit: unit({ bathroom: 'shared' }),
      parties: [
        party({
          household_cm_id: 122,
          flags: { needs_private_bathroom: true },
          last_year_cabin: 'Willow Creek',
        }),
      ],
    })
    const detailLine = screen
      .getByTestId('candidate-household-122')
      .querySelector('[data-testid="candidate-detail-line"]')
    expect(detailLine?.firstElementChild?.querySelector('svg')).not.toBeNull()
    expect(detailLine?.children[1]).toHaveTextContent('Willow Creek')
  })

  it('separates the rows by the artifact’s 6px, not the chip row’s 4px', () => {
    renderModal()
    expect(screen.getByRole('listbox').className).toContain('gap-[6px]')
    expect(screen.getByTestId('assign-swap-region').className).toContain('pt-[9px]')
  })

  it('sets the row at 13px with a semibold name — the answer to “a different font”', () => {
    // The FACE was never the difference: the title is Fraunces and the body is
    // DM Sans in both, because `index.css` applies `--font-display` to h1–h3.
    // The size was: 14px against the artifact's 13px.
    renderModal({ parties: [NGUYEN] })
    const row = screen.getByTestId('candidate-household-102')
    expect(row.className).toContain('text-[13px]')
    // The name is the first child of line 1, which is the first child of the
    // two-line block — it stopped being the row's own first child when the
    // detail line landed (option A).
    expect(row.firstElementChild?.firstElementChild?.firstElementChild?.className).toContain(
      'font-semibold'
    )
  })

  it('gives the two text inputs one set of numbers, because the artifact does', () => {
    // `.pinput` is a single class in the artifact and both the search box and
    // the write-in Note are it. The Note kept its own padding through the first
    // pass and stood 4px taller than the box above it. Both are the app's one
    // field now (owner 2026-12-23, #3799): same height, same type.
    const { rerender, props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Nobody at all' } })
    void rerender
    void props
    const note = screen.getByPlaceholderText(/Optional/)
    for (const box of [searchBox(), note])
      expect(box).toHaveClass('h-[30px]', 'px-2', 'text-[13.5px]', 'font-normal')
  })
})

describe('AssignFamilyModal — the candidate rows', () => {
  it('carries the identity, the bed count and last year’s cabin', () => {
    /*
     * ⚠️ THE IDENTITY IS THE CHILDREN WITH THEIR AGES — `Isla (3) Nguyen` —
     * AND THAT REVERSES WHAT THIS TEST PINNED WHEN #2506 FIRST SHIPPED.
     *
     * The original reading was `partyIdentityLabel`, the attending adults,
     * and the reasoning was sound as far as it went: that label is the repo's
     * identity for a party in a LIST (the picker this modal replaced used it,
     * `FloatingUnplacedBadge` sorts by it, kindred#2084 made it the
     * salutation's replacement across four surfaces), and matching the review
     * artifact looked like it would mean a SECOND implementation of the family
     * card's children-run in the very change that exists to collapse
     * duplicated rules. It was flagged in the PR body rather than buried.
     *
     * The owner ruled for the children (2026-08-20). What made that free is
     * the part the original reasoning treated as unavoidable: the run is not
     * copied. `householdIdentity.childrenRun` now owns the derivation and BOTH
     * `FamilyCard`'s `ChildList` and this row call it, so the card and the
     * modal cannot drift — `MapUnitPopover`'s hand-reproduced `Whole building`
     * chip is what a copy would have cost.
     *
     * `partySearchText` is unchanged and still covers adults and children
     * alike, so a staff member can still find a household by either.
     */
    renderModal()
    const row = screen.getByTestId('candidate-household-102')
    // ⚠️ `Isla (3) Nguyen`, WHICH THE ROW DID NOT PRINT AT FIRST. #2506
    // shipped `Isla Nguyen (3)`, because kindred#2180 lifted a shared surname
    // only for two or more children ("a single child shares nothing with
    // anybody") and the ruling was that this row shows what the card's bold
    // line shows. The owner ruled the other half on 2026-08-20 — the age
    // follows the first name for an only child too — so the rule itself moved,
    // in `dedupeChildNames`, and the card moved with it. The row still shows
    // what the card shows; both now agree with the artifact.
    expect(row).toHaveTextContent('Isla (3) Nguyen')
    expect(row).not.toHaveTextContent('Mai Nguyen')
    expect(row).toHaveTextContent('2')
    expect(row).toHaveTextContent('Lakeside')
  })

  it('falls back to the attending adults for a household with no children', () => {
    // Nobody to name otherwise, and a blank identity is worse than the older
    // reading. `childrenRunLabel` returns `''` precisely so this branch can
    // exist rather than each caller re-deriving "has children".
    renderModal({
      parties: [party({ household_cm_id: 111, children: [] })],
    })
    expect(screen.getByTestId('candidate-household-111')).toHaveTextContent('Emma Johnson')
  })

  it('names a person-grain adult-weekend guest by their own name', () => {
    // An adult weekend's parties ARE their own identity — there is no
    // household salutation over them and no children to run.
    renderModal({
      parties: [
        {
          grain: 'person',
          person_cm_id: 501,
          display_name: 'Liam Garcia',
          sort_name: 'Garcia',
          adults: [{ adult_number: 1, display_name: 'Liam Garcia', relationship: '' }],
          children: [],
          party_size: 1,
          unit_code: '',
          unit_name: '',
        },
      ],
    })
    expect(screen.getByTestId('candidate-person-501')).toHaveTextContent('Liam Garcia')
  })

  it('prints the SAME run the family card does, from one derivation', () => {
    // The point of the ruling, and the thing a copy would break: youngest
    // first, the shared surname lifted once, the age truncated to whole years.
    renderModal({
      parties: [
        party({
          household_cm_id: 112,
          children: [
            { person_cm_id: 1, display_name: 'Liam Johnson', last_name: 'Johnson', age: 8.7 },
            { person_cm_id: 2, display_name: 'Ava Johnson', last_name: 'Johnson', age: 5.2 },
          ],
        }),
      ],
    })
    expect(screen.getByTestId('candidate-household-112')).toHaveTextContent(
      'Ava (5) · Liam (8) Johnson'
    )
  })

  it('draws the need glyphs coloured against THIS room, not against a placement', () => {
    // The prospective reading. Every party here is unplaced, so
    // `effective_bathroom` would grade them all identically whatever room the
    // modal was opened from.
    renderModal({
      unit: unit({ bathroom: 'private' }),
      parties: [
        party({
          household_cm_id: 103,
          flags: { needs_private_bathroom: true },
          effective_bathroom: 'none',
        }),
      ],
    })
    const glyph = within(screen.getByTestId('candidate-household-103')).getByTestId(
      'need-glyph-bathroom'
    )
    expect(glyph.className).not.toContain('bg-red-100')
  })

  it('reddens a glyph the room cannot answer', () => {
    // ⚠️ `'none'`, AND IT USED TO BE `'shared'`. The fixture was only ever a
    // VEHICLE for "this room does not meet the need"; kindred#2501 made
    // `'shared'` meet it (presence, not exclusivity), so the vehicle had to
    // change or the test would be pinning the opposite of what it says. The
    // room with no bathroom at all is the honest stand-in — a walk to a
    // bathhouse records as `'none'`. The test's intent is unchanged.
    renderModal({
      unit: unit({ bathroom: 'none' }),
      parties: [party({ household_cm_id: 103, flags: { needs_private_bathroom: true } })],
    })
    const glyph = within(screen.getByTestId('candidate-household-103')).getByTestId(
      'need-glyph-bathroom'
    )
    expect(glyph.className).toContain('bg-red-100')
  })

  it('says "fits" only when it does, and states what no glyph can', () => {
    renderModal({
      unit: unit({ sleeps: 2 }),
      occupants: 0,
      parties: [party({ household_cm_id: 104, party_size: 6 })],
    })
    expect(screen.getByTestId('candidate-household-104')).toHaveTextContent(
      'Over capacity · needs 6, 2 free'
    )
  })

  it('grades the row against the beds LEFT, exactly as the header counts them', () => {
    /*
     * ⚠️ THE DEFECT: a row said a bold green `fits` about a household that
     * would over-fill the room. The header has answered "will they fit in what
     * is left" since the 2026-08-19 ruling, and the row graded the room's
     * WHOLE capacity — so with Ridge 1 sleeping 4 and holding 2, a three-bed
     * household read `fits`, and the card behind the dialog went to 5/4 red
     * the moment it was clicked. Ruled 2026-08-20: grade against the
     * remainder. `placementCandidates` carries the arithmetic; this pins that
     * the modal actually threads its own occupancy into it.
     */
    renderModal({
      unit: unit({ sleeps: 4 }),
      occupants: 2,
      parties: [party({ household_cm_id: 130, party_size: 3 })],
    })
    expect(screen.getByTestId('assign-capacity')).toHaveTextContent('2 of 4 beds free')
    const verdict = screen.getByTestId('candidate-household-130-fit')
    expect(verdict).toHaveTextContent('Over capacity · needs 3, 2 free')
    expect(verdict).not.toHaveTextContent('fits')
  })

  it('withholds the remainder from a SPANNING placement, exactly as the card does', () => {
    /*
     * The other half of `spanWidth`, and it has to move with the first. A
     * party holding several rooms is drawn on every one of them (#2010), so
     * the same people are counted on more than one card and `occupants`
     * legitimately over-states. The card keeps the figure and withholds the
     * verdict (`overCapacity` gates on `spanWidth === 0`), and the header here
     * already mirrors that. Subtracting an over-stated occupancy would print
     * `does not fit` on rows that fit perfectly well, which is worse than the
     * defect above: the header would be saying nothing was wrong.
     */
    renderModal({
      unit: unit({ sleeps: 4 }),
      occupants: 5,
      spanWidth: 2,
      parties: [party({ household_cm_id: 131, party_size: 3 })],
    })
    expect(screen.getByTestId('candidate-household-131-fit')).toHaveTextContent('fits')
  })

  /*
   * ⚠️ THE FOUR ASSERTIONS BELOW ARE ABOUT PIXELS AND COLOUR, AND JSDOM HAS NO
   * LAYOUT ENGINE — so they pin the CLASS, which is the deliverable, and the
   * numbers behind them were measured in a real browser against the review
   * artifact (recorded in the PR body). A test named for a layout property
   * that asserts nothing about it is how a 133px jump survived this file once
   * already; naming the limitation is the alternative.
   */
  it('states the fit verdict in green when it fits, and in bold', () => {
    // Owner ruling 2026-08-20: the verdict goes GREEN / RED. It was
    // `text-muted-foreground` at normal weight — the same ink as last year's
    // cabin sitting beside it, so the row's conclusion read as another one of
    // its facts.
    //
    // `green-700`, NOT the board's `forest` — and that is measured, not a
    // preference. `forest-700` resolves to `#003917` against a `--foreground`
    // of `#0c3125`: 1.08:1, so the verdict would still read as one of the
    // row's facts, which is the exact defect the ruling names. `green-700` is
    // 2.87:1 against the same text. It is also the ramp the other half of
    // this verdict already comes from (`red-700`, `NeedGlyph`'s `WARN_TONE`).
    // See `fitTone`.
    renderModal({ parties: [NGUYEN] })
    const verdict = screen.getByTestId('candidate-household-102-fit')
    expect(verdict).toHaveTextContent('fits')
    expect(verdict.className).toContain('text-green-700')
    expect(verdict.className).toContain('dark:text-green-300')
    expect(verdict.className).toContain('font-bold')
  })

  it('states it in the SAME red the unmet glyph uses when it does not', () => {
    // The warn ink `NeedGlyph` owns (`text-red-700 dark:text-red-300`), not a
    // second red. The artifact's `--warn-fg` IS those two Tailwind steps.
    //
    // `occupants: 0` isolates the dimension under test. The default fixture
    // room holds 2 of 4, and since the 2026-08-20 remainder ruling a 3-bed
    // household no longer fits it — so the row would carry the CAPACITY note,
    // which is a different sentence in the same red and would leave this test
    // passing for the wrong reason.
    // `bathroom: 'none'` — see the fixture note on "reddens a glyph the room
    // cannot answer". `'shared'` stopped being an unmet room at kindred#2501.
    renderModal({
      unit: unit({ bathroom: 'none' }),
      occupants: 0,
      parties: [party({ household_cm_id: 105, flags: { needs_private_bathroom: true } })],
    })
    const verdict = screen.getByTestId('candidate-household-105-fit')
    expect(verdict).toHaveTextContent('does not fit')
    expect(verdict.className).toContain('text-red-700')
    expect(verdict.className).toContain('dark:text-red-300')
  })

  it('reds the capacity sentence too — a row with a note has never fitted', () => {
    // `candidateFit` only writes a note when capacity is `unmet`, and `fit` is
    // the worst of every dimension, so `notes.length > 0` implies
    // `fit !== 'fits'`. Two verdict colours are ruled, not three.
    renderModal({
      unit: unit({ sleeps: 2 }),
      occupants: 0,
      parties: [party({ household_cm_id: 106, party_size: 6 })],
    })
    const verdict = screen.getByTestId('candidate-household-106-fit')
    expect(verdict).toHaveTextContent('Over capacity')
    expect(verdict.className).toContain('text-red-700')
  })

  it('shades the rows on the page’s ground, under a white kit field', () => {
    // Owner ruling 2026-08-20 (§3.6): the artifact gives the search box AND
    // the rows the same `--s-bg`, which is the PAGE colour sitting on a
    // `--s-card` modal. In app terms that is `bg-background` on `bg-card` —
    // the rows were transparent, so they read as outlines rather than as
    // fields. The search box is the app's one field since the owner's later
    // ruling (2026-12-23, #3799), which is card white everywhere.
    renderModal({ parties: [NGUYEN] })
    expect(screen.getByTestId('candidate-household-102').className).toContain('bg-background')
    expect(searchBox()).toHaveClass('bg-card')
  })

  it('NEVER hides a family, however badly it fits', () => {
    // The ruling `placementCandidates` exists to carry: fewer units answer
    // the bathroom need than there are bathroom-asking households rostered across
    // 2026's family weekends, so a list narrowed to "what fits" would be empty
    // most of the time and staff would go back to dragging.
    renderModal({
      unit: unit({ bathroom: 'shared', power_coverage: 'none', sleeps: 1 }),
      parties: [party({ flags: { needs_private_bathroom: true, needs_power: true } }), NGUYEN],
    })
    expect(screen.getAllByRole('option')).toHaveLength(2)
  })

  it('places the family a row is clicked for', () => {
    const { props } = renderModal()
    fireEvent.click(screen.getByTestId('candidate-household-102'))
    expect(props.onSelect).toHaveBeenCalledWith(expect.objectContaining({ household_cm_id: 102 }))
  })

  it('does NOT place a family when its need glyph is clicked', () => {
    /*
     * ⚠️ A NESTED `<button>` INSIDE THE ROW'S `<button>`, AND THE CONSEQUENCE
     * WAS A SILENT WRITE.
     *
     * The row is a real `<button>` whose `onClick` places the family. The need
     * glyph was a `ui/Tooltip`, whose trigger is ALSO a real `<button>` — so a
     * staff member clicking a glyph to read what it meant placed that family in
     * the cabin and closed the modal. Invalid HTML, and a destructive misclick.
     *
     * `NeedGlyph.tsx` had already written down the rule this broke: the mark is
     * valid on the family card "because the chip row is a SIBLING of the card's
     * own `<button>`, never its child (kindred#2222)". kindred#2222 changed the
     * card's frame from one big `<button>` to a `<div>` for exactly this
     * reason, and left a "never nests" regression guard behind. The modal
     * ignored that rule by putting the mark INSIDE its row control.
     *
     * The fix is `insideControl`, which renders the mark as a plain `<span>`
     * with a native `title` — no nested control, and a mouse still gets the
     * name on hover, which is the audience (owner ruling 2026-08-20).
     *
     * Pinned as a CLICK, not as a tag-name assertion: the tag is the mechanism,
     * the unintended placement is the defect.
     */
    const { props } = renderModal()
    // The row itself still places — that is its job, and the guard below is
    // about what must NOT also do it.
    fireEvent.click(screen.getByTestId('candidate-household-102'))
    expect(props.onSelect).toHaveBeenCalledTimes(1)
  })

  it('renders the row’s need glyphs as inert marks, never as nested controls', () => {
    /*
     * THE INVARIANT IS "NO CONTROL INSIDE THE CONTROL" — not "a click on the
     * glyph does nothing".
     *
     * A click anywhere inside a `<button>` activates it, so clicking a glyph
     * still places the family. That is correct and intended: the whole row is
     * one control, and there is no longer anything on the glyph inviting a
     * click of its own — it names itself on HOVER, via `title`.
     *
     * What was wrong was the nesting. The glyph was a `ui/Tooltip`, whose
     * trigger is a real `<button>`, so the row contained a second control:
     * invalid HTML, its own focus stop, and a click that both pinned a tooltip
     * and wrote a placement.
     */
    // `bathroom: 'none'` — see the fixture note on "reddens a glyph the room
    // cannot answer". `'shared'` stopped being an unmet room at kindred#2501.
    const { props } = renderModal({
      unit: unit({ bathroom: 'none' }),
      parties: [party({ household_cm_id: 103, flags: { needs_private_bathroom: true } })],
    })
    const row = screen.getByTestId('candidate-household-103')
    const glyph = within(row).getByTestId('need-glyph-bathroom')

    // The row is the ONLY control in the row.
    expect(row.tagName).toBe('BUTTON')
    expect(row.querySelectorAll('button')).toHaveLength(0)
    expect(glyph.tagName).not.toBe('BUTTON')
    // It still says what it is, to a pointer — which is the audience.
    expect(glyph).toHaveAttribute('title', 'Bathroom in unit — the cabin does not meet it')
    // And it is still the graded mark, not a decoration: this cabin has no
    // bathroom, the household asked for one, so the glyph is in the warn state.
    expect(glyph.className).toContain('bg-red-100')
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it('is a real button, so a keyboard reaches it without the search box saving', () => {
    // The list lives inside a focus-trapped dialog, so tab stops here cost
    // nothing — unlike the inline comboboxes this replaced, one per card, where every row
    // being a tab stop would have walked staff through the whole queue on
    // every card. This is what keeps a keyboard path open while `Enter` in
    // the search box stays inert.
    renderModal()
    expect(screen.getByTestId('candidate-household-102').tagName).toBe('BUTTON')
    expect(screen.getByTestId('candidate-household-102')).not.toHaveAttribute('tabindex', '-1')
  })
})

describe('AssignFamilyModal — W3, one live box and only the region below it swaps', () => {
  it('filters the list as the staff member types', async () => {
    const user = userEvent.setup()
    renderModal()
    await user.type(searchBox(), 'Nguy')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.getByTestId('candidate-household-102')).toBeInTheDocument()
  })

  it('swaps to the write-in fields the moment the last match disappears', async () => {
    const user = userEvent.setup()
    renderModal()
    await user.type(searchBox(), 'Burst pipe')
    // THE LISTBOX IS GONE, asserted directly rather than as "no `option`
    // roles anywhere" (kindred#2540). The People picker's own list
    // carries the same roles while it is open, so a document-wide `option`
    // count would answer a different question than this test is asking. The
    // listbox is the candidate list itself, which is the thing that swapped away.
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.getByTestId('write-in-region')).toBeInTheDocument()
    // The sentence explaining the swap sits OUTSIDE the region that swapped —
    // it is fixed furniture, alongside the input and the footer. Inside, it
    // made the two states differ in height, which is what moved the dialog.
    expect(screen.getByRole('dialog')).toHaveTextContent('No family matches')
  })

  it('NEVER locks the input, and keeps the very same node through the flip', async () => {
    // "It never locks. Typing continues through the moment the last match
    // disappears" — if the input were remounted, focus and the caret would be
    // lost mid-word, which is the same defect wearing different clothes.
    const user = userEvent.setup()
    renderModal()
    const before = searchBox()
    await user.type(before, 'Burst pipe')
    const after = searchBox()
    expect(after).toBe(before)
    expect(after).not.toBeDisabled()
    expect(after).toHaveFocus()
  })

  it('keeps the header and the footer MOUNTED through the flip', () => {
    /*
     * ⚠️ THIS TEST WAS NAMED "…so nothing jumps" AND COULD NOT CHECK THAT.
     *
     * jsdom has no layout engine, so node identity is the most this file can
     * assert — and a name claiming more than the body checks is worse than no
     * test, because it reads as covered. Driven in a real browser the panel
     * jumped 133px across a three-character typeahead and 28px on the flip
     * itself, while this passed.
     *
     * What actually stops the jump is two things, neither of which jsdom can
     * see: `anchor="top"` on the dialog, so a height change grows downward
     * instead of re-centring, and `h-80` (not `max-h-80`) on the swap region,
     * so the height does not change at all. Both are pinned as CLASS STRINGS
     * in the two tests below — the only honest proxy available here — and the
     * pixels are verified in a browser.
     */
    renderModal()
    const header = screen.getByTestId('assign-capacity')
    const footer = screen.getByTestId('modal-footer')
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(screen.getByTestId('assign-capacity')).toBe(header)
    expect(screen.getByTestId('modal-footer')).toBe(footer)
  })

  it('holds the swap region at a CONSTANT height, so the dialog cannot resize', () => {
    // `h-80`, never `max-h-80`. With a max-height the region shrinks to fit one
    // match and the whole card re-centres around it.
    renderModal()
    const region = screen.getByTestId('assign-swap-region')
    expect(region.className).toContain('h-80')
    expect(region.className).not.toContain('max-h-80')
  })

  it('anchors the dialog to the top rather than centring it', () => {
    // The other half: centred, the card is laid out around its own height, so
    // ANY content change moves everything above it. `ui/Modal`'s `anchor` prop
    // exists for this defect and defaults to `center` for every other caller.
    renderModal()
    const wrapper = screen.getByRole('dialog')
    expect(wrapper.className).toContain('items-start')
    expect(wrapper.className).not.toContain('items-center')
  })

  it('swaps back when a backspace reaches a match again, committing nothing', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(screen.getByTestId('write-in-region')).toBeInTheDocument()
    fireEvent.change(searchBox(), { target: { value: 'Nguy' } })
    expect(screen.queryByTestId('write-in-region')).not.toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(1)
    // THE FLIP ITSELF COMMITS NOTHING — in either direction.
    expect(props.onWriteIn).not.toHaveBeenCalled()
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it('keeps a typed note through a round trip, because the flip destroys nothing either', () => {
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'back Monday' } })
    fireEvent.change(searchBox(), { target: { value: 'Nguy' } })
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(screen.getByLabelText(/note/i)).toHaveValue('back Monday')
  })

  it('has no separate occupant field — the search box IS the name', () => {
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const region = screen.getByTestId('write-in-region')
    expect(within(region).queryByLabelText(/occupant/i)).not.toBeInTheDocument()
    // The typed text IS the occupant name, and the dialog says so — in the
    // sentence above the region, which is where the explanation of the swap
    // lives.
    expect(screen.getByRole('dialog')).toHaveTextContent('Burst pipe')
  })
})

describe('AssignFamilyModal — Enter saves from a FIELD, never from the search box', () => {
  /*
   * ⚠️ THE RULING, NOT A KEYBINDING DETAIL. `Enter` in the search box is what
   * would turn a mistyped family name into a write-in — a name one character
   * off matches nothing, and the write-in is silent about having been the
   * wrong thing to do. So the keystroke that commits lives in a field the
   * staff member had to move to on purpose.
   */
  it('does NOT write in on Enter in the search box', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    fireEvent.keyDown(searchBox(), { key: 'Enter' })
    expect(props.onWriteIn).not.toHaveBeenCalled()
  })

  it('does NOT place a family on Enter in the search box either', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Nguy' } })
    fireEvent.keyDown(searchBox(), { key: 'Enter' })
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it('writes in on Enter in the Note field', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const note = screen.getByLabelText(/note/i)
    fireEvent.change(note, { target: { value: 'back Monday' } })
    fireEvent.keyDown(note, { key: 'Enter' })
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: 'back Monday',
      partySize: null,
    })
  })

  describe('and Ctrl/Cmd+Enter commits from anywhere, including the box', () => {
    /*
     * AN AMENDMENT TO THE RULING ABOVE, not a hole in it (owner, 2026-08-29:
     * *"a small thing, but ctrl/cmd enter on the write in modal should submit
     * just like clicking 'write in'"*).
     *
     * What the ruling protects against is an ACCIDENTAL commit: a family name
     * one character off matches nothing, bare `Enter` is one keystroke away
     * from every character of it, and a write-in is silent about having been
     * the wrong thing to do. A modifier chord is not reachable by accident —
     * nobody holds Ctrl or Cmd mid-name — so it buys the shortcut back without
     * spending the protection. Bare `Enter` in the box stays swallowed, and
     * the tests above still say so.
     *
     * BOTH MODIFIERS, never one: this is a desktop product used on either
     * platform, and picking one leaves half the staff without the shortcut.
     */
    it('writes in on Ctrl+Enter in the search box', () => {
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })

      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })

      expect(props.onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Burst pipe',
        note: '',
        partySize: null,
      })
    })

    it('writes in on Cmd+Enter too', () => {
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })

      fireEvent.keyDown(searchBox(), { key: 'Enter', metaKey: true })

      expect(props.onWriteIn).toHaveBeenCalledTimes(1)
    })

    it('carries the People and Note the staff member filled in', async () => {
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'back Monday' } })
      await chooseAid('People', '3')

      fireEvent.keyDown(screen.getByLabelText(/note/i), { key: 'Enter', ctrlKey: true })

      expect(props.onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Burst pipe',
        note: 'back Monday',
        partySize: 3,
      })
    })

    it('is INERT while a family candidate still matches', () => {
      /*
       * ⚠️ THE HALF THAT WOULD BE A BUG. What the box offers with a match
       * showing is a PLACEMENT, and the chord must not quietly write in over
       * it — that is the same mistyped-name failure the ruling exists to stop,
       * reached through the shortcut instead of through bare Enter. Guarded by
       * reusing `writeIn()`'s own `offersWriteIn` check rather than a second
       * copy of the conditions, so the chord can never commit what the button
       * refuses.
       */
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Nguy' } })

      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })

      expect(props.onWriteIn).not.toHaveBeenCalled()
      expect(props.onSelect).not.toHaveBeenCalled()
    })

    it('is INERT on an empty box, exactly as the button is', () => {
      const { props } = renderModal()

      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })

      expect(props.onWriteIn).not.toHaveBeenCalled()
    })

    it('is INERT where the caller offers no write-in path at all', () => {
      // `onWriteIn` undefined is the reader who may not write one. The button
      // is not rendered at all in that state, so the chord must do nothing.
      const onSelect = vi.fn()
      renderModal({ onWriteIn: undefined, onSelect })
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })

      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })

      expect(onSelect).not.toHaveBeenCalled()
    })

    it('is INERT while a save is already in flight', () => {
      // The button carries `disabled={isSaving}`. A shortcut that can commit
      // what the button refuses is a duplicate write nobody asked for.
      //
      // TYPED FIRST, THEN THE FLAG FLIPPED, which is the only shape that
      // pins the guard: a modal rendered `isSaving` from the start has a
      // DISABLED search box, so nothing can be typed into it, `offersWriteIn`
      // is false anyway and the assertion would pass with the guard deleted.
      // That is the state a real second click lands in — the first write is
      // in flight and the box still holds what was typed.
      const onWriteIn = vi.fn()
      const props = {
        isOpen: true,
        onClose: vi.fn(),
        unit: unit(),
        parties: [party(), NGUYEN],
        units: [],
        occupants: 2,
        onSelect: vi.fn(),
        onWriteIn,
      }
      const { rerender } = render(<AssignFamilyModal {...props} />)
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      rerender(<AssignFamilyModal {...props} isSaving={true} />)

      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })

      expect(onWriteIn).not.toHaveBeenCalled()
    })

    /*
     * ⚠️ ONE KEYPRESS IS ONE WRITE, and the two handlers that both answer to
     * `Enter` are what make that worth pinning. `Note` and `People` carry the
     * ruling's other half — bare `Enter` SAVES from a field — and neither
     * looks at the modifiers, so a chord pressed in one of them ran the
     * field's `writeIn()` and then bubbled to the container's and ran it
     * again. Two `onWriteIn` calls, two round trips and two `onClose()`s from
     * one keystroke, on the commonest path there is: the caret ends up in
     * `Note` because that is the last thing staff fill in.
     *
     * The existing chord tests could not see it — they assert
     * `toHaveBeenCalledWith`, which a duplicate satisfies.
     */
    it('fires ONCE from the Note field, not once per handler', () => {
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'back Monday' } })

      fireEvent.keyDown(screen.getByLabelText(/note/i), { key: 'Enter', ctrlKey: true })

      expect(props.onWriteIn).toHaveBeenCalledTimes(1)
    })

    it('fires ONCE from the People select too', () => {
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })

      fireEvent.keyDown(aidPicker('People'), { key: 'Enter', metaKey: true })

      expect(props.onWriteIn).toHaveBeenCalledTimes(1)
    })

    it('still saves on BARE Enter from a field, exactly once', () => {
      // The other half of the ruling, and the thing the fix must not cost:
      // an unmodified `Enter` in a field is still the field's own commit.
      const { props } = renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })

      fireEvent.keyDown(screen.getByLabelText(/note/i), { key: 'Enter' })

      expect(props.onWriteIn).toHaveBeenCalledTimes(1)
    })
  })

  describe('the overwrite warning — DELETED by step 8 (kindred#2583)', () => {
    /*
     * ⚠️ THE WARNING IS GONE, AND ITS ABSENCE IS THE SPEC. Until step 8 a
     * write-in RESOLVED BY UNIT and upserted, so typing a second occupant into
     * an occupied cabin destroyed the first family's name and party size. The
     * warning was the whole of the protection against that.
     *
     * `1500000176` narrowed both write-in unique indexes onto `occupant_name`,
     * so that write now CREATES a second row beside the sitting occupant. The
     * data-loss path it guarded does not exist any more, and the sentence had
     * become false: it told staff the write would replace somebody when it no
     * longer would, DETERRING the correct action on the very feature step 8
     * switches on.
     *
     * The component's own comment anticipated exactly this — "IT RETIRES
     * ITSELF. Once a unit may hold two write-in rows this write stops
     * replacing and starts adding, and this whole block goes with it."
     * Owner ruling 2026-08-31 confirmed it goes with this PR rather than
     * waiting for the flag item.
     *
     * ⛔ DO NOT REINSTATE IT as a "two families here" notice. That is the FLAG,
     * whose design kindred#2583 records as UNRULED. A successor needs its own
     * ruling, not this block's corpse.
     */
    const OWN = {
      unit_id: 'u1',
      unit_code: 'ridge-1',
      unit_name: 'Ridge 1',
      occupant_name: 'Emma Johnson',
      note: '',
    }

    it('says nothing about replacing an occupant it would now sit BESIDE', () => {
      renderModal({ unit: unit({ write_ins: [OWN] }) })
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      const region = screen.getByTestId('write-in-region')
      expect(region).not.toHaveTextContent(/replace/i)
      expect(screen.queryByTestId('write-in-replaces')).toBeNull()
    })

    it('still OFFERS the write-in — never a refusal (kindred#2432)', () => {
      const { props } = renderModal({ unit: unit({ write_ins: [OWN] }) })
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      fireEvent.click(screen.getByRole('button', { name: /^write in$/i }))
      expect(props.onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Burst pipe',
        note: '',
        partySize: null,
      })
    })

    it('says nothing on an empty cabin either', () => {
      renderModal()
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      expect(screen.getByTestId('write-in-region')).not.toHaveTextContent(/replace/i)
    })

    it('says nothing when the only occupant is INHERITED from another unit', () => {
      renderModal({
        unit: unit({
          write_ins: [{ ...OWN, unit_id: 'u2', unit_code: 'ridge-1-a', unit_name: 'Ridge 1A' }],
        }),
      })
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      expect(screen.getByTestId('write-in-region')).not.toHaveTextContent(/replace/i)
    })

    it('says nothing about an unnamed occupant either', () => {
      renderModal({ unit: unit({ write_ins: [{ ...OWN, occupant_name: '' }] }) })
      fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
      expect(screen.getByTestId('write-in-region')).not.toHaveTextContent(/replace/i)
    })
  })

  /*
   * The server addresses a write-in by cabin and exact name, so this box sending
   * a name the cabin already holds EDITS that row: a blank Note and a blank
   * People would wipe the ones staff recorded. Only that one name is stopped.
   * A different name still goes in beside the first with no notice (above).
   */
  describe('a name this cabin already holds', () => {
    const HELD = {
      unit_id: 'u1',
      unit_code: 'ridge-1',
      unit_name: 'Ridge 1',
      occupant_name: 'Pilar Birdsong',
      note: 'arrives Saturday',
      party_size: 2,
      relation: 'own' as const,
    }
    const held = (overrides: Partial<typeof HELD> = {}) =>
      renderModal({ parties: [], unit: unit({ write_ins: [{ ...HELD, ...overrides }] }) })

    it('turns the commit off, says they are already here and points to the pencil', () => {
      const { props } = held()
      fireEvent.change(searchBox(), { target: { value: ' Pilar Birdsong ' } })
      const region = screen.getByTestId('write-in-region')
      expect(region).toHaveTextContent('“Pilar Birdsong” is already written in here')
      expect(region).toHaveTextContent(/pencil on their card/i)
      expect(screen.getByRole('button', { name: 'Write in' })).toBeDisabled()

      // Every other way to save is off too, and the footer stops offering one.
      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Enter' })
      fireEvent.keyDown(searchBox(), { key: 'Enter', ctrlKey: true })
      expect(props.onWriteIn).not.toHaveBeenCalled()
      expect(props.onClose).not.toHaveBeenCalled()
      expect(screen.queryByText(/in a field saves/)).not.toBeInTheDocument()
    })

    it.each(['Pilar Birdsong-Voss', 'pilar birdsong'])(
      'still writes in “%s”, a different name to the server, with no notice',
      (name) => {
        const { props } = held()
        fireEvent.change(searchBox(), { target: { value: name } })
        expect(screen.getByTestId('write-in-region')).not.toHaveTextContent(/already/i)
        fireEvent.click(screen.getByRole('button', { name: 'Write in' }))
        expect(props.onWriteIn).toHaveBeenCalledWith({
          occupantName: name,
          note: '',
          partySize: null,
        })
      }
    )

    it("does not match the building's own write-in of the same name: that is another row", () => {
      const { props } = renderModal({
        parties: [],
        unit: unit({
          write_ins: [
            {
              ...HELD,
              unit_id: 'u9',
              unit_code: 'ridge-house',
              unit_name: 'Ridge House',
              relation: 'ancestor',
            },
          ],
        }),
      })
      fireEvent.change(searchBox(), { target: { value: 'Pilar Birdsong' } })
      expect(screen.getByTestId('write-in-region')).not.toHaveTextContent(/already/i)
      fireEvent.click(screen.getByRole('button', { name: 'Write in' }))
      expect(props.onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Pilar Birdsong',
        note: '',
        partySize: null,
      })
    })
  })

  it('writes in from the Write in button', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    fireEvent.click(screen.getByRole('button', { name: /write in/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: null,
    })
  })

  it('puts the Write in button INSIDE the swap region, under the field it commits', () => {
    /*
     * ⚠️ THE LAST OF THE JUMP, AND IT IS THE FOOTER'S OWN HEIGHT (owner ruling
     * 2026-08-20, option C). Everything above the footer already travelled 0px
     * — header, search box, swap region, and the footer's TOP edge — but the
     * footer GREW when the button appeared inside it, 35px → 51px, so the
     * card's bottom edge dropped 16px on the flip. Nobody had measured the
     * bottom; the earlier "footer travel 0px" measured the top.
     *
     * Four fixes were mocked in a browser and this is the ruled one: the
     * button leaves the footer for the write-in region, which has a FIXED
     * height and is the one part of this dialog that is supposed to change.
     * Card 456px in both modes, footer 35px in both, and nothing outside the
     * swap region moves by a pixel — the strictest reading of W3 of the four.
     *
     * ⚠️ A DELIBERATE DIVERGENCE FROM THE ARTIFACT, which draws the button in
     * the footer beside the hint. The artifact does not honour the no-jump
     * ruling either — its card simply grows on the flip — so following it here
     * would mean importing the defect. Do not "restore" it to the footer.
     */
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const region = screen.getByTestId('write-in-region')
    const button = screen.getByRole('button', { name: /write in/i })
    expect(region).toContainElement(button)
    expect(screen.getByTestId('modal-footer')).not.toContainElement(button)
  })

  it('leaves the footer holding one line of hint in BOTH modes', () => {
    // The other half of the ruling: the footer must not gain or lose anything
    // on the flip, or the band's height moves with it. It carries exactly one
    // element either way — the hint — and the browser measures 35px on both.
    renderModal()
    const footer = screen.getByTestId('modal-footer').firstElementChild
    expect(footer?.children).toHaveLength(1)
    expect(footer?.querySelector('button')).toBeNull()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(footer?.children).toHaveLength(1)
    expect(footer?.querySelector('button')).toBeNull()
    expect(footer).toHaveTextContent('in a field saves')
  })

  it('trims the typed name — a trailing space is a typing artefact, not a name', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: '  Burst pipe  ' } })
    fireEvent.click(screen.getByRole('button', { name: /write in/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: null,
    })
  })
})

describe('AssignFamilyModal — the People field, kindred#2503', () => {
  /**
   * ⚠️ A SELECT, NOT A NUMBER INPUT (owner ruling 2026-08-23), and the change
   * is what makes a whole class of bug unreachable rather than guarded.
   *
   * `<input type="number">` sanitises anything it cannot parse to `''` BEFORE
   * React sees it, so `abc` and "nobody typed anything" are the same string.
   * The only signal that survived was `validity.badInput`, and React suppresses
   * `onChange` whenever the value string does not change — which is every
   * keystroke into an already-blank field, the field's own starting state. The
   * button read valid, the click did nothing, and the staff member saw typed
   * text sitting in a field that would not save.
   *
   * A select cannot emit a value that is not one of its options. `0`,
   * fractions, `1e3` and unparseable text are not refused — they cannot be
   * expressed. The tests that pinned each refusal are gone with the mechanism
   * they described; what replaces them is the options list below, which is the
   * single fact all of those cases now follow from.
   */
  it('draws People and Note on ONE row, People first', () => {
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const row = screen.getByTestId('write-in-fields')
    // ONE ROW is the structural claim: both captions are children of the SAME
    // flex container, which is what puts them on a line. Read that way rather
    // than off computed style -- jsdom does not apply Tailwind, so
    // `getComputedStyle(row).display` would answer `block` however the page
    // actually renders.
    const labels = Array.from(row.children)
    expect(labels).toHaveLength(2)
    for (const label of labels) expect(label).toHaveClass(...KIT_FIELD_LABEL.split(' '))
    expect(row.className).toContain('flex')
    // `querySelectorAll` walks in document order, so this is a direct read of
    // which field the row draws first. Matched by the CONTROL each caption owns.
    expect(labels[0]).toContainElement(aidPicker('People'))
    expect(labels[1]).toContainElement(screen.getByLabelText('Note'))
    // The caption's weight stops at the picker: in its list only the picked row is semibold.
    expect(aidPicker('People').parentElement).toHaveClass('font-normal')
  })

  it('offers a blank and the integers 1 to 20, and nothing else', async () => {
    // THE BOUND IS 20 (owner ruling 2026-08-23) and it is not derived from the
    // unit's capacity, deliberately. Two reasons, both measured against the
    // registry: the largest unit sleeps 19, so 20 covers every real cabin; and
    // some units record no capacity at all, so a capacity-derived list
    // would collapse to blank-only on exactly the units where writing a
    // headcount down matters most.
    //
    // IT ALSO KEEPS OVER-CAPACITY REACHABLE, which is an acceptance criterion
    // of kindred#2503 rather than an accident: six people written into a
    // four-bed room is what the card's red figure exists to show. A list
    // stopping at the room's own capacity would make that state unenterable
    // and quietly retire the red.
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const options = await aidOptions('People')
    expect(options).toEqual(['—', ...Array.from({ length: 20 }, (_, i) => String(i + 1))])
  })

  it('writes somebody in with no people count at all', () => {
    // OPTIONAL, owner ruling 2026-08-21. Most write-ins are non-rostered staff
    // and staff will type nothing; blank means the cabin is taken wholesale,
    // which is the right answer for that population. Requiring a number would
    // tax every staff write-in to buy precision only paper registrations need.
    //
    // BLANK IS THE FIRST OPTION AND THE DEFAULT, so this is also a test that
    // the select opens on it rather than on `1`.
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(aidPicked('People')).toBe('—')
    fireEvent.click(screen.getByRole('button', { name: /write in/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: null,
    })
  })

  it('sends a chosen count', async () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    await chooseAid('People', '2')
    fireEvent.click(screen.getByRole('button', { name: /write in/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: 2,
    })
  })

  it('never disables the commit on account of the People field', async () => {
    // THE GATE COLLAPSED TO `isSaving` and this pins that it stays collapsed.
    // A select cannot hold an invalid value, so a People-shaped disable would
    // be dead code — and a dead disable is how the pre-select build ended up
    // with a button that looked enabled and did nothing.
    renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(screen.getByRole('button', { name: /write in/i })).toBeEnabled()
    await chooseAid('People', '20')
    expect(screen.getByRole('button', { name: /write in/i })).toBeEnabled()
  })

  it('saves on Enter from People, as it does from Note', async () => {
    // weekend-card-vocabulary.md §6, locked: Enter saves from a FIELD, never
    // from the search box. Changing the control's type does not change which
    // half of that rule it carries.
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const people = aidPicker('People')
    await chooseAid('People', '2')
    fireEvent.keyDown(people, { key: 'Enter' })
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: 2,
    })
  })

  it('Enter in the open list picks the count and saves nothing yet', async () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const user = userEvent.setup()
    await user.click(aidPicker('People'))
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(aidPicked('People')).toBe('2')
    expect(props.onWriteIn).not.toHaveBeenCalled()
  })

  it('Esc in the open list closes the list, not the window', async () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    const user = userEvent.setup()
    await user.click(aidPicker('People'))
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('option', { name: '12' })).not.toBeInTheDocument()
    )
    expect(props.onClose).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalled()
  })

  it('still does nothing on Enter in the search box, even with a count already chosen', async () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    await chooseAid('People', '2')
    fireEvent.keyDown(searchBox(), { key: 'Enter' })
    expect(props.onWriteIn).not.toHaveBeenCalled()
  })

  it('clears the chosen count after a write-in, so the next one opens blank', async () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    await chooseAid('People', '3')
    fireEvent.click(screen.getByRole('button', { name: /write in/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: 3,
    })
    fireEvent.change(searchBox(), { target: { value: 'Caretaker' } })
    expect(aidPicked('People')).toBe('—')
  })
})

describe('AssignFamilyModal — what it refuses to offer', () => {
  it('offers no write-in at all to a caller with no write path', () => {
    renderModal({ onWriteIn: undefined })
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    expect(screen.queryByTestId('write-in-region')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /write in/i })).not.toBeInTheDocument()
  })

  it('says so plainly when there is nobody left to place', () => {
    renderModal({ parties: [], onWriteIn: undefined })
    expect(screen.getByRole('dialog')).toHaveTextContent('Everyone has a cabin')
  })

  it('will not write in an empty name', () => {
    const { props } = renderModal()
    fireEvent.change(searchBox(), { target: { value: '   ' } })
    expect(screen.queryByRole('button', { name: /write in/i })).not.toBeInTheDocument()
    expect(props.onWriteIn).not.toHaveBeenCalled()
  })
})

/**
 * kindred#2804. `parties={[]}` is how the caller spells "placement is not
 * live", and the caller does that BOTH when a scenario has placed everyone
 * (true) and when there is no scenario at all — the CampMinder mirror, where
 * nothing can be placed from this box at all (false). An empty array cannot
 * carry that distinction; `canPlace` is the second flag that does.
 */
describe('AssignFamilyModal — CampMinder mode never claims everyone is placed (kindred#2804)', () => {
  it('renders no party list and no "Everyone has a cabin" when placement is not live', () => {
    renderModal({ parties: [], canPlace: false })
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Everyone has a cabin')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
  })

  it('labels the search box as write-in-only when placement is not live', () => {
    renderModal({ parties: [], canPlace: false })
    expect(searchBox()).toHaveAccessibleName('Write in an occupant for Ridge 1')
    expect(searchBox()).toHaveAttribute('placeholder', 'Write in a name…')
  })

  it('still offers the write-in path when placement is not live', () => {
    const { props } = renderModal({ parties: [], canPlace: false })
    fireEvent.change(searchBox(), { target: { value: 'Burst pipe' } })
    fireEvent.click(screen.getByRole('button', { name: /^write in$/i }))
    expect(props.onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Burst pipe',
      note: '',
      partySize: null,
    })
  })

  it('still says "Everyone has a cabin" when placement IS live and the queue is genuinely empty', () => {
    renderModal({ parties: [], canPlace: true })
    expect(screen.getByRole('dialog')).toHaveTextContent('Everyone has a cabin')
  })

  it('defaults to placement being live, so existing callers are unaffected', () => {
    renderModal({ parties: [] })
    expect(screen.getByRole('dialog')).toHaveTextContent('Everyone has a cabin')
  })

  it('holds on an adult weekend too — the gate is `canPlace`, never the parties’ grain', () => {
    renderModal({ parties: [], canPlace: false, sessionType: 'adult' })
    expect(screen.getByRole('dialog')).not.toHaveTextContent('Everyone has a cabin')
    expect(searchBox()).toHaveAccessibleName('Write in an occupant for Ridge 1')
  })

  it('never titles the dialog "Assign" when placement is not live', () => {
    // The pill reads "Write in" here; the dialog it opens must not then say
    // "Assign to …" over a box that cannot place anyone.
    renderModal({ parties: [], canPlace: false })
    const dialog = screen.getByRole('dialog')
    expect(dialog).not.toHaveTextContent('Assign')
    expect(dialog).toHaveTextContent('Write in for Ridge 1')
    expect(dialog).toHaveAccessibleName('Write in for Ridge 1')
  })

  it('keeps "Assign to …" as the title in scenario mode, queue empty or not', () => {
    renderModal({ parties: [], canPlace: true })
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Assign to Ridge 1')
  })

  it('leaves the scenario-mode search box exactly as before when the queue is empty', () => {
    // Scenario mode is unchanged by kindred#2804. With nobody left to place,
    // the box is a write-in box and has always said so — `canPlace` must not
    // turn it back into an invitation to place a family that does not exist.
    renderModal({ parties: [], canPlace: true })
    expect(searchBox()).toHaveAccessibleName('Write in an occupant for Ridge 1')
    expect(searchBox()).toHaveAttribute('placeholder', 'Write in a name…')
  })
})

describe('AssignFamilyModal — it is the shared dialog, not a second pattern', () => {
  it('is a real dialog with the repo’s own overlay behaviour', () => {
    // `ui/Modal` carries the portal, the focus trap, the background `inert`
    // and `ui/modalStack`'s Escape ordering. Hand-rolling any of it is how a
    // board surface ends up yielding Escape to the wrong overlay.
    renderModal()
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it('closes on Escape', () => {
    const { props } = renderModal()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalled()
  })
})

/**
 * The staff-group chips — kindred#2480's Assign-modal half, owner pick "B"
 * (2026-08-24): the same row the Unplaced popout carries, but a pick PINS its
 * matches to the top instead of hiding everyone else.
 *
 * The load-bearing property is that nothing is hidden. `placementCandidates`'
 * "annotate and order, never hide" ruling is what makes the picker usable at
 * all — only a few parties ask for a bathroom, so a hiding filter would leave
 * just those rows where pinning surfaces them and keeps the rest.
 */
describe('the staff-group chips (kindred#2480)', () => {
  const BATHROOMER = party({
    household_cm_id: 201,
    display_name: 'Alvarez',
    sort_name: 'Alvarez',
    children: [{ person_cm_id: 9101, display_name: 'Mia Alvarez', age: 5, grade: 0 }],
    flags: { needs_private_bathroom: true },
  })

  function chips() {
    return within(screen.getByTestId('assign-group-chips'))
  }

  it('renders one chip per group, each carrying its count', () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    expect(chips().getByRole('button', { name: /bathroom in unit/i })).toHaveTextContent('1')
    expect(chips().getByRole('button', { name: /power/i })).toHaveTextContent('0')
  })

  it('PINS the matches and keeps everyone else listed below', async () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    await userEvent.click(chips().getByRole('button', { name: /bathroom in unit/i }))

    // The match is first. Queried by ROLE, not by a `candidate-` testid
    // prefix — the row carries nested `candidate-detail-line` and
    // `candidate-…-fit` testids that a prefix match would also collect.
    const rows = screen.getAllByRole('option')
    expect(rows[0]).toHaveTextContent(/Alvarez/)
    // ...and NOBODY is gone. This is the assertion the ruling exists for.
    expect(rows).toHaveLength(3)
    expect(screen.getByText(/Nguyen/)).toBeInTheDocument()
  })

  it('labels the pinned band with the group and its count', async () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    await userEvent.click(chips().getByRole('button', { name: /bathroom in unit/i }))
    expect(screen.getByText(/1 asked for bathroom in unit/i)).toBeInTheDocument()
    expect(screen.getByText(/everyone else/i)).toBeInTheDocument()
  })

  it('is single-select, and clicking the active chip clears the pin', async () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    const chip = () => chips().getByRole('button', { name: /bathroom in unit/i })
    await userEvent.click(chip())
    expect(chip()).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(chip())
    expect(chip()).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText(/everyone else/i)).not.toBeInTheDocument()
  })

  it('disables a zero-count chip rather than hiding it', () => {
    renderModal({ parties: [party(), NGUYEN] })
    expect(chips().getByRole('button', { name: /child under 2/i })).toBeDisabled()
  })

  it.each([
    ["Women's", false, ['Child under 2', 'Bathroom in unit', 'Power']],
    ["Men's", true, ['Bathroom in unit', 'Power']],
  ])(
    'offers on %s Weekend the chips the Unplaced list beside it does',
    (_weekend, maleOnly, expected) => {
      const guest = party({ grain: 'person', household_cm_id: 0, person_cm_id: 7001 })
      renderModal({ parties: [guest], sessionType: 'adult', maleOnly })
      const names = chips()
        .getAllByRole('button')
        .map((chip) => chip.getAttribute('aria-label'))
      expect(names).toEqual(expected)
      expect(names).toEqual(unplacedFilterGroupsFor(true, maleOnly).map((group) => group.label))
    }
  )

  it('keeps all four on a family weekend', () => {
    renderModal({ parties: [party()], sessionType: 'family' })
    expect(chips().getAllByRole('button')).toHaveLength(4)
  })

  it('leaves the footer count untouched — pinning is not filtering', async () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    const before = screen.getByText(/3 of 3/).textContent
    await userEvent.click(chips().getByRole('button', { name: /bathroom in unit/i }))
    expect(screen.getByText(/3 of 3/).textContent).toBe(before)
  })

  it('renders no chip row when there are no candidates to pin', () => {
    // Write-in-only mode: the card offered no placements, so there is no list
    // to reorder and a chip row would be four dead controls.
    renderModal({ parties: [] })
    expect(screen.queryByTestId('assign-group-chips')).not.toBeInTheDocument()
  })

  it('keeps the typed search working alongside a pin', async () => {
    renderModal({ parties: [BATHROOMER, party(), NGUYEN] })
    await userEvent.click(chips().getByRole('button', { name: /bathroom in unit/i }))
    await userEvent.type(searchBox(), 'Nguyen')
    expect(screen.getByText(/Nguyen/)).toBeInTheDocument()
    expect(screen.queryByText(/Alvarez/)).not.toBeInTheDocument()
  })
})

/** kindred#2768 (wording only): the session's type picks the noun, never a card's grain. */
describe('AssignFamilyModal — the noun is the weekend’s', () => {
  const adultReg = party({ grain: 'person', person_cm_id: 1000011, adult_reg: true })

  it.each([
    ['adult', 'guest', 'Guests', [party({ grain: 'person', person_cm_id: 1000011 })]],
    ['family', 'family', 'Families', [party()]],
    // An Adult Reg card is a person on a FAMILY board.
    ['family', 'family', 'Families', [adultReg]],
  ])('on an %s session it says %s', async (sessionType, one, Many, parties) => {
    renderModal({ sessionType, parties, unit: unit({ name: 'Cedar 1' }) })
    expect(screen.getByRole('dialog')).toHaveTextContent(`1 of 1 · click a ${one}, or keep typing`)
    expect(
      screen.getByRole('searchbox', { name: `Place a ${one} in Cedar 1, or write in a name` })
    ).toHaveAttribute('placeholder', `Place a ${one}, or write in…`)
    expect(screen.getByRole('listbox', { name: `${Many} to place in Cedar 1` })).toBeInTheDocument()

    await userEvent.type(searchBox(), 'Zzz')
    expect(screen.getByTestId('write-in-region')).toHaveTextContent(
      `No ${one} matches “Zzz” — this will be written in.`
    )
  })
})

describe('AssignFamilyModal — an adult weekend’s header says the bed types (kindred#2858)', () => {
  const beds = [
    { type: 'queen', count: 1 },
    { type: 'twin_bunk', count: 1 },
  ]
  const header = () => screen.getByTestId('assign-capacity').textContent

  it('puts them where the bed count was', () => {
    renderModal({ sessionType: 'adult', unit: unit({ sleeps: 4, beds, power_coverage: 'all' }) })
    expect(header()).toBe('2 guests · 1 queen, 1 bunk · power')
  })

  it('keeps the bed count for a room with no beds recorded', () => {
    renderModal({ sessionType: 'adult', unit: unit({ sleeps: 4, power_coverage: 'all' }) })
    expect(header()).toBe('2 guests · 4 beds · power')
  })

  it('keeps a shared cabin’s guest places, with the bed types after them', () => {
    renderModal({
      sessionType: 'adult',
      unit: unit({
        sleeps: 15,
        shareability: 'shareable',
        beds: [{ type: 'twin_bunk', count: 6 }],
      }),
    })
    expect(header()).toBe('6 of 8 guest places free · 6 bunks')
  })

  it('leaves a shared cabin with no beds recorded as it was', () => {
    renderModal({ sessionType: 'adult', unit: unit({ sleeps: 15, shareability: 'shareable' }) })
    expect(header()).toBe('6 of 8 guest places free')
  })

  it('says nothing new on a family weekend', () => {
    renderModal({ sessionType: 'family', unit: unit({ sleeps: 4, beds }) })
    expect(header()).toBe('2 of 4 beds free')
  })
})
