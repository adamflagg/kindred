/**
 * The family card is the board's atom — a household of mixed ages, not a
 * camper.
 *
 * The load-bearing tests here are the ABSENCES.
 * `docs/reference/weekend-card-vocabulary.md` §3 keeps two things off the
 * card, each for a measured reason, and each is the kind of thing a later
 * session would helpfully add back (the citation used to read "spec §3.8" and
 * pointed at a gitignored file — kindred#2072 moved the record somewhere
 * everyone can read):
 *
 *   - request text: 12 of 232 contain health vocabulary including a named
 *     diagnosis, and the roster's medical-narrative exposure was accepted for
 *     opening ONE row at a time, not for printing it across 62 cards at once;
 *   - the medical affordance: true for 62 of 62 parties.
 *
 * A flag that is always on is not a flag — which is also why a third item,
 * `needs_resolution` (true for 44 of 62), no longer lives in this list: the
 * owner removed the field outright on 2026-08-27 rather than merely keeping
 * it off this card, so there is nothing left here to pin as an absence.
 *
 * Fictional data throughout.
 */
import { DndContext } from '@dnd-kit/core'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { CHIP_SHAPES } from '../../kit/chipLooks'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { FamilyCard, FamilyCardPreview } from './FamilyCard'

// Mirrors `LodgingBoard.drag.test.tsx`'s idiom: jsdom cannot perform a real
// pointer drag, and `DndContext`'s sensor setup is irrelevant to what this
// file checks (whether dnd-kit's ATTRIBUTES land on the right element, not
// whether a drag completes), so `DndContext` is replaced with a pass-through.
// `useDraggable` itself stays real — its `attributes` computation does not
// read this context at all (verified against @dnd-kit/core 6.3.1's source:
// `role`/`tabIndex` are hard-coded, not context-derived), so this exists only
// to render the same tree the real board renders, not to make the
// assertions below possible.
/**
 * Counts BODY renders: `resolveNeedGlyphs` runs once per `FamilyCardChips`
 * render, and the chips render exactly when the memo'd body does — so its
 * call count is the body's render count, visible without exporting the inner
 * component. See the matching harness in `LodgingUnitCard.test.tsx`.
 */
const bodyRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('./needGlyphs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./needGlyphs')>()
  return {
    ...actual,
    resolveNeedGlyphs: (...args: Parameters<typeof actual.resolveNeedGlyphs>) => {
      bodyRenders.count += 1
      return actual.resolveNeedGlyphs(...args)
    },
  }
})

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: ({ children }: { children: ReactNode }) => <>{children}</>,
  }
})

/**
 * Opening a need-glyph tooltip mounts a permission probe (the lazy
 * explain-text fetch — `NeedGlyph.test.tsx` is that feature's spec). This
 * file renders cards with no AuthProvider, so the probe reads a mocked
 * no-permission answer and the label tooltips pinned below stay exactly as
 * they were: the mock IS the "user without bunking.manage" case.
 */
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    permissions: [],
    isAdmin: false,
    hasPermission: () => false,
    hasAnyPermission: () => false,
  }),
}))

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

function confirmedUnit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cedar-1',
    name: 'Cedar 1',
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 5,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: true,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.5,
    map_y: 0.5,
    ...overrides,
  }
}

const REQUEST_TEXT = 'Please put us near the Garcia family, and we need a ground-floor room.'

/**
 * Which of the two history marks R3 drew, read off its tooltip.
 *
 * The mark is a 16px ICON with no text (kindred#2072), so `getByText`
 * cannot see it any more. The tooltip is the only place the word lives, and
 * reading it here rather than asserting on an icon class keeps these tests
 * about the FACT the card states.
 */
function historyMark(): string | null {
  const mark = screen.getByTestId('family-card-history')
  fireEvent.focus(mark)
  const label = screen.getByRole('tooltip').textContent
  fireEvent.blur(mark)
  return label
}

describe('FamilyCard — what it shows', () => {
  // kindred#2152: the badge used to render the server's raw `party_size`,
  // which became a BED count under kindred#1925/#2046 (it drops
  // blank/placeholder adult slots and discounts an under-18-month infant) and
  // can legitimately disagree with the names actually printed on the card.
  // The default fixture's `party_size: 4` deliberately overstates its one
  // named adult + two named children (3) -- the badge must show the count
  // that agrees with what's printed below it, not the raw report.
  it('shows the count of adults and children actually printed, not the raw party_size', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.queryByText('4')).not.toBeInTheDocument()
  })

  // kindred#1946's nameless-row cleanup runs on the next successful derived
  // sync, not on merge -- prod still carries rows like these today, so the
  // badge must already be correct with them present.
  it('excludes blank and placeholder adult rows from the badge even though party_size still counts them', () => {
    render(
      <FamilyCard
        party={party({
          party_size: 5,
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: '', relationship: '' },
            { adult_number: 3, display_name: 'NA', relationship: '' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    // 1 named adult + 2 named children = 3, not the reported 5.
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('shows children with ages, which is the entire point of a similar-ages match', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByText(/Noah/)).toBeInTheDocument()
    expect(screen.getByText(/8/)).toBeInTheDocument()
    expect(screen.getByText(/Ava/)).toBeInTheDocument()
    expect(screen.getByText(/5/)).toBeInTheDocument()
  })

  it('truncates the child’s age to whole years, never rounding up', () => {
    // kindred#2074: `persons.age` is CampMinder's yy.mm; months never exceed
    // .11, so a child of 6.11 -- six years, eleven months -- is six, not
    // seven. The card truncates; only the detail panel keeps `(Y)Y.MM`.
    render(
      <FamilyCard
        party={party({
          children: [
            { person_cm_id: 9001, display_name: 'Noah', age: 6.11, grade: 0 },
            { person_cm_id: 9002, display_name: 'Ava', age: 0.06, grade: 0 },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText('Noah (6)')).toBeInTheDocument()
    expect(screen.getByText('Ava (0)')).toBeInTheDocument()
    expect(screen.queryByText(/Noah \(7\)/)).not.toBeInTheDocument()
  })

  it('shows the attending adults on the grey line beneath the children', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'Liam Johnson', relationship: 'Father' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    // The surname they share is printed once at the end of the line rather
    // than on each name (kindred#2180) -- so this asserts on the LINE, not on
    // a per-adult span that no longer holds a whole name.
    expect(screen.getByTestId('family-card-adults')).toHaveTextContent('Emma · Liam Johnson')
  })

  it('drops blank adult slots -- family_camp_adults is not a fixed five', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: '', relationship: '' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    const adultsLine = screen.getByText(/Emma Johnson/).parentElement
    expect(adultsLine).toHaveTextContent('Emma Johnson')
    expect(adultsLine).not.toHaveTextContent('·')
  })

  it('removes the household salutation from the card entirely', () => {
    // kindred#2074: display_name is CampMinder's mailing_title, which
    // disagrees with the actual adult list on 26.7% of 2026 households.
    // Deletion, not a demotion to the grey line -- the grey line is adults.
    render(<FamilyCard party={party({ display_name: 'Mr. and Mrs. Johnson' })} onOpen={vi.fn()} />)
    expect(screen.queryByText('Mr. and Mrs. Johnson')).not.toBeInTheDocument()
  })

  it('keeps the guest’s own name for an adult weekend party (person grain)', () => {
    // Person-grain parties are one guest, not a household -- there is no
    // untrustworthy salutation to remove, so the identity line is unchanged.
    render(
      <FamilyCard
        party={party({
          grain: 'person',
          display_name: 'Priya Patel',
          children: [],
          adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Priya Patel')
  })

  it('falls back rather than leaving a blank identity line for a nameless child', () => {
    // `_person_display_name` (unlike `household_display_name`) has no
    // fallback and returns '' when a synced person has no preferred_name,
    // first_name, or last_name on file. Before the salutation was removed
    // this was invisible -- the bold line came from `display_name`, never
    // from a child's own name. Now it is the ONLY source for a household
    // card, so a blank name must not leave the button with no accessible
    // text at all.
    render(
      <FamilyCard
        party={party({
          children: [{ person_cm_id: 9001, display_name: '', age: 6, grade: 1 }],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Unnamed camper (6)')
  })

  it('renders a person-grain party’s own children, with CampMinder precision, not truncated', () => {
    // Person-grain (adult weekend) parties don't carry children under
    // today's sync (`_build_person_parties` never sets the field), but the
    // grey line's fallback for the rare case it does is real code, not dead
    // weight -- it should render, and keep the full (Y)Y.MM the household
    // branch above deliberately does NOT use.
    render(
      <FamilyCard
        party={party({
          grain: 'person',
          display_name: 'Priya Patel',
          adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
          children: [{ person_cm_id: 9001, display_name: 'Kai Patel', age: 6.11, grade: 1 }],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText('Kai Patel (6.11)')).toBeInTheDocument()
  })

  it('falls back for a nameless child on the person-grain grey line too', () => {
    // The two child lists share one renderer (kindred#2153), so the blank-name
    // fallback pinned above for the household bold line must hold here as
    // well. Pinned separately because a shared renderer is exactly the thing a
    // later session could re-split, and this branch would go quiet first.
    render(
      <FamilyCard
        party={party({
          grain: 'person',
          display_name: 'Priya Patel',
          adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
          children: [{ person_cm_id: 9001, display_name: '', age: 6.11, grade: 1 }],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText('Unnamed camper (6.11)')).toBeInTheDocument()
  })

  it('separates multiple children with a middot on both child lines', () => {
    // The separator is the one piece of the child list with no other test
    // holding it, and it is shared by both lines. Order is youngest-first
    // (kindred#2254), so the default fixture's Noah(8)/Ava(5) prints Ava
    // before Noah — see the dedicated ordering tests below for that half.
    const { unmount } = render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByTestId('family-card-name')).toHaveTextContent(
      'Ava Johnson (5) · Noah Johnson (8)'
    )
    unmount()

    render(
      <FamilyCard
        party={party({
          grain: 'person',
          display_name: 'Priya Patel',
          adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
          children: [
            { person_cm_id: 9001, display_name: 'Kai Patel', age: 6.11, grade: 1 },
            { person_cm_id: 9002, display_name: 'Mia Patel', age: 4.02, grade: 0 },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText('Mia Patel (4.02)').parentElement).toHaveTextContent(
      'Mia Patel (4.02) · Kai Patel (6.11)'
    )
  })

  it('omits an age it does not have rather than inventing one', () => {
    render(
      <FamilyCard
        party={party({
          children: [{ person_cm_id: 9001, display_name: 'Noah', age: null, grade: null }],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText(/Noah/)).toBeInTheDocument()
    expect(screen.queryByText(/Noah \(0\)/)).not.toBeInTheDocument()
  })

  describe('children order is youngest-first (kindred#2254)', () => {
    it('orders three children youngest to oldest on the bold identity line', () => {
      render(
        <FamilyCard
          party={party({
            children: [
              { person_cm_id: 9001, display_name: 'Noah', age: 8, grade: 3 },
              { person_cm_id: 9002, display_name: 'Ava', age: 5, grade: 0 },
              { person_cm_id: 9003, display_name: 'Mia', age: 2, grade: null },
            ],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.getByTestId('family-card-name')).toHaveTextContent(
        'Mia (2) · Ava (5) · Noah (8)'
      )
    })

    it('trails an unknown-age child rather than sorting it first', () => {
      // `age: null` is this field's already-converted unknown-age sentinel
      // (the API collapses the raw `0.0` -- kindred#2088 -- before it ever
      // reaches the wire). A comparator naive enough to do
      // `(a.age ?? 0) - (b.age ?? 0)` would treat that null as "age 0" and
      // sort it FIRST under an ascending youngest-first order -- the exact
      // opposite of the intent, and wrong in a way that looks right. It
      // belongs in its own bucket at the end instead.
      render(
        <FamilyCard
          party={party({
            children: [
              { person_cm_id: 9001, display_name: 'Noah', age: 8, grade: 3 },
              { person_cm_id: 9002, display_name: 'NoBirthdate', age: null, grade: null },
              { person_cm_id: 9003, display_name: 'Ava', age: 5, grade: 0 },
            ],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.getByTestId('family-card-name')).toHaveTextContent(
        'Ava (5) · Noah (8) · NoBirthdate'
      )
    })

    it('never mutates the children array the API sent — other surfaces read the same reference', () => {
      const children = [
        { person_cm_id: 9001, display_name: 'Noah', age: 8, grade: 3 },
        { person_cm_id: 9002, display_name: 'Ava', age: 5, grade: 0 },
      ]
      render(<FamilyCard party={party({ children })} onOpen={vi.fn()} />)
      // Still oldest-first, exactly as passed in — a display-only reorder
      // must produce its own copy, never `Array.prototype.sort` in place.
      expect(children.map((c) => c.person_cm_id)).toEqual([9001, 9002])
    })
  })

  // The two NEED chips this file used to assert here are glyphs now
  // (kindred#2072). The positive assertion lives in "the need glyphs"; their
  // absence as words is pinned in "the marks kindred#2072 STRUCK". Deleted
  // rather than softened — a test that still passed with either shape on the
  // card would defend neither.
  //
  // The mandatory-accommodation chip this test used to assert here is struck
  // too now, on the same terms — see "the marks kindred#2072 STRUCK" for the
  // absence, pinned under the staff ruling that moved it off the board.

  it('marks a returning household', () => {
    render(<FamilyCard party={party({ is_returning: true })} onOpen={vi.fn()} />)
    // R3: an icon, not the word. The tooltip carries the word, and
    // "Returning / First-time is a 20px icon" below pins the geometry.
    expect(historyMark()).toBe('Returning family')
  })

  it('marks a first-time household when is_returning is false', () => {
    render(<FamilyCard party={party({ is_returning: false })} onOpen={vi.fn()} />)
    expect(historyMark()).toBe('First-time family')
  })

  it('marks a first-time household when is_returning is undefined', () => {
    const p = party()
    delete p.is_returning
    // No `as RosterPartyRow` here: `is_returning` is optional on the row, so
    // `delete` leaves `p` at its declared type and the assertion only hid
    // that from the reader (`@typescript-eslint/no-unnecessary-type-assertion`).
    render(<FamilyCard party={p} onOpen={vi.fn()} />)
    expect(historyMark()).toBe('First-time family')
  })

  // RECORDED SPEC CHANGE (kindred#2767, owner ruling 2026-09-23). This test
  // used to pin SILENCE for an adult weekend guest, because the API never
  // computed `is_returning` at person grain. It does now -- one returning
  // rule, any prior enrolled adult session, by the guest's own id -- so the
  // mark draws, and it names a GUEST, not a family.
  it('marks an adult weekend guest returning or first-time, as a guest (person grain)', () => {
    const { unmount } = render(
      <FamilyCard party={party({ grain: 'person', is_returning: true })} onOpen={vi.fn()} />
    )
    expect(historyMark()).toBe('Returning guest')
    unmount()

    render(<FamilyCard party={party({ grain: 'person', is_returning: false })} onOpen={vi.fn()} />)
    expect(historyMark()).toBe('First-time guest')
  })

  // The `unverified` ("Fit not verified") and `unmet` ("No power") chips are
  // both struck (vocabulary §3). The RULE behind them is untouched and still
  // tested — `rosterAttention.test.ts` owns the confirmed-cabin gate and the
  // per-need verdicts, which is where it always belonged; these two only ever
  // asserted that the card printed the result. Their negative pins are in
  // "the marks kindred#2072 STRUCK".

  it('marks the party that did not request sharing when it is in a flagged slot', () => {
    // Keyed off the RESOLVED verdict, not the registration gate: the gate is
    // superseded wherever the Family Camp form answered.
    render(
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
    )
    expect(screen.getByText('Did not request sharing')).toBeInTheDocument()
  })

  it('does not call a party out for declining when it has the room to itself', () => {
    render(
      <FamilyCard
        party={party({
          share: {
            preference: 'no_share',
            proximity: [],
            request_text: '',
          },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Declined sharing')).not.toBeInTheDocument()
  })

  it('never nests an interactive control inside another one — checked by ROLE, not TAG (kindred#2222)', () => {
    // The guard behind the chip's `sr-only` detail (kindred#2177), re-keyed
    // for kindred#2222. The original version of this guard matched on the
    // TAG (`button button`), which a `<div>` frame defeats trivially even
    // when it is STILL an ARIA button: `useDraggable`'s `attributes` carries
    // `role: 'button'` + `tabIndex: 0` UNCONDITIONALLY, so a naive tag swap
    // that still spreads them onto the frame recreates
    // `<div role="button" tabindex="0">` — which assistive tech, and the
    // HTML content model, still treat as a button. A tag-based selector
    // cannot see that; a role-based one can, because `getAllByRole('button')`
    // resolves the computed ACCESSIBLE role (explicit `role="button"` as well
    // as a native `<button>` tag), not the literal tag name.
    const { container } = render(
      <FamilyCard
        party={party({
          share: {
            preference: 'no_share',
            proximity: ['with'],
            request_text: '',
            eligibility: 'open',
            eligibility_source: 'form',
          },
        })}
        onOpen={vi.fn()}
      />
    )
    // Retargeted off the struck `Wants to share` word chip, then off the
    // struck `Answers disagree` chip (kindred#2072/#2521 pattern; the latter
    // struck 2026-08-24 — see "the marks kindred#2072 STRUCK") onto the
    // always-on `ShareMarks` anchor button, which any household-grain party
    // with a share block draws regardless of its content (`resolveShareAnchor`
    // rule 1). This assertion only ever proved the fixture rendered enough of
    // the share block for the button-nesting sweep below to be meaningful; it
    // never depended on which interactive element did that.
    expect(screen.getByRole('button', { name: /^Share: / })).toBeInTheDocument()
    const roleButtons = within(container).getAllByRole('button')
    expect(roleButtons.length).toBeGreaterThan(0)
    for (const outer of roleButtons) {
      const nested = roleButtons.filter((el) => el !== outer && outer.contains(el))
      expect(nested).toHaveLength(0)
      // Catches a focusable-but-not-role="button" descendant too — e.g. an
      // element some future edit makes tabbable without giving it a role.
      expect(outer.querySelectorAll('[tabindex]:not([tabindex="-1"])')).toHaveLength(0)
    }
  })

  // Same grain guard, for the always-on anchor `ShareMarks` mounts
  // (`resolveShareAnchor`'s rule 1): a person-grain party has no share
  // question to answer, so it must not draw the dotted "unanswered" mark
  // for a question it was never asked. `ShareMarks.test.tsx` pins this at
  // the component's own level; this pins it through the card that mounts it.
  it('renders no share anchor for an adult weekend guest (person grain)', () => {
    render(<FamilyCard party={party({ grain: 'person' })} onOpen={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Share: / })).not.toBeInTheDocument()
  })

  // The two tests this replaced ("shows a share request as one chip covering
  // both `with` and `similar_ages`" / "shows a similar-ages request even
  // without an explicit `with`") pinned the OLD collapsed-chip behaviour —
  // `wantsToShare`'s OR of the two proximity kinds into one "Wants to share"
  // chip. That behaviour is gone, not moved: the 2026-08-22 ruling replaced
  // it with `ShareMarks`' cluster, which draws each ticked box as its own
  // icon with no OR/dominance (a dominance rule was proposed and explicitly
  // REVERSED by the owner the same day — `shareMarks.ts`'s header comment).
  // The underlying grading is tested where it now lives: `shareMarks.test.ts`
  // (the pure truth table) and `ShareMarks.test.tsx` (the rendered marks).
  // The struck chips' absence is pinned below in "the marks kindred#2072
  // STRUCK"; the replacement marks' presence is pinned in "the share marks
  // (2026-08-22 ruling)".

  describe('single-parent flag (kindred#2254 half 2)', () => {
    /*
     * ⚠️ THE COMMENT THAT USED TO SIT HERE IS SUPERSEDED, and is rewritten
     * rather than deleted because it recorded a real earlier scoping.
     *
     * It said #2072 replaced ONLY the two need chips, so this one "stays as
     * words" in the muted `Near another family` grammar and did not wait on
     * #2072. The 2026-08-19 rulings went further: S2 moves the mark off the
     * chip row entirely, onto line 2 before the adult it describes, and Sa
     * makes it AMBER — First-time's tone — precisely because borrowing the
     * sharing chips' grammar made a fact about who is in the room read as a
     * preference the household expressed.
     *
     * The geometry and the colour are pinned in "single parent is a mark on
     * line 2"; what stays here is the DERIVATION, which is unchanged and is
     * the half that had the bug.
     */
    it('flags a household with exactly one attending adult', () => {
      // The default fixture already has one adult (`Emma Johnson`).
      render(<FamilyCard party={party()} onOpen={vi.fn()} />)
      expect(screen.getByTestId('family-card-single-parent')).toBeInTheDocument()
    })

    it('says nothing when two adults are attending', () => {
      render(
        <FamilyCard
          party={party({
            adults: [
              { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
              { adult_number: 2, display_name: 'Liam Johnson', relationship: 'Father' },
            ],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    })

    // A placeholder slot ("NA", "-", ...) is not an attending adult
    // (`isAttendingAdultName`, kindred#1925) — a household with ONE real
    // adult and four placeholder slots is still one attending adult, and a
    // household with ZERO real adults is a data gap, not a single parent.
    it('does not count a placeholder slot as a second parent', () => {
      render(
        <FamilyCard
          party={party({
            adults: [
              { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
              { adult_number: 2, display_name: 'NA', relationship: '' },
            ],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.getByTestId('family-card-single-parent')).toBeInTheDocument()
    })

    // OD-52 owner ruling: the mark is for a parent who is the ONLY adult. Once
    // an Adult Reg adult joins the card it goes away, and it never lands on a
    // joined Adult Reg adult.
    it('says nothing once an Adult Reg adult has joined the one form adult', () => {
      render(
        <FamilyCard
          party={party({
            adults: [
              { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
              { adult_number: 2, display_name: 'Samuel Johnson', adult_reg: true },
            ],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    })

    it('never marks a family whose only attending adult is a joined Adult Reg adult', () => {
      render(
        <FamilyCard
          party={party({
            adults: [{ adult_number: 1, display_name: 'Samuel Johnson', adult_reg: true }],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    })

    it('says nothing when no adult is named at all — a data gap, not a single parent', () => {
      render(<FamilyCard party={party({ adults: [] })} onOpen={vi.fn()} />)
      expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    })

    // Person-grain parties (adult weekend guests) ARE their own identity —
    // there is no separate "attending adults" list to be short one of.
    // `attendingAdults` already returns `[]` for this grain, so the
    // household-composition question does not apply.
    it('never flags an adult weekend guest (person grain) as a single parent', () => {
      render(
        <FamilyCard
          party={party({
            grain: 'person',
            display_name: 'Priya Patel',
            adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
            children: [],
          })}
          onOpen={vi.fn()}
        />
      )
      expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    })
  })
})

describe('FamilyCard — weekend-card-vocabulary §3, what must stay off it', () => {
  it('never prints request text on the card', () => {
    // THE regression guard. 12 of 232 request texts carry health vocabulary
    // including a named diagnosis; the roster's accepted exposure was one row
    // at a time, not 62 cards at once. It lives on the detail panel.
    render(
      <FamilyCard
        party={party({
          share: {
            preference: 'yes_share',
            proximity: ['with'],
            request_text: REQUEST_TEXT,
          },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText(REQUEST_TEXT)).not.toBeInTheDocument()
    expect(screen.queryByText(new RegExp('ground-floor'))).not.toBeInTheDocument()
  })

  it('never offers a medical affordance', () => {
    // This used to be driven by `has_medical_narrative`, deleted in
    // kindred#1889 for being true for 62 of 62 parties. The card was already
    // right to ignore it; the assertion outlives the flag because the
    // narrative belongs on FamilyDetailsPanel, one household at a time.
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.queryByText(/Medical/i)).not.toBeInTheDocument()
  })
})

describe('FamilyCard — opening the detail panel', () => {
  it('calls back with the party when clicked', async () => {
    const onOpen = vi.fn()
    render(<FamilyCard party={party()} onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  // The card is one target: its padding, and the empty part of the icons' row.
  it.each(['adult', 'family'])(
    'opens from anywhere on the card, on a weekend of type %s',
    async (sessionType) => {
      const onOpen = vi.fn()
      const row = party({ is_returning: true })
      const { container } = render(
        <FamilyCard party={row} sessionType={sessionType} onOpen={onOpen} />
      )
      const frame = container.querySelector('[data-family-card]') as HTMLElement
      await userEvent.click(frame)
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(row)
      await userEvent.click(frame.lastElementChild as HTMLElement)
      expect(onOpen).toHaveBeenCalledTimes(2)
    }
  )

  it('does not open from an icon, nor from the words an icon shows', async () => {
    const onOpen = vi.fn()
    render(<FamilyCard party={party({ is_returning: true })} onOpen={onOpen} />)
    const icon = screen.getByTestId('family-card-history')
    await userEvent.click(icon.querySelector('svg') as SVGElement)
    // The bubble is drawn outside the card, but React still passes its clicks up through it.
    await userEvent.click(screen.getByRole('tooltip'))
    expect(onOpen).not.toHaveBeenCalled()
  })

  // Pressed and slid off, the browser sends the click to the frame, the nearest element round both points.
  it('does not open when the press began on an icon or the note corner and ended on the card', async () => {
    const onOpen = vi.fn()
    const corner = <button type="button">Note</button>
    const { container } = render(
      <FamilyCard
        party={party({ is_returning: true })}
        noteSlots={{ corner: <span>{corner}</span> }}
        onOpen={onOpen}
      />
    )
    const frame = container.querySelector('[data-family-card]') as HTMLElement
    const slideOnto = (target: Element) =>
      userEvent.pointer([
        { keys: '[MouseLeft>]', target },
        { keys: '[/MouseLeft]', target: frame },
      ])
    await slideOnto(screen.getByRole('button', { name: 'Note' }))
    await slideOnto(screen.getByTestId('family-card-history'))
    expect(onOpen).not.toHaveBeenCalled()
    // From the name it does: the name and the padding round it are one target.
    await slideOnto(screen.getByTestId('family-card-name'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    // And one slip does not stop the next plain click.
    await slideOnto(screen.getByRole('button', { name: 'Note' }))
    await userEvent.click(frame)
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('is a real button, so it is reachable by keyboard', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Johnson/ })).toBeInTheDocument()
  })
})

describe('FamilyCard — draggable state does not recreate an ARIA button on the frame (kindred#2222 residual)', () => {
  // The guard at "never nests an interactive control..." above never actually
  // exercises `isDraggable={true}` — every render in this file up to here
  // leaves it at its `false` default, so `useDraggable`'s conditional spread
  // (`{...(isDraggable ? attributes : {})}`) always evaluates to `{}`
  // regardless of which element it's spread onto. That means the ACTUAL
  // regression this file exists to guard against — dnd-kit's `attributes`
  // (which carry `role: 'button'` + `tabIndex: 0` unconditionally, per
  // `useDraggable`'s own doc) landing back on the outer frame — has never
  // been reachable by any assertion here. This is the one render that
  // reaches it.
  it('keeps dnd-kit’s attributes off the frame when the card is actually draggable', () => {
    const { container } = render(
      <DndContext>
        <FamilyCard party={party()} isDraggable={true} onOpen={vi.fn()} />
      </DndContext>
    )
    const frame = container.querySelector('[data-family-card]')
    expect(frame).not.toBeNull()
    // The frame legitimately carries dnd-kit's LISTENERS while draggable (so
    // a drag can start from anywhere on the card) -- it must not also carry
    // dnd-kit's ATTRIBUTES. Those are two different halves of what
    // `useDraggable` returns, and only one belongs on this element.
    expect(frame).not.toHaveAttribute('role')
    expect(frame).not.toHaveAttribute('tabindex')
    // The FRAME never joins the button count, draggable or not — that is the
    // assertion, and it is why this no longer counts to exactly one. The chip
    // row legitimately holds tooltip triggers of its own since kindred#2072
    // (the need glyphs and R3's history mark), and they are SIBLINGS of the
    // card's control rather than descendants of the frame's role, which is
    // the property this guard exists to protect.
    const roleButtons = within(container).getAllByRole('button')
    expect(roleButtons).not.toContain(frame)
    // The first control in document order is still the card's own opener.
    expect(roleButtons[0]).toBe(frame?.querySelector('button'))
  })

  it('would still catch a bare tabIndex left on the frame even without a role', () => {
    // The role-keyed guard above only walks INSIDE each `getAllByRole
    // ('button')` match -- `outer.querySelectorAll('[tabindex]...')`. A
    // `tabIndex` added directly to the FRAME, which never carries a
    // "button" role itself, sits outside every button's subtree and is
    // invisible to that loop no matter how draggable the card is. Scanning
    // the whole container instead is what catches it: every element that is
    // actually in the tab order must be one of the accessible buttons, full
    // stop -- not "every button's descendants are clean".
    const { container } = render(
      <DndContext>
        <FamilyCard party={party()} isDraggable={true} onOpen={vi.fn()} />
      </DndContext>
    )
    const tabbable = Array.from(container.querySelectorAll('[tabindex]:not([tabindex="-1"])'))
    const roleButtons = within(container).getAllByRole('button')
    for (const el of tabbable) {
      expect(roleButtons).toContain(el)
    }
  })
})

describe('FamilyCardPreview — the drag overlay', () => {
  // WHY A SEPARATE COMPONENT EXISTS AT ALL. dnd-kit's `useDraggable`
  // registers its node UNCONDITIONALLY — `disabled` only nulls the listeners
  // (verified in @dnd-kit/core 6.3.1). So rendering a real `FamilyCard` inside
  // `<DragOverlay>` registers a SECOND draggable under the same `partyKey`,
  // overwrites the source card's registry entry, and then deletes it outright
  // when the overlay unmounts — leaving the card the staff member just dropped
  // absent from `draggableNodes`, with its own effect never re-firing.
  //
  // Summer hit this first and hand-rolls plain markup in its own DragOverlay
  // (`BunkingBoardByArea.tsx:662-702`) for exactly this reason. This is that
  // precedent, shared rather than duplicated so the two cannot drift.
  it('renders the family without registering a draggable', () => {
    const { container } = render(<FamilyCardPreview party={party()} />)
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Johnson')
    expect(container.querySelector('[aria-roledescription="draggable"]')).toBeNull()
  })

  it('carries no card-opening control, so it cannot steal the click target', () => {
    render(<FamilyCardPreview party={party()} />)
    // The identity lines are plain text in the overlay — the real card wraps
    // them in a `<button>` that calls `onOpen`, and the overlay has no
    // `onOpen` to call.
    expect(screen.getByTestId('family-card-name').closest('button')).toBeNull()
    // It DOES carry the chip row's own tooltip triggers, because it shares
    // `FamilyCardChips` rather than copying it — the always-on share anchor
    // (2026-08-22, `ShareMarks`) and R3's history mark here. That is the
    // sharing working, not a leak: this used to assert "no button at all",
    // which only held while no chip had a tooltip, then "exactly one button"
    // (R3 alone), which only held before the anchor became always-on.
    expect(screen.getAllByRole('button')).toEqual([
      screen.getByRole('button', { name: 'Share: Not answered' }),
      screen.getByTestId('family-card-history'),
    ])
  })

  it('shows the same children and truncated ages the real card does', () => {
    // It is the card being dragged, so it has to LOOK like the card. Sharing
    // the body is what keeps that true without a second copy to maintain.
    render(<FamilyCardPreview party={party()} />)
    expect(screen.getByText(/Noah Johnson \(8\)/)).toBeInTheDocument()
  })
})

/*
 * The occupant card's own scale, which is NOT the unit card's.
 *
 * Summer's `CamperCard` sits inside a `BunkCard` and steps down from it:
 * `text-sm` name over `text-xs` secondary, where the bunk title above is
 * `text-lg`. So a `FamilyCard` inside a `LodgingUnitCard` steps down the same
 * way — it does not inherit the unit card's body size, or the household name
 * would print as large as the room name holding it.
 *
 * Classes, not computed style: jsdom parses no Tailwind.
 */
describe('FamilyCard — summer’s occupant-card geometry', () => {
  /*
   * `CamperCard` is `rounded-xl border-2 p-2.5`. This card was `rounded-lg`,
   * a 1px border and `px-2 py-1.5` -- which read as a table row sitting inside
   * a card, the same criticism that started this exercise, one level down.
   *
   * `overflow-hidden` is deliberately NOT copied. `CamperCard` needs it to
   * clip an absolutely-positioned gradient at its foot; this card has no such
   * element, so the class would be cargo.
   */
  it('wears CamperCard’s radius, border and padding', () => {
    const { container } = render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    const card = container.querySelector('[data-family-card]')
    expect(card).toHaveClass('rounded-xl')
    expect(card).toHaveClass('border-2')
    expect(card).toHaveClass('p-2.5')
  })

  it('drops the row-shaped chrome it replaces', () => {
    // Left alongside the new classes these fight them: `rounded-lg` loses the
    // corner, and `px-2 py-1.5` beats `p-2.5` on the axes it sets.
    const { container } = render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    const card = container.querySelector('[data-family-card]')
    expect(card).not.toHaveClass('rounded-lg')
    expect(card).not.toHaveClass('px-2')
    expect(card).not.toHaveClass('py-1.5')
  })

  it('carries the same geometry into the drag overlay', () => {
    /*
     * Shared frame, so this passes for free -- and fails the moment somebody
     * hand-rolls a second one.
     *
     * The overlay is a plain `div` and carries no `data-family-card`: it must
     * not call `useDraggable`, and marking it as a card invites a future
     * selector to treat it as one. Assert on the rendered root instead.
     */
    const { container } = render(<FamilyCardPreview party={party()} />)
    const overlay = container.firstElementChild
    expect(overlay).toHaveClass('rounded-xl')
    expect(overlay).toHaveClass('border-2')
    expect(overlay).toHaveClass('p-2.5')
  })
})

describe('FamilyCard — summer’s type scale', () => {
  function arbitraryTextSizes(container: HTMLElement): string[] {
    const card = container.querySelector('[data-family-card]')
    if (!card) throw new Error('no card rendered')
    return [card, ...card.querySelectorAll('*')]
      .flatMap((el) => Array.from(el.classList))
      .filter((cls) => /^text-\[\d+px\]$/.test(cls))
  }

  it('uses the stock scale everywhere, with no arbitrary pixel sizes left', () => {
    const { container } = render(
      <FamilyCard
        party={party({
          is_returning: true,
          flags: { needs_private_bathroom: true, needs_power: true },
          share: { proximity: ['with', 'near'], eligibility: 'named' },
        })}
        unit={confirmedUnit()}
        sharedSlot
        onOpen={vi.fn()}
      />
    )
    expect(arbitraryTextSizes(container)).toEqual([])
  })

  it('sets the card’s bold identity line at summer’s CamperCard name size', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByTestId('family-card-name')).toHaveClass('text-sm')
  })

  it('sets the adults line one step below the children, as summer steps its secondary line', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'Liam Johnson', relationship: 'Father' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    // Each adult gets its own `<span>`, so the size is asserted on the LINE
    // that holds them all — an inner span would pin nothing.
    const line = screen.getByTestId('family-card-adults')
    expect(line).toHaveTextContent('Emma · Liam Johnson')
    expect(line).toHaveClass('text-xs')
  })

  it('draws its word chip as the kit pill', () => {
    // Retargeted TWICE now. First off the struck `Power` NEED chip onto the
    // `Near another family` word chip (kindred#2072). That word chip is
    // itself struck now (2026-08-22 — see "the marks kindred#2072 STRUCK"),
    // replaced by `ShareMarks`' icon cluster, which carries no `text-xs`
    // chip class at all — so this retarget lands on `Did not request
    // sharing` instead (kindred#2072/#2521 pattern). The size is the
    // app-wide pill's since #3802 (owner, 2026-12-23), 11.5px, not summer's 12px meta size.
    render(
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
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByText('Did not request sharing')).toHaveClass(...CHIP_SHAPES.pill.split(' '))
  })

  it('sets the need glyph at the chip row’s own icon size, in a chip-height box', () => {
    // The glyph replaced a `text-xs` chip and has to sit on the same line as
    // the ones that remain, so its BOX matches their height: `h-5 w-5` is
    // 20px, the same as a word chip's 2px padding around 16px of line. It was
    // `p-0.5` — an 18px box against 20px chips, which reads as a misalignment
    // rather than as a smaller mark. The board-wide arbitrary-size sweep
    // covers `text-[Npx]` and would not see either, so both get a pin here.
    render(
      <FamilyCard
        party={party({ flags: { needs_power: true } })}
        unit={confirmedUnit({ power_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    const glyph = screen.getByTestId('need-glyph-power')
    expect(glyph.querySelector('svg')).toHaveClass('h-3', 'w-3')
    expect(glyph).toHaveClass('h-5', 'w-5')
  })

  it('carries the same scale into the drag overlay', () => {
    // The overlay shares `FamilyCardIdentity`/`FamilyCardChips`, so this
    // passes for free — which is the point. It fails the moment somebody
    // hand-rolls a second body.
    render(<FamilyCardPreview party={party()} />)
    expect(screen.getByTestId('family-card-name')).toHaveClass('text-sm')
  })
})

/**
 * kindred#2180 — a shared surname is printed once, at the end of the line.
 *
 * The children's half runs off the structured `last_name` the API now sends
 * (a surname containing a space is 4.7% of 2026's rostered children, and a
 * hyphenated one is 10.6%); the adults' half has no such column and can only
 * compare the trailing token of a free-text name, so it fires on 39.7% of
 * multi-adult households and leaves the rest alone.
 */
describe('FamilyCard — a shared surname is not repeated', () => {
  it('prints the children’s shared surname once, after the run', () => {
    render(
      <FamilyCard
        party={party({
          children: [
            { person_cm_id: 9001, display_name: 'Noah Johnson', last_name: 'Johnson', age: 8 },
            { person_cm_id: 9002, display_name: 'Ava Johnson', last_name: 'Johnson', age: 5 },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Ava (5) · Noah (8) Johnson')
  })

  // ⚠️ A hyphenated surname is ONE name. 72 of 2026's 680 distinct rostered
  // children carry one; splitting on the hyphen would name them "The Garcia
  // & Lopez Family" and print half a surname on the card.
  it('treats a hyphenated surname as one name', () => {
    render(
      <FamilyCard
        party={party({
          children: [
            {
              person_cm_id: 9001,
              display_name: 'Noah Garcia-Lopez',
              last_name: 'Garcia-Lopez',
              age: 8,
            },
            {
              person_cm_id: 9002,
              display_name: 'Ava Garcia-Lopez',
              last_name: 'Garcia-Lopez',
              age: 5,
            },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent(
      'Ava (5) · Noah (8) Garcia-Lopez'
    )
  })

  // The reason `last_name` had to go on the wire: the trailing token of
  // `display_name` would have left "Martinez" on both children and printed
  // "Garcia" as the shared surname.
  it('lifts a surname that contains a space whole', () => {
    render(
      <FamilyCard
        party={party({
          children: [
            {
              person_cm_id: 9001,
              display_name: 'Noah Martinez Garcia',
              last_name: 'Martinez Garcia',
              age: 8,
            },
            {
              person_cm_id: 9002,
              display_name: 'Ava Martinez Garcia',
              last_name: 'Martinez Garcia',
              age: 5,
            },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent(
      'Ava (5) · Noah (8) Martinez Garcia'
    )
  })

  it('leaves two different surnames written out in full', () => {
    render(
      <FamilyCard
        party={party({
          children: [
            { person_cm_id: 9001, display_name: 'Noah Johnson', last_name: 'Johnson', age: 8 },
            { person_cm_id: 9002, display_name: 'Ava Garcia', last_name: 'Garcia', age: 5 },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent(
      'Ava Garcia (5) · Noah Johnson (8)'
    )
  })

  it('lifts an only child’s surname too, so the age follows the first name', () => {
    /*
     * ⚠️ REVERSED BY RULING (owner, 2026-08-20). This test used to assert
     * `Noah Johnson (8)`, on kindred#2180's "a single child shares nothing
     * with anybody". The lift's purpose on this board is to put the AGE next
     * to the first name — the pair staff read when they are matching families
     * by how old the children are — and a surname sits between them just as
     * much on a household with one child as on one with three. The rule moved
     * in `dedupeChildNames`, so the card, the details panel and the Assign
     * modal's candidate rows all moved together.
     */
    render(
      <FamilyCard
        party={party({
          children: [
            { person_cm_id: 9001, display_name: 'Noah Johnson', last_name: 'Johnson', age: 8 },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Noah (8) Johnson')
  })

  it('prints the adults’ shared surname once, after their line', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'David Johnson', relationship: 'Father' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-adults')).toHaveTextContent('Emma · David Johnson')
  })

  it('leaves adults with different surnames written out in full', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'David Garcia', relationship: 'Father' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-adults')).toHaveTextContent(
      'Emma Johnson · David Garcia'
    )
  })

  // A placeholder slot has no trailing token to share, so it must be gone
  // BEFORE the comparison -- otherwise one "NA" row suppresses the dedupe on
  // every card that has one.
  it('dedupes past a placeholder adult slot', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'David Johnson', relationship: 'Father' },
            { adult_number: 3, display_name: 'NA', relationship: '' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-adults')).toHaveTextContent('Emma · David Johnson')
  })
})

/**
 * kindred#2075 — last year's housing, right-anchored on the EXISTING grey line.
 *
 * Ruled Option A: mirror what summer already ships. `CamperCard.tsx` renders
 * its `historyDisplay` right-anchored on line 2 beside Age/Grade; this puts
 * the prior-year cabin right-anchored on line 2 beside the adults. NO THIRD
 * LINE — the card is already denser than the request was filed against.
 *
 * The density constraint is the interesting half. Summer's line 2 carries a
 * fixed-width "Age 9.42 · 4th"; this one carries variable-length adult names,
 * and the card is about 244 px wide inside `LodgingUnitCard` (its `p-4` +
 * `border-2` eat 36 px off the board's `minmax(280px,1fr)` column). So the two
 * genuinely compete, and the ruling settles which one gives: TRUNCATE THE
 * ADULT NAMES. The cabin string is the new information and must stay legible.
 */
describe('FamilyCard — last year’s housing', () => {
  it('right-anchors the prior-year cabin on the same grey line as the adults', () => {
    render(
      <FamilyCard
        party={party({ is_returning: true, last_year_cabin: 'Cedar Lodge - Room 2' })}
        onOpen={vi.fn()}
      />
    )
    const housing = screen.getByTestId('family-card-last-year-cabin')
    expect(housing).toHaveTextContent('Cedar Lodge - Room 2')
    // The SAME row as the adults, not a line of its own — the whole point of
    // the ruling is 0 px added to the card.
    expect(housing.parentElement).toContainElement(screen.getByTestId('family-card-adults'))
  })

  /*
   * THE COMMON CASE. 202 of 2026's 459 registered households have no 2025
   * cabin, and "" covers three different facts (first-timer, skipped a year,
   * last here before 2022 when `cabin_assignment` was blank on all 1,433
   * rows). None of them is "nobody assigned them", so none of them gets a
   * placeholder, an em dash, or a "First year" label.
   *
   * ⚠️ THE REVIEW ARTIFACT DRAWS A DIMMED EM DASH HERE. This is one of the
   * few places the shipped card and that artifact deliberately differ, so the
   * pin below is what stops a later session "fixing" the card to match the
   * mock. Owner ruling 2026-08-20, and it is a better argument than the one
   * above: the card ALREADY distinguishes a returning household from a
   * first-time one — that is what R3's icon is — so a returning family with
   * no cabin string reads as "we do not know where they stayed", and a
   * first-time family needs no mark for housing it never had. The dash would
   * spend a glyph restating the icon beside it.
   *
   * `docs/reference/weekend-card-vocabulary.md` §6 carries the ruling.
   */
  it('renders nothing at all when there is no prior-year cabin', () => {
    render(<FamilyCard party={party({ last_year_cabin: '' })} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('family-card-last-year-cabin')).not.toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
    expect(screen.queryByText(/first year/i)).not.toBeInTheDocument()
  })

  // DIRECTLY PRIOR YEAR ONLY. A family placed two years ago but not last year
  // arrives with `is_returning: true` and an empty cabin — the two fields come
  // from different tables and the "Returning" badge must not tempt anything
  // here into showing an older stay.
  it('shows nothing for a returning family whose last stay was not last year', () => {
    render(
      <FamilyCard party={party({ is_returning: true, last_year_cabin: '' })} onOpen={vi.fn()} />
    )
    expect(historyMark()).toBe('Returning family')
    expect(screen.queryByTestId('family-card-last-year-cabin')).not.toBeInTheDocument()
  })

  it('truncates the adult names and never the cabin', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Genevieve Aleksandrova', relationship: 'Mother' },
            { adult_number: 2, display_name: 'Bartholomew Aleksandrov', relationship: 'Father' },
          ],
          last_year_cabin: 'Cedar Grove Lodge - Room 12B',
        })}
        onOpen={vi.fn()}
      />
    )
    const adults = screen.getByTestId('family-card-adults')
    const housing = screen.getByTestId('family-card-last-year-cabin')
    // The adults give way: `min-w-0` is what lets a flex child shrink below
    // its content width at all, and without it `truncate` never fires.
    expect(adults).toHaveClass('min-w-0', 'flex-1', 'truncate')
    // The cabin does not: it neither shrinks nor wraps nor clips.
    expect(housing).toHaveClass('whitespace-nowrap')
    expect(housing).not.toHaveClass('truncate')
    expect(housing).toHaveTextContent('Cedar Grove Lodge - Room 12B')
  })

  // A household with no attending adult has no grey line for the cabin to
  // join (kindred#1925/#1946 dropped the nameless rows). The cabin is real
  // data and is not dropped to preserve a line that was never there.
  //
  // RARE, and do not re-derive it from `family_camp_adults.name` alone: 63 of
  // 2026's 459 registered households have that column blank, but
  // `_adult_display_name`'s first_name/last_name fallback is load-bearing, so
  // the figure `computeAttendingAdults` produces is 35 of 459 registered and
  // ONE of the 382 rostered households the board renders.
  it('still shows the cabin for a household with no attending adults', () => {
    render(
      <FamilyCard party={party({ adults: [], last_year_cabin: 'Pine Cabin' })} onOpen={vi.fn()} />
    )
    expect(screen.getByTestId('family-card-last-year-cabin')).toHaveTextContent('Pine Cabin')
    expect(screen.queryByTestId('family-card-adults')).not.toBeInTheDocument()
  })

  // RECORDED SPEC CHANGE (kindred#2767, owner ruling 2026-09-23: last
  // year's cabin is in scope for adult guests). This pinned the cabin's
  // ABSENCE on a person-grain card, when the server keyed it off a household
  // only. The server now sends the guest's own year - 1 adult cabin, and the
  // card renders it right-anchored on line 2, as summer's CamperCard does.
  it('renders on a person-grain adult weekend guest, right-anchored on line 2', () => {
    render(
      <FamilyCard
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 5001,
          display_name: 'Liam Garcia',
          adults: [{ adult_number: 1, display_name: 'Liam Garcia', age: 44.02 }],
          children: [],
          last_year_cabin: 'Pine Cabin',
        })}
        onOpen={vi.fn()}
      />
    )
    const cabin = screen.getByTestId('family-card-last-year-cabin')
    expect(cabin).toHaveTextContent('Pine Cabin')
    expect(cabin.className).toContain('ml-auto')
  })

  it('carries the cabin into the drag overlay too', () => {
    render(<FamilyCardPreview party={party({ last_year_cabin: 'Pine Cabin' })} />)
    expect(screen.getByTestId('family-card-last-year-cabin')).toHaveTextContent('Pine Cabin')
  })
})

describe('FamilyCard — the need glyphs (kindred#2072)', () => {
  /*
   * The vocabulary this file now pins lives in
   * `docs/reference/weekend-card-vocabulary.md` §2 (what each mark means) and
   * §6 (the two policies with no other line of code to sit on: the absence
   * rule, and the closed hue set).
   *
   * These replace the two NEED chips — `Private bathroom` and `Power` — and
   * add two needs that had no card presence at all (`needs_fridge` #2224,
   * `needs_step_free` #2438 were graded for the drag hatch and drawn nowhere).
   */
  const needy = (flags: Record<string, boolean>, rest: Partial<RosterPartyRow> = {}) =>
    party({ flags: { ...flags }, ...rest })

  it('draws one icon-only glyph per asked need, in the closed set order', () => {
    render(
      <FamilyCard
        party={needy(
          { needs_private_bathroom: true, needs_power: true, needs_step_free: true },
          { effective_bathroom: 'private' }
        )}
        unit={confirmedUnit({ power_coverage: 'all', ramp_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('need-glyph-bathroom')).toBeInTheDocument()
    expect(screen.getByTestId('need-glyph-power')).toBeInTheDocument()
    expect(screen.getByTestId('need-glyph-step_free')).toBeInTheDocument()
    expect(screen.queryByTestId('need-glyph-fridge')).not.toBeInTheDocument()
  })

  it('carries no text label — the shape and the hue are the whole mark', () => {
    render(
      <FamilyCard
        party={needy({ needs_power: true })}
        unit={confirmedUnit({ power_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('need-glyph-power').textContent).toBe('')
    // The chip it replaced, pinned gone.
    expect(screen.queryByText('Power')).not.toBeInTheDocument()
  })

  it('names the need in a reachable tooltip, not a title attribute', () => {
    // A glyph with no words is unreadable without one, and `title` fires on
    // mouse hover alone (kindred#2177). `ui/Tooltip` is the board's answer.
    render(
      <FamilyCard
        party={needy({ needs_private_bathroom: true }, { effective_bathroom: 'private' })}
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    const glyph = screen.getByTestId('need-glyph-bathroom')
    expect(glyph).not.toHaveAttribute('title')
    fireEvent.focus(glyph)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Bathroom in unit')
  })

  it('takes the locked hue for a need the room meets', () => {
    // The mock renders #0ea5e9, which STANDS IN FOR `sky-500` rather than
    // equalling it — that is Tailwind v3's hex and this project ships v4,
    // where sky-500 renders #00a6f4. Never hand-written hex either way: §6
    // makes the app's scale the definition and the mock the approximation.
    render(
      <FamilyCard
        party={needy({ needs_power: true })}
        unit={confirmedUnit({ power_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    const icon = screen.getByTestId('need-glyph-power').querySelector('svg')
    expect(icon?.getAttribute('class')).toContain('text-purple-500')
    expect(icon?.getAttribute('class')).toContain('dark:text-purple-400')
  })

  it('takes the warn fill, border and icon colour for a need the room does not meet', () => {
    // N2: the glyph goes red-filled. The SHAPE still says which need it is,
    // which is what makes losing the hue affordable.
    render(
      <FamilyCard
        party={needy({ needs_power: true })}
        unit={confirmedUnit({ power_coverage: 'none' })}
        onOpen={vi.fn()}
      />
    )
    const glyph = screen.getByTestId('need-glyph-power')
    expect(glyph.className).toContain('bg-red-100')
    expect(glyph.className).toContain('border-red-700')
    const icon = glyph.querySelector('svg')
    expect(icon?.getAttribute('class')).toContain('text-red-700')
    expect(icon?.getAttribute('class')).not.toContain('text-purple-500')
  })

  it('says so in the tooltip when the cabin does not meet it', () => {
    render(
      <FamilyCard
        party={needy({ needs_fridge: true })}
        unit={confirmedUnit({ fridge_coverage: 'none' })}
        onOpen={vi.fn()}
      />
    )
    fireEvent.focus(screen.getByTestId('need-glyph-fridge'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Fridge — the cabin does not meet it')
  })

  it('OMITS a need nobody asked for — never dims it', () => {
    // THE ABSENCE RULE (§6), pinned on the card as well as on the resolver,
    // because "draw all four and grey the unasked ones" is the helpful thing
    // a later session adds.
    render(<FamilyCard party={party()} unit={confirmedUnit()} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('need-glyph-bathroom')).not.toBeInTheDocument()
    expect(screen.queryByTestId('need-glyph-power')).not.toBeInTheDocument()
    expect(screen.queryByTestId('need-glyph-fridge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('need-glyph-step_free')).not.toBeInTheDocument()
  })

  it('draws an asked need un-warned while the party is unplaced', () => {
    // No cabin to be a misfit for. A queue drawn red says nothing at all.
    render(<FamilyCard party={needy({ needs_power: true })} onOpen={vi.fn()} />)
    expect(screen.getByTestId('need-glyph-power').className).not.toContain('bg-red-100')
  })

  it('writes no hex into any glyph class', () => {
    /*
     * ⚠️ MOUNTS ALL FOUR, and that is the whole value of the sweep. The
     * implementation spec records the failure this repeats otherwise: an
     * earlier class-string sweep "silently checked a card that never mounted
     * the merge/split pills" — a sweep is only as good as what its render
     * mounts. Two of the four glyphs are NEW UI with no production precedent,
     * so they are exactly the ones a narrow sweep would miss.
     */
    const { container } = render(
      <FamilyCard
        party={needy({
          needs_private_bathroom: true,
          needs_power: true,
          needs_fridge: true,
          needs_step_free: true,
        })}
        unit={confirmedUnit({ power_coverage: 'none', fridge_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    // Every glyph in the closed set is actually on the card being swept.
    expect(container.querySelectorAll('[data-testid^="need-glyph-"]')).toHaveLength(4)
    const classes = [...container.querySelectorAll('*')]
      .flatMap((element) => [...element.classList])
      .join(' ')
    expect(classes).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('FamilyCard — the marks kindred#2072 STRUCK', () => {
  /*
   * A CUT IS A RULING, and this codebase has twice restored an element whose
   * absence was undefended — `LodgingUnitCard.test.tsx`'s "no sr-only text of
   * any kind (kindred#2348)" describe records an
   * sr-only region that came back after being ruled out, twice. Every cut in
   * `weekend-card-vocabulary.md` §3 that lands on this card is pinned here.
   */
  const confirmed = confirmedUnit({ power_coverage: 'none' })

  it('draws no "Answers disagree" chip — the mark and its data column are both struck (2026-08-23)', () => {
    // Owner ruling: "it is dead all the way down" — DeriveShareEligibility's
    // third return value was computed and stored (Go, lodging_requests.go)
    // but never read by eligibility itself. The chip, `answersConflictDetail`,
    // `ShareRequestSummary.answers_conflict` and the column it read all came
    // out together, so there is no longer any payload shape that can ask for
    // this chip — this fixture is the shape that used to. The sibling
    // slot-level absence (`ConsentFlag` no longer has a `conflictCount`) is
    // pinned by `boardLayout.test.ts`'s "rolls up no ANSWER CONFLICT".
    render(
      <FamilyCard
        party={party({
          share: {
            preference: 'no_share',
            proximity: [],
            request_text: '',
            eligibility: 'open',
            eligibility_source: 'form',
          },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Answers disagree')).not.toBeInTheDocument()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('draws no "Private bathroom" or "Power" NEED chip — the glyph is the mark', () => {
    render(
      <FamilyCard
        party={party({ flags: { needs_private_bathroom: true, needs_power: true } })}
        unit={confirmed}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Private bathroom')).not.toBeInTheDocument()
    expect(screen.queryByText('Power')).not.toBeInTheDocument()
  })

  it('draws no "No private bathroom" / "No power" chip — one fact stated twice', () => {
    /*
     * §3: a bathroom glyph beside a chip saying the bathroom is missing states
     * one fact twice. The glyph carries the state itself (N2).
     *
     * ⚠️ `needs_private_bathroom` IS SET, and without it half this test was
     * unfalsifiable (post-merge review of #2505, P1-2). The fixture used to
     * arm only `effective_bathroom: 'none'` — the SUPPLY side — so bathroom
     * never entered `partyAttention`'s `asked` list, `attention.reason` was
     * always exactly 'No power', and the `/No private bathroom/` assertion
     * could not fail however the chip came back. Demonstrated at the time:
     * adding a bathroom-specific verdict chip to `FamilyCardChips` passed all
     * 1415 weekend tests with a struck §3 mark back on the card.
     *
     * Arming both sides also gives the bathroom glyph's warn treatment its
     * first test on this card — no fixture anywhere asked for a bathroom AND
     * failed to get one.
     */
    render(
      <FamilyCard
        party={party({
          flags: { needs_power: true, needs_private_bathroom: true },
          effective_bathroom: 'none',
        })}
        unit={confirmed}
        onOpen={vi.fn()}
      />
    )
    // The demand side is really armed: the glyph is present and red.
    expect(screen.getByTestId('need-glyph-bathroom').className).toContain('bg-red-100')
    expect(screen.queryByText(/No power/)).not.toBeInTheDocument()
    expect(screen.queryByText(/No private bathroom/)).not.toBeInTheDocument()
  })

  it('draws no "Fit not verified" chip — the whole unverified arm is struck', () => {
    // §3, `Reconfirm amenities`: the name was wrong on BOTH arms. Arm (a) is
    // superseded by the unit card's `Reconfirm space`; arm (b) fires BECAUSE
    // the cabin is confirmed, so "reconfirm" asked for a check already done.
    render(
      <FamilyCard
        party={party({ flags: { needs_power: true } })}
        unit={confirmedUnit({ is_confirmed: false })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Fit not verified')).not.toBeInTheDocument()
  })

  it('draws no "Fit not verified" chip for a generic accommodation either', () => {
    render(
      <FamilyCard
        party={party({ flags: { needs_accommodation: true } })}
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Fit not verified')).not.toBeInTheDocument()
  })

  it('draws no "Whole building" chip, and takes no prop that could ask for one', () => {
    // §3, "Earlier cuts, still struck". The chip survives on the MAP
    // (`MapUnitPopover`), which is a different surface and keeps its own copy.
    //
    // The PROP went with the chip, and that is defended by the type checker
    // rather than here: `holdsWholeBuilding` no longer exists on
    // `FamilyCardProps`, so a session wiring it back up fails `tsc` at the
    // call site before it reaches a test. `LodgingUnitCard.test` holds the
    // behavioural half, against a real whole-building placement.
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.queryByText('Whole building')).not.toBeInTheDocument()
  })

  it('draws no "Single parent" CHIP — the mark moved to line 2', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.queryByText('Single parent')).not.toBeInTheDocument()
  })

  it('draws no "Needs Accommodation" chip — staff ruling moved the accommodation/VIP signal off the board', () => {
    // Not a kindred#2072 cut like the rest of this block — a later staff
    // ruling: the board answers "does this family go here?" (kindred#2528),
    // and the VIP answer is a staff-facing REQUEST, not a placement verdict.
    // One stored signal since the 2026-08-22 owner ruling:
    // `accommodation_is_mandatory` — this pins that the card does not chip
    // it. `HousingNeedDetails` renders the mandatory row on
    // `FamilyDetailsPanel`, and `rosterAttention`/`partyAttention` still
    // grade `'required'` for the roster tab's own sections and the modal's
    // Placement verdict — untouched here.
    render(
      <FamilyCard
        party={party({
          flags: { needs_accommodation: true, accommodation_is_mandatory: true },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Needs Accommodation')).not.toBeInTheDocument()
    expect(screen.queryByText(/VIP/i)).not.toBeInTheDocument()
  })

  it('draws no "Wants to share" chip — replaced by the share-mark cluster (staff ruling, 2026-08-22)', () => {
    // spec §5 replaced the two proximity word chips with `ShareMarks`'
    // cluster icons. This pins the WORD's absence; the underlying grading
    // (which proximity kinds render a mark, and which flag the WITH icon
    // actually keys on) is tested in `shareMarks.test.ts` and
    // `ShareMarks.test.tsx`, not re-tested here.
    render(
      <FamilyCard
        party={party({
          share: { preference: 'yes_share', proximity: ['with', 'similar_ages'] },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Wants to share')).not.toBeInTheDocument()
  })

  it('draws no "Near another family" chip — same 2026-08-22 replacement', () => {
    render(
      <FamilyCard
        party={party({ share: { preference: 'yes_share', proximity: ['near'] } })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByText('Near another family')).not.toBeInTheDocument()
  })
})

describe('FamilyCard — the share marks (2026-08-22 ruling replaces the word chips)', () => {
  /*
   * `ShareMarks` (Task 4) owns the rendering; `shareMarks.ts` (Task 3) owns
   * the vocabulary and grading. This describe pins only the INTEGRATION —
   * that `FamilyCardChips` actually mounts it, first, ahead of the need
   * glyphs — not the mark-by-mark truth table those two files already cover.
   */
  it('renders the "Share with family" cluster trigger for a WITH-named tick', () => {
    render(
      <FamilyCard
        party={party({
          share: { preference: 'yes_share', proximity: ['with'], wants_with_named: true },
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Share with family' })).toBeInTheDocument()
  })

  it('renders the "Near family" cluster trigger for a NEAR tick', () => {
    render(
      <FamilyCard
        party={party({ share: { preference: 'yes_share', proximity: ['near'] } })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Near family' })).toBeInTheDocument()
  })

  it('renders the always-on "Share: …" anchor on every household card, requests or not', () => {
    // The default fixture carries no `share` block at all — `unanswered`,
    // same as `ShareMarks.test.tsx`'s own "unanswered household" case — and
    // the anchor still draws, because it answers a DIFFERENT question
    // (the radio) than the cluster (the checkboxes) does.
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Share: Not answered' })).toBeInTheDocument()
  })

  it('draws the anchor before the first need glyph, in DOM order', () => {
    // The row order is part of the vocabulary (weekend-card-vocabulary.md
    // §2): share marks lead because who-can-bunk-together is the board's
    // first question, and the need glyphs follow as context for it.
    render(
      <FamilyCard
        party={party({
          flags: { needs_power: true },
          share: { preference: 'yes_share' },
        })}
        unit={confirmedUnit({ power_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    const anchor = screen.getByRole('button', { name: 'Share: Open to sharing' })
    const glyph = screen.getByTestId('need-glyph-power')
    expect(anchor.compareDocumentPosition(glyph) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('FamilyCard — single parent is a mark on line 2 (S2 + Sa)', () => {
  it('marks the adult line of a household with exactly one attending adult', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    const mark = screen.getByTestId('family-card-single-parent')
    const adults = screen.getByTestId('family-card-adults')
    expect(adults.textContent).toContain('Emma Johnson')
    // BEFORE the adult name AND INSIDE the run, which is what makes it read as
    // a fact about that person rather than a preference in the chip row.
    //
    // Inside, not a preceding sibling: an `<svg>` has no baseline, so a flex
    // wrapper around the icon and the names took ITS baseline from the icon's
    // bottom edge and dropped line 2's right-anchored cabin 2.25px — on the
    // single-parent cards only, so a column of them showed the cabin
    // jittering. Pinned structurally because jsdom has no layout engine to
    // catch the pixels.
    expect(adults.firstElementChild).toBe(mark)
  })

  it('sits ON the baseline and is sized to the capital beside it', () => {
    /*
     * ⚠️ MEASURED AGAINST THE LETTER, NOT AGAINST THE LINE BOX (owner,
     * 2026-08-20). The mark shipped as `h-3 w-3 align-text-bottom` — a 12px
     * box hung from the DESCENDER line — and the owner read it off the screen
     * exactly: *"in the worktree its head top of the icon is below the top of
     * the S, and it extends lower than the text it is next to."*
     *
     * Confirmed in Chromium against the real font. The lucide `user` glyph
     * inks from y=2 to y=22 of its 24 viewBox (circle top 7−4−1, shoulder
     * bottom 21+1), so at 12px hung from text-bottom its ink began **0.75px
     * BELOW** the cap-top of the S and ran **2.75px BELOW** the baseline.
     *
     * `align-baseline` puts the box's bottom ON the baseline, which alone
     * guarantees the ink can never dip under the letters. 9px is then the size
     * whose ink top lands on the cap: +0.50px above it, against +1.42 at 10px
     * and +2.33 at 11px. The review artifact's own mark is 11px hung at
     * `vertical-align:-1px`, which measures +1.33 / −0.17 — the owner called
     * that close but wanted the top ON the S, and this is nearer.
     *
     * jsdom has no layout engine, so the classes are what is pinned here and
     * the numbers above are what the browser said.
     */
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    const mark = screen.getByTestId('family-card-single-parent')
    expect(mark.getAttribute('class')).toContain('align-baseline')
    expect(mark.getAttribute('class')).toContain('h-[9px]')
    expect(mark.getAttribute('class')).toContain('w-[9px]')
    // The old hanging alignment is what put it under the text.
    expect(mark.getAttribute('class')).not.toContain('align-text-bottom')
  })

  it('is AMBER — First-time’s tone, so amber means "notice this household" on both', () => {
    /*
     * Sa. It left the chip row, where it borrowed the sharing chips' muted
     * grammar and read as a preference.
     *
     * ⚠️ IT READS BOTH MARKS, and it did not before (post-merge review of
     * #2505, P1-4). The two ambers are independent literals in
     * `FamilyCard.tsx` with no shared token between them, and this test — the
     * only one that names the coupling — asserted the single-parent one alone.
     * Mutating the First-time branch to `rose-700` left the whole weekend
     * suite green, so "amber means notice this household across both marks"
     * could be made false with no signal at all. Asserting they are EQUAL is
     * the pin; asserting the literal twice would not be.
     */
    render(<FamilyCard party={party({ is_returning: false })} onOpen={vi.fn()} />)
    const singleParent = screen.getByTestId('family-card-single-parent')
    const firstTime = screen.getByTestId('family-card-history')

    expect(singleParent.getAttribute('class')).toContain('text-amber-700')
    expect(singleParent.getAttribute('class')).toContain('dark:text-amber-300')

    // The relationship the test is named for, not a second copy of the literal.
    const amberOf = (el: Element) =>
      (el.getAttribute('class') ?? '')
        .split(/\s+/)
        .filter((token) => token.includes('amber'))
        .sort()
        .join(' ')
    expect(amberOf(firstTime)).toBe(amberOf(singleParent))
  })

  it('draws Returning in the SEMANTIC green, not the lodge’s forest', () => {
    /*
     * ⚠️ MEASURED, NOT PREFERRED (owner, 2026-08-20, from a pixel comparison
     * against the review artifact). R3 rules an icon with NO WORDS, so
     * colour is the only thing separating Returning from First-time — and
     * `text-forest-700` resolves to `#003917` against a `--foreground` of
     * `#0c3125`. That is **1.08 : 1**: the mark was the same ink as the card's
     * own text, while First-time's amber sat at 2.82 : 1. The common mark —
     * 279 households of 402 — was the invisible one.
     *
     * `green-700` / `green-300` is 2.87 : 1 and is the artifact's own `--ret`.
     * It is also the ramp the Assign modal's `fits` verdict uses, so the board
     * carries ONE semantic green; `forest` stays what it has always been, the
     * lodge's chrome — buttons, headers, borders, the primary.
     *
     * jsdom cannot check contrast. The numbers above came from Chromium
     * against this app's own tokens; this pins the token they belong to.
     */
    render(<FamilyCard party={party({ is_returning: true })} onOpen={vi.fn()} />)
    const mark = screen.getByTestId('family-card-history')
    expect(mark.getAttribute('class')).toContain('text-green-700')
    expect(mark.getAttribute('class')).toContain('dark:text-green-300')
    expect(mark.getAttribute('class')).not.toContain('forest')
  })

  it('does NOT share that amber with Returning, which is a different fact', () => {
    // The other half of Sa, and the reason the assertion above is an equality
    // rather than a sweep: amber says "notice this household". A returning
    // family is the ordinary case — 279 of 402 — so it must not wear it.
    render(<FamilyCard party={party({ is_returning: true })} onOpen={vi.fn()} />)
    expect(screen.getByTestId('family-card-history').getAttribute('class')).not.toContain('amber')
  })

  it('says nothing when two adults are attending', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'Liam Johnson', relationship: 'Father' },
          ],
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
  })
})

describe('FamilyCard — Returning / First-time is a 20px icon, bottom right (R3)', () => {
  it('draws Returning as an icon with no text label, at the glyph row\u2019s own size', () => {
    /*
     * ⚠️ 20px, AND R3 ORIGINALLY RULED 16 (owner, 2026-08-20, after seeing the
     * two side by side at 4×). The mark shares a row with the need glyphs,
     * which are 20px chips, and it was bottom-aligned against them: measured
     * in Chromium, its 13.33px of ink sat 5.33px below the chips' top edge and
     * 1.33px above their bottom, so the one mark on the card that is not an
     * ask read as smaller and lower than the asks beside it. At 20px the ink
     * is 1.67px inside each edge — level with the run — and the row's height
     * does not change, because the chips already set it at 20px.
     *
     * The alternative was a 20px BOX around the 16px icon, which centres it
     * vertically but pushes its ink from 2px to 4px off the card's right
     * content edge. Rejected on that trade.
     *
     * The vocabulary doc's §2 row carries the new size and the reason.
     */
    render(<FamilyCard party={party({ is_returning: true })} onOpen={vi.fn()} />)
    expect(screen.queryByText('Returning')).not.toBeInTheDocument()
    const mark = screen.getByTestId('family-card-history')
    expect(mark.querySelector('svg')?.getAttribute('class')).toContain('h-5 w-5')
  })

  it('draws First-time at that size too — one mark, two states', () => {
    // The amber half must not be left at 16px: the two are the same mark and a
    // card shows exactly one of them, so a size difference would never be seen
    // side by side and would never be noticed until somebody measured.
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    const mark = screen.getByTestId('family-card-history')
    expect(mark.querySelector('svg')?.getAttribute('class')).toContain('h-5 w-5')
  })

  it('draws First-time as an icon with no text label', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.queryByText('First-time')).not.toBeInTheDocument()
    expect(screen.getByTestId('family-card-history').querySelector('svg')).toBeInTheDocument()
  })

  it('names itself in a tooltip, since the icon carries no words', () => {
    render(<FamilyCard party={party({ is_returning: true })} onOpen={vi.fn()} />)
    fireEvent.focus(screen.getByTestId('family-card-history'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Returning family')
  })

  it('sits at the END of the chip row, pushed right and never wrapping', () => {
    render(
      <FamilyCard
        party={party({
          is_returning: true,
          share: {
            preference: 'yes_share',
            proximity: ['near'],
            request_text: '',
          },
        })}
        onOpen={vi.fn()}
      />
    )
    const mark = screen.getByTestId('family-card-history')
    expect(mark.className).toContain('ml-auto')
    expect(mark.className).toContain('flex-shrink-0')
    // Last child of the row, after the wrapping chip group.
    expect(mark.parentElement?.lastElementChild).toBe(mark)
  })

  // RECORDED SPEC CHANGE (kindred#2767): this pinned the mark's ABSENCE on a
  // person-grain party, when `is_returning` was untracked at that grain. It
  // is computed now, so the mark draws, pinned in the same corner.
  it('draws the mark on a person-grain party too, pinned bottom-right', () => {
    render(
      <FamilyCard party={party({ grain: 'person', display_name: 'Riley Sam' })} onOpen={vi.fn()} />
    )
    const mark = screen.getByTestId('family-card-history')
    expect(mark.className).toContain('ml-auto')
    expect(mark.parentElement?.lastElementChild).toBe(mark)
  })
})

describe('FamilyCard — the child-under-two mark (staff ruling, 2026-08-21)', () => {
  // COMPUTED server-side from the children's birthdates against the session
  // start — `has_infant` beside it is form-declared and 0 across all 3,923
  // production family_camp_registrations rows on family weekends. The mark is
  // UNGRADED, like Returning/First-time: it has no unit coverage side and no
  // red/unmet state, so it is not a fifth NEED_GLYPHS entry.
  it('draws the Baby mark when the server computed a child under two', () => {
    render(<FamilyCard party={party({ flags: { has_child_under_two: true } })} onOpen={vi.fn()} />)
    const mark = screen.getByTestId('family-card-under-two')
    expect(mark.querySelector('svg')).toBeInTheDocument()
  })

  it('names itself in a tooltip, since the icon carries no words', () => {
    render(<FamilyCard party={party({ flags: { has_child_under_two: true } })} onOpen={vi.fn()} />)
    fireEvent.focus(screen.getByTestId('family-card-under-two'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Child under 2')
  })

  it('adds the capacity note when a child is bed-exempt (staff ruling, supersedes kindred#2212)', () => {
    // `has_bed_exempt_child` derives from the SAME `_consumes_a_bed` call
    // that discounts party_size, so this sentence and the bed count cannot
    // disagree: under 18 months at the session start, no bed consumed.
    render(
      <FamilyCard
        party={party({ flags: { has_child_under_two: true, has_bed_exempt_child: true } })}
        onOpen={vi.fn()}
      />
    )
    fireEvent.focus(screen.getByTestId('family-card-under-two'))
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Child under 2 — under 18 months at the session start, so they don’t count toward capacity'
    )
  })

  it('keeps the plain label for a 18-23-month-old: under two, but they DO hold a bed', () => {
    render(
      <FamilyCard
        party={party({ flags: { has_child_under_two: true, has_bed_exempt_child: false } })}
        onOpen={vi.fn()}
      />
    )
    fireEvent.focus(screen.getByTestId('family-card-under-two'))
    expect(screen.getByRole('tooltip')).toHaveTextContent(/^Child under 2$/)
  })

  it('draws nothing when the flag is false', () => {
    render(<FamilyCard party={party({ flags: { has_child_under_two: false } })} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('family-card-under-two')).not.toBeInTheDocument()
  })

  it('draws nothing when the flags block is absent entirely', () => {
    // A party with no flags block — the icon asserts knowledge, and absence
    // of the block is absence of knowledge, not "no baby".
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('family-card-under-two')).not.toBeInTheDocument()
  })

  it('never goes red — it is not a graded need', () => {
    // The mark reads no unit coverage: placed in a cabin or not, it keeps its
    // own hue. `needVerdict` has no say here.
    render(
      <FamilyCard
        party={party({ flags: { has_child_under_two: true } })}
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    const mark = screen.getByTestId('family-card-under-two')
    expect(mark.className).not.toContain('red')
    expect(mark.querySelector('svg')?.getAttribute('class')).not.toContain('red')
  })

  it('draws the Baby face a step larger than the need glyphs', () => {
    // Owner feedback 2026-08-22: at the glyphs' 12px the Baby face reads as
    // frowning. The face gets 14px (h-3.5) inside the same GLYPH_BASE frame —
    // the frame stays 20px so the row still reads as one run.
    render(
      <FamilyCard
        party={party({ flags: { has_child_under_two: true } })}
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    const icon = screen.getByTestId('family-card-under-two').querySelector('svg')
    expect(icon?.getAttribute('class')).toContain('h-3.5 w-3.5')
  })
})

// The "Needs Accommodation" rename (kindred#2072) this describe block used
// to pin is moot: the staff ruling that followed struck the chip from the
// card entirely rather than settling its wording. See "the marks
// kindred#2072 STRUCK" for the absence and `HouseholdRosterRow.test.tsx`
// for the two labels — "Accommodation required" / "Accommodation
// requested" — that still carry the wording question, unchanged, on the
// Roster tab, and on the panel this signal moved to.

describe('FamilyCard — the shell/body split actually bails (perf)', () => {
  /*
   * 133 placed family cards re-rendered 1,636 times in one measured drag
   * sweep before the split; the memo is what stops that, and it only holds
   * while every prop keeps its identity. The control case proves the counter
   * can see a real re-render, so a pass is not vacuous.
   */
  it('a re-render with identical props does not re-run the body', () => {
    const theParty = party()
    const onOpen = vi.fn()
    const view = render(<FamilyCard party={theParty} onOpen={onOpen} />)
    const before = bodyRenders.count
    view.rerender(<FamilyCard party={theParty} onOpen={onOpen} />)
    expect(bodyRenders.count).toBe(before)
  })

  it('control: a changed prop identity DOES re-run the body', () => {
    const theParty = party()
    const view = render(<FamilyCard party={theParty} onOpen={vi.fn()} />)
    const before = bodyRenders.count
    view.rerender(<FamilyCard party={theParty} onOpen={vi.fn()} />)
    expect(bodyRenders.count).toBeGreaterThan(before)
  })
})

// RECORDED SPEC CHANGE (kindred#2868, owner ruling 2026-12-23): an ADULT
// WEEKEND's guest card is two lines now, and the block after this one is its
// spec. What is left here is the one-person card on a Family Camp board (a lone
// Adult Reg adult, OD-52), which keeps this line 2. Every assertion is as it
// was; only the board is now named.
describe('FamilyCard — a one-person card on a Family Camp board keeps line 2 (kindred#2767)', () => {
  // Owner ruling 2026-09-23: the person-grain card's line 2 is summer
  // CamperCard's -- CampMinder age on the left, last year's cabin on the
  // right. A one-person card needs no headcount badge, just as a summer
  // camper card has none.
  function guest(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
    return party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 5001,
      display_name: 'Olivia Chen',
      adults: [{ adult_number: 1, display_name: 'Olivia Chen', age: 37.11 }],
      children: [],
      party_size: 1,
      ...overrides,
    })
  }

  it('renders the age as "Age N" in whole years, through the shared summer helper', () => {
    render(<FamilyCard sessionType="family" party={guest()} onOpen={vi.fn()} />)
    // displayCampMinderAge drops the months at 21+: 37.11 reads 37.
    expect(screen.getByTestId('family-card-age')).toHaveTextContent(/^Age 37$/)
  })

  it('puts the age on the left of line 2 and last year’s cabin on the right', () => {
    render(
      <FamilyCard
        sessionType="family"
        party={guest({ last_year_cabin: 'Meadow House 1' })}
        onOpen={vi.fn()}
      />
    )
    const age = screen.getByTestId('family-card-age')
    const cabin = screen.getByTestId('family-card-last-year-cabin')
    // One row, age first, cabin last and pushed right.
    expect(age.parentElement).toBe(cabin.parentElement)
    expect(age.parentElement?.firstElementChild).toBe(age)
    expect(cabin.parentElement?.lastElementChild).toBe(cabin)
    expect(cabin.className).toContain('ml-auto')
  })

  it('draws no age at all for a null age — never "Age 0"', () => {
    render(
      <FamilyCard
        sessionType="family"
        party={guest({ adults: [{ adult_number: 1, display_name: 'Olivia Chen', age: null }] })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByTestId('family-card-age')).not.toBeInTheDocument()
    expect(screen.queryByText(/Age 0/)).not.toBeInTheDocument()
  })

  it('draws no cabin for a guest with none last year, and no placeholder', () => {
    render(
      <FamilyCard sessionType="family" party={guest({ last_year_cabin: '' })} onOpen={vi.fn()} />
    )
    expect(screen.queryByTestId('family-card-last-year-cabin')).not.toBeInTheDocument()
    expect(screen.getByTestId('family-card-age')).toHaveTextContent('Age 37')
  })

  it('still shows last year’s cabin for a guest with no age on file', () => {
    render(
      <FamilyCard
        sessionType="family"
        party={guest({
          adults: [{ adult_number: 1, display_name: 'Olivia Chen', age: null }],
          last_year_cabin: 'Pine Cabin',
        })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-last-year-cabin')).toHaveTextContent('Pine Cabin')
  })

  it('carries no headcount badge on a person-grain card', () => {
    render(<FamilyCard sessionType="family" party={guest()} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('family-card-headcount')).not.toBeInTheDocument()
  })

  it('keeps the headcount badge on a household card', () => {
    render(<FamilyCard party={party()} onOpen={vi.fn()} />)
    expect(screen.getByTestId('family-card-headcount')).toHaveTextContent('3')
  })

  it('carries line 2 into the drag overlay too', () => {
    render(
      <FamilyCardPreview sessionType="family" party={guest({ last_year_cabin: 'Pine Cabin' })} />
    )
    expect(screen.getByTestId('family-card-age')).toHaveTextContent('Age 37')
    expect(screen.getByTestId('family-card-last-year-cabin')).toHaveTextContent('Pine Cabin')
  })
})

describe('FamilyCard — an adult weekend guest is two lines (kindred#2868)', () => {
  // Owner ruling 2026-12-23, from a full-page mock: name, age and last year's
  // cabin on line 1; the marks and Returning / First-time on line 2.
  function guest(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
    return party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 5001,
      display_name: 'Olivia Garcia',
      adults: [{ adult_number: 1, display_name: 'Olivia Garcia', age: 34.02 }],
      children: [],
      party_size: 1,
      last_year_cabin: 'Lodge Room 3',
      ...overrides,
    })
  }
  const noAge = [{ adult_number: 1, display_name: 'Olivia Garcia', age: null }]
  const draw = (row: RosterPartyRow) =>
    render(<FamilyCard party={row} sessionType="adult" onOpen={vi.fn()} />)
  const line1 = () => screen.getByTestId('family-card-name').parentElement as HTMLElement

  it('puts name, age and last year’s cabin on line 1, in that order', () => {
    draw(guest())
    expect([...line1().children].map((el) => el.textContent)).toEqual([
      'Olivia Garcia',
      '· 34',
      'Lodge Room 3',
    ])
    expect(screen.getByTestId('family-card-last-year-cabin').className).toContain('ml-auto')
  })

  it('draws nothing between line 1 and the marks', () => {
    const { container } = draw(guest())
    const frame = container.querySelector('[data-family-card]') as HTMLElement
    expect(frame.children).toHaveLength(2)
    expect(frame.firstElementChild?.children).toHaveLength(1)
    expect(frame.lastElementChild).toContainElement(screen.getByTestId('family-card-history'))
  })

  it('cuts the cabin short before the name, and keeps its full name as a tooltip', () => {
    draw(guest({ last_year_cabin: 'Orchard House Upstairs' }))
    const cabin = screen.getByTestId('family-card-last-year-cabin')
    expect(cabin).toHaveClass('truncate')
    expect(cabin).toHaveAttribute('title', 'Orchard House Upstairs')
    expect(cabin).not.toHaveClass('flex-shrink-0')
    expect(screen.getByTestId('family-card-name')).toHaveClass('truncate')
  })

  it('shows a cut name whole when it is pointed at', () => {
    draw(guest({ display_name: 'Maximiliana Featherstonehaugh-Wickersham' }))
    expect(screen.getByTestId('family-card-name')).toHaveAttribute(
      'title',
      'Maximiliana Featherstonehaugh-Wickersham'
    )
  })

  it.each([
    ['no age', { adults: noAge }, ['Olivia Garcia', 'Lodge Room 3']],
    ['no cabin', { last_year_cabin: '' }, ['Olivia Garcia', '· 34']],
    ['a blank cabin', { last_year_cabin: '  ' }, ['Olivia Garcia', '· 34']],
    ['neither', { adults: noAge, last_year_cabin: '' }, ['Olivia Garcia']],
  ])('leaves no stray dot or gap with %s', (_label, overrides, expected) => {
    draw(guest(overrides))
    expect([...line1().children].map((el) => el.textContent)).toEqual(expected)
  })

  it('keeps the children line for the rare guest who carries children', () => {
    draw(guest({ children: [{ person_cm_id: 9001, display_name: 'Noah Garcia', age: 8.03 }] }))
    expect(line1().nextElementSibling).toHaveTextContent('Noah Garcia (8.03)')
  })

  it('draws the same two lines in the unplaced list and under the pointer', () => {
    const row = guest()
    const html = () => line1().outerHTML
    const board = draw(row)
    const expected = html()
    board.unmount()
    const queue = render(<FamilyCard party={row} inQueue sessionType="adult" onOpen={vi.fn()} />)
    expect(html()).toBe(expected)
    queue.unmount()
    render(<FamilyCardPreview party={row} sessionType="adult" />)
    expect(html()).toBe(expected)
  })
})

describe('FamilyCard — an adult weekend guest’s need glyphs are the family’s (kindred#2766)', () => {
  // Owner ruling 2026-09-23: the marks are IDENTICAL to the family boards. The
  // server now fills a guest's `flags` from the guest's own answers, and the
  // glyph row is not grain-gated, so a bathroom-flagged guest in a shared
  // camper cabin shows the same red mark a family would. Pinned here so a
  // later grain gate cannot quietly hide the needs staff place by.
  function guest(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
    return party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 5001,
      display_name: 'Olivia Chen',
      adults: [{ adult_number: 1, display_name: 'Olivia Chen', age: 41 }],
      children: [],
      party_size: 1,
      ...overrides,
    })
  }

  it('draws the unmet bathroom glyph for a guest placed in a cabin with none', () => {
    render(
      <FamilyCard
        party={guest({ flags: { needs_private_bathroom: true }, effective_bathroom: 'none' })}
        unit={confirmedUnit()}
        onOpen={vi.fn()}
      />
    )
    const glyph = screen.getByTestId('need-glyph-bathroom')
    expect(glyph.className).toContain('bg-red-100')
    expect(glyph.className).toContain('border-red-700')
  })

  it('draws the power glyph for a CPAP guest', () => {
    render(
      <FamilyCard
        party={guest({ flags: { needs_power: true } })}
        unit={confirmedUnit({ power_coverage: 'all' })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('need-glyph-power')).toBeInTheDocument()
  })
})

describe('adult guest Jotform marks (kindred#2759)', () => {
  const guest = (bunking_request: Exclude<RosterPartyRow['bunking_request'], undefined>) =>
    party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 1000004,
      display_name: 'Olivia Chen',
      adults: [{ adult_number: 1, display_name: 'Olivia Chen' }],
      children: [],
      flags: { needs_power: true },
      bunking_request,
    })

  it('draws the solid anchor, glowing, BEFORE the need glyphs', () => {
    render(
      <FamilyCard
        party={guest({ state: 'request', current_text: 'Emma Johnson' })}
        unit={confirmedUnit()}
        sessionType="adult"
        onOpen={vi.fn()}
      />
    )
    const anchor = screen.getByRole('button', { name: 'Jotform: Has a bunking request' })
    expect(anchor.closest('[data-share-emphasis-motion]')).not.toBeNull()
    const glyph = screen.getByTestId('need-glyph-power')
    expect(anchor.compareDocumentPosition(glyph) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws muted and dotted anchors without any glow', () => {
    const { rerender } = render(
      <FamilyCard party={guest({ state: 'none' })} sessionType="adult" onOpen={vi.fn()} />
    )
    expect(
      screen
        .getByRole('button', { name: 'Jotform: Submitted, no bunking request' })
        .closest('[data-share-emphasis-motion]')
    ).toBeNull()
    rerender(
      <FamilyCard party={guest({ state: 'no_form' })} sessionType="adult" onOpen={vi.fn()} />
    )
    expect(screen.getByRole('button', { name: 'Jotform: No Jotform yet' }).className).toContain(
      'border-dotted'
    )
    expect(document.querySelector('[data-share-emphasis-motion]')).toBeNull()
  })

  it('dots a changed request and capsules every coming-with tick', () => {
    render(
      <FamilyCard
        party={guest({
          state: 'request',
          current_text: 'Emma Johnson',
          changed: true,
          change: { kind: 'list', from_date: '2026-08-03', to_date: '2026-08-31' },
          coming_with: ['family', 'friends'],
        })}
        sessionType="adult"
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('bunking-request-changed-dot')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Coming with family' }).className).toContain(
      'rounded-l-full'
    )
    expect(screen.getByRole('button', { name: 'Coming with friends' }).className).toContain(
      'rounded-r-full'
    )
    // The capsule never glows; only the solid anchor does.
    expect(
      screen.getByTestId('coming-with-capsule').hasAttribute('data-share-emphasis-motion')
    ).toBe(false)
  })

  it('does not dot a request re-filed identically', () => {
    render(
      <FamilyCard
        party={guest({
          state: 'request',
          current_text: 'Emma Johnson',
          changed: false,
          change: { kind: 'identical', count: 2 },
        })}
        sessionType="adult"
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByTestId('bunking-request-changed-dot')).toBeNull()
  })

  it('draws nothing unless the WEEKEND is adult, whatever the grain', () => {
    render(
      <FamilyCard
        party={guest({ state: 'request', current_text: 'Emma Johnson' })}
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: /^Jotform:/ })).toBeNull()
  })

  it('draws nothing on a family weekend either', () => {
    render(
      <FamilyCard
        party={guest({ state: 'request', current_text: 'Emma Johnson' })}
        sessionType="family"
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: /^Jotform:/ })).toBeNull()
  })

  it('draws nothing when the payload withholds the request (no bunking.manage)', () => {
    render(<FamilyCard party={guest(null)} sessionType="adult" onOpen={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Jotform:/ })).toBeNull()
  })

  it('draws the marks on the drag preview too (P14)', () => {
    render(
      <FamilyCardPreview
        party={guest({ state: 'request', current_text: 'Emma Johnson' })}
        sessionType="adult"
      />
    )
    expect(
      screen.getByRole('button', { name: 'Jotform: Has a bunking request' })
    ).toBeInTheDocument()
  })
})

describe('FamilyCard — Adult Reg adults on a Family Camp board (OD-52)', () => {
  const ownHousehold = party({
    household_cm_id: 3001,
    display_name: 'Emma · Samuel Garcia',
    sort_name: 'Garcia',
    adults: [
      { adult_number: 1, display_name: 'Emma Garcia', age: 64, adult_reg: true },
      { adult_number: 2, display_name: 'Samuel Garcia', age: 66, adult_reg: true },
    ],
    children: [],
    party_size: 2,
    adult_reg: true,
    last_year_cabin: 'Lodge Room 2',
    share: {
      preference: 'unknown',
      proximity: [],
      request_text: '',
      eligibility: 'not_asked',
    },
  })

  it('titles an adults-only household card from its display name', () => {
    render(<FamilyCard party={ownHousehold} sessionType="family" onOpen={vi.fn()} />)
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Emma · Samuel Garcia')
    expect(screen.getByTestId('family-card-headcount')).toHaveTextContent('2')
  })

  it('does not repeat the title as an adult line, and keeps last year’s cabin', () => {
    render(<FamilyCard party={ownHousehold} sessionType="family" onOpen={vi.fn()} />)
    expect(screen.queryByTestId('family-card-adults')).not.toBeInTheDocument()
    expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    expect(screen.getByTestId('family-card-last-year-cabin')).toHaveTextContent('Lodge Room 2')
  })

  it('draws no "did not request sharing" chip on an Adult Reg card in a shared room', () => {
    render(<FamilyCard party={ownHousehold} sharedSlot={true} onOpen={vi.fn()} />)
    expect(screen.queryByText('Did not request sharing')).not.toBeInTheDocument()
  })

  it('clears the single-parent mark once a joined Adult Reg adult makes two adults', () => {
    render(
      <FamilyCard
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Riley Sam', relationship: 'Mother' },
            { adult_number: 2, display_name: 'Samuel Sam', age: 71, adult_reg: true },
          ],
        })}
        sessionType="family"
        onOpen={vi.fn()}
      />
    )
    expect(screen.queryByTestId('family-card-single-parent')).not.toBeInTheDocument()
    expect(screen.getByTestId('family-card-adults')).toHaveTextContent('Riley · Samuel Sam')
  })

  it('draws a lone Adult Reg adult like a guest card: name, then age', () => {
    render(
      <FamilyCard
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 7001,
          display_name: 'Riley Johnson',
          adults: [{ adult_number: 1, display_name: 'Riley Johnson', age: 52, adult_reg: true }],
          children: [],
          party_size: 1,
          adult_reg: true,
        })}
        sessionType="family"
        onOpen={vi.fn()}
      />
    )
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Riley Johnson')
    expect(screen.getByTestId('family-card-age')).toHaveTextContent(/^Age 52$/)
    expect(screen.queryByRole('button', { name: /^Jotform:/ })).not.toBeInTheDocument()
  })
})
