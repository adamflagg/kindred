/**
 * One roster row, wearing the board card's marks (kindred#2532).
 *
 * `HouseholdRosterRow` renders once per roster row, 62 to a page, so DRAWING a
 * row must never read the medical endpoint: 62 rows would fire 62 gated
 * requests. The need icons may read one household's words once their bubble is
 * opened, exactly as they do on the board (`NeedGlyphMark`).
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { FamilyCardPreview } from './FamilyCard'
import { HouseholdRosterRow } from './HouseholdRosterRow'
import { ShareRequestPanel } from './ShareRequestPanel'
import { SHARE_GLOW_CLASS, SHARE_MOTION_SELECTOR } from './shareEmphasis'

const medicalCalls: unknown[][] = []
const mayRead = { value: true }

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: (...args: unknown[]) => {
    medicalCalls.push(args)
    return { data: undefined, isLoading: false, error: null }
  },
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => mayRead.value }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

beforeEach(() => {
  medicalCalls.length = 0
  mayRead.value = true
})

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 1000001,
    display_name: 'Voss',
    adults: [
      { adult_number: 1, display_name: 'Quiana Voss', relationship: 'Mother' },
      { adult_number: 2, display_name: 'Jasper Voss', relationship: 'Father' },
    ],
    children: [{ person_cm_id: 9001, display_name: 'Shiloh Voss', last_name: 'Voss', age: 8 }],
    party_size: 3,
    unit_name: 'Cabin 3',
    flags: { needs_private_bathroom: true },
    ...overrides,
  }
}

function guest(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return party({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1100001,
    display_name: 'Indigo Arakawa',
    adults: [{ adult_number: 1, display_name: 'Indigo Arakawa', relationship: '', age: 51 }],
    children: [],
    party_size: 1,
    flags: {},
    ...overrides,
  })
}

const CABIN = {
  code: 'cabin-3',
  name: 'Cabin 3',
  bathroom: 'none',
  power_coverage: 'all',
  fridge_coverage: 'none',
  ramp_coverage: 'none',
} as unknown as LodgingUnitRow

const block = (source_field: string, authorship: 'family' | 'staff', ...texts: string[]) => ({
  source_field,
  authorship,
  entries: texts.map((text) => ({ text, contributors: ['Shiloh Voss'] })),
})

function draw(row: RosterPartyRow, props: Partial<ComponentProps<typeof HouseholdRosterRow>> = {}) {
  const { container } = render(
    <table>
      <tbody>
        <HouseholdRosterRow party={row} showRequests={true} onOpen={vi.fn()} {...props} />
      </tbody>
    </table>
  )
  const cells = [...container.querySelectorAll('td')]
  const cell = (index: number): HTMLElement => {
    const found = cells.at(index)
    if (found === undefined) throw new Error(`no cell ${String(index)}`)
    return found
  }
  return { container, party: cell(0), cabin: cell(1), requests: cell(2), needs: cell(-1) }
}

/** Nothing a reader could see: no icon and no words. */
function expectNothing(cell: HTMLElement): void {
  expect(cell.querySelector('svg')).toBeNull()
  expect(cell.textContent).toBe('')
}

/** The words a mark's bubble holds once opened. */
function hoverWords(trigger: HTMLElement): string {
  fireEvent.focus(trigger)
  const words = screen.getByRole('tooltip').textContent ?? ''
  fireEvent.blur(trigger)
  return words
}

describe('the medical endpoint', () => {
  it('issues no medical request when a row is drawn, under any permission', () => {
    const { needs } = draw(party())
    expect(medicalCalls).toHaveLength(0)
    // A row that rendered nothing would also leave `medicalCalls` empty --
    // that failure mode makes the assertion above worthless on its own. This
    // confirms the row actually drew its housing-needs icon from the flags
    // it was handed directly, with no fetch behind it.
    expect(within(needs).getByRole('button', { name: /Bathroom in unit/ })).toBeInTheDocument()
  })

  it('reads one household’s words, and only while its need icon is open', () => {
    const { needs } = draw(party())
    fireEvent.focus(within(needs).getByTestId('need-glyph-bathroom'))
    expect(medicalCalls[0]?.slice(0, 2)).toEqual([2027, 1000001])
  })

  it('never reads them for a viewer without bunking.manage', () => {
    mayRead.value = false
    const { needs } = draw(party())
    fireEvent.focus(within(needs).getByTestId('need-glyph-bathroom'))
    expect(medicalCalls).toHaveLength(0)
  })
})

describe('the Party cell', () => {
  it('lays the open control over the whole cell, not only over the words', () => {
    // A row stands as tall as its tallest cell, so the words can end well above
    // the cell's bottom edge. The control is `absolute inset-0`: it fills the
    // nearest positioned ancestor, which has to be the cell itself.
    const { party: cell } = draw(party())
    const open = within(cell).getByRole('button', { name: 'Quiana Voss · Jasper Voss' })
    expect(open).toHaveClass('absolute', 'inset-0')
    expect(open.parentElement?.closest('.relative, .absolute, .fixed, .sticky')).toBe(cell)
  })

  it('keeps the focus ring round the words, where the hover wash is', () => {
    const { party: cell } = draw(party())
    const open = within(cell).getByRole('button', { name: 'Quiana Voss · Jasper Voss' })
    const wash = cell.querySelector(':scope > .hover\\:bg-muted\\/30')
    expect(open.parentElement).toBe(wash)
    expect(open).not.toHaveClass('focus-visible:ring-2')
    // Only the control's own focus, not a mark's inside the words.
    expect(wash).toHaveClass('has-[>button:focus-visible]:ring-2')
  })

  it('stands over the next row while its control has the focus, so the ring is whole', () => {
    // The ring reaches 1px past the cell's bottom line. The next row's Party cell
    // is positioned and opaque too, and comes later, so it would paint over it.
    const { party: cell } = draw(party())
    expect(cell).toHaveClass('has-[>div>button:focus-visible]:z-[1]')
  })

  it.each([
    [true, 'Returning family'],
    [false, 'First-time family'],
    [undefined, 'First-time family'],
  ])('says returning=%s with the board’s icon, not words', (is_returning, label) => {
    const { party: cell } = draw(party(is_returning === undefined ? {} : { is_returning }))
    expect(within(cell).getByTestId('family-card-history')).toHaveAttribute('aria-label', label)
    expect(cell).not.toHaveTextContent(/Returning|First-time/)
  })

  it('names an adult weekend guest a guest in that icon', () => {
    const { party: cell } = draw(guest({ is_returning: true }), { sessionType: 'adult' })
    expect(within(cell).getByRole('button', { name: 'Returning guest' })).toBeInTheDocument()
  })

  it('keeps the icon on the name’s line when the name is long', () => {
    const { party: cell } = draw(
      party({
        adults: [
          { adult_number: 1, display_name: 'Maximiliana Featherstonehaugh-Wickersham' },
          { adult_number: 2, display_name: 'Quentin Featherstonehaugh-Wickersham' },
        ],
      })
    )
    const line = within(cell).getByTestId('household-row-name').parentElement
    expect(line).toContainElement(within(cell).getByTestId('family-card-history'))
    expect(line?.className).not.toMatch(/flex-wrap/)
  })

  const occasion = (special_occasions: string) => party({ share: { special_occasions } })

  it.each([
    ['Shiloh turns 9 on Saturday!', 'Special occasion: Shiloh turns 9 on Saturday!'],
    ['Yes', "Special occasion: Yes, but they didn't say what"],
  ])('draws a cake after the returning icon for %s, its answer on hover', (stored, words) => {
    const { party: cell } = draw(occasion(stored))
    const cake = within(cell).getByTestId('roster-occasion')
    expect(within(cell).getByTestId('family-card-history').nextElementSibling).toBe(cake)
    expect(cake).toHaveClass('flex-shrink-0', 'text-pink-600', 'dark:text-pink-400')
    expect(cake.querySelector('svg')).toHaveClass('lucide-cake', 'h-4', 'w-4')
    expect(hoverWords(cake)).toBe(words)
  })

  it('draws no cake when there is no occasion', () => {
    for (const row of [occasion(''), party()]) {
      const { party: cell, container } = draw(row)
      expect(within(cell).queryByTestId('roster-occasion')).toBeNull()
      container.remove()
    }
  })

  it('puts a guest’s age after the name, and drops "1 adult"', () => {
    const { party: cell } = draw(guest(), { sessionType: 'adult' })
    expect(within(cell).getByTestId('household-row-age')).toHaveTextContent('· 51')
    expect(cell).not.toHaveTextContent('1 adult')
  })

  it('draws no age when none is on file', () => {
    for (const age of [0, null]) {
      const { party: cell, container } = draw(
        guest({ adults: [{ adult_number: 1, display_name: 'Indigo Arakawa', age }] })
      )
      expect(within(cell).queryByTestId('household-row-age')).toBeNull()
      container.remove()
    }
  })

  it('marks a family with one adult, before the count', () => {
    const one = draw(party({ adults: [{ adult_number: 1, display_name: 'Priya Thornquist' }] }))
    const mark = within(one.party).getByTestId('family-card-single-parent')
    expect(mark.parentElement).toHaveTextContent('1 adult · 1 child')
    one.container.remove()
    expect(within(draw(party()).party).queryByTestId('family-card-single-parent')).toBeNull()
  })

  it('reads a lone Adult Reg adult and an Adult Reg couple on Family Camp as people, not one-adult families', () => {
    const lone = draw(guest({ adult_reg: true }), { sessionType: 'family' })
    expect(within(lone.party).queryByTestId('family-card-single-parent')).toBeNull()
    expect(within(lone.party).getByTestId('household-row-age')).toHaveTextContent('· 51')
    expectNothing(lone.requests)
    lone.container.remove()

    const couple = draw(
      party({
        adult_reg: true,
        display_name: 'Pablo · Lucinda Ostrander',
        adults: [
          { adult_number: 1, display_name: 'Pablo Ostrander', adult_reg: true },
          { adult_number: 2, display_name: 'Lucinda Ostrander', adult_reg: true },
        ],
        children: [],
      }),
      { sessionType: 'family' }
    )
    expect(couple.party).toHaveTextContent('2 adults')
    expect(within(couple.party).queryByTestId('family-card-single-parent')).toBeNull()
    expectNothing(couple.requests)
  })
})

describe('the Cabin cell', () => {
  it('names last year’s cabin under this one, placed or not', () => {
    expect(draw(party({ last_year_cabin: 'Cabin 4' })).cabin).toHaveTextContent(
      'Last year: Cabin 4'
    )
    expect(draw(party({ last_year_cabin: 'Lodge Room 2', unit_name: '' })).cabin).toHaveTextContent(
      'UnassignedLast year: Lodge Room 2'
    )
  })

  it('says nothing when last year is not known', () => {
    expect(draw(party({ last_year_cabin: '  ' })).cabin).not.toHaveTextContent('Last year')
  })
})

describe('the Requests cell', () => {
  const asked = party({
    share: {
      preference: 'yes_share',
      proximity: ['with', 'similar_ages', 'near'],
      wants_with_named: true,
      eligibility: 'open',
      request_text: 'joined text',
      request_blocks: [
        block('Shared-request', 'family', 'Happy to share with another family'),
        block('COVID-19 Bunking Requests', 'family', 'The Lomaxes'),
        block('BunkingNotes Notes', 'staff', 'Called the family, ground floor is best'),
        block('Internal Bunk Notes', 'staff', 'Seen by the office'),
        block('Share Bunk With', 'family', 'Vikram Lomax'),
      ],
    },
  })

  it('draws the board card’s share icons, in its order, without the glow', () => {
    const { requests } = draw(asked)
    const { container: card } = render(<FamilyCardPreview party={asked} />)
    const names = (root: Element) =>
      [...root.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).filter(Boolean)
    const share = ['Share: Open to sharing', 'Share with family', 'Similar age kids', 'Near family']
    expect(names(card).slice(0, 4)).toEqual(share)
    expect(names(requests).slice(0, 4)).toEqual(share)
    // The card glows here, so this is not a vacuous absence.
    expect(card.querySelector(`.${SHARE_GLOW_CLASS}`)).not.toBeNull()
    expect(requests.querySelector(`.${SHARE_GLOW_CLASS}`)).toBeNull()
    expect(requests.querySelector(SHARE_MOTION_SELECTOR)).toBeNull()
  })

  // Real-length notes: joined on one line, the second was cut off entirely.
  const REG_NOTE =
    'We would love to be in the same cabin as another family with kids around the same age, and a lower bunk for our youngest if there is one, please.'
  const INFO_NOTE =
    'Please put us with the Lomax family, or as near to them as you can. Our kids have come together since 2023.'
  const wrote = (...request_blocks: Array<ReturnType<typeof block>>) =>
    party({ share: { preference: 'yes_share', request_text: 'joined text', request_blocks } })
  /** Each line as [label, words], and the words must be the only thing that line cuts. */
  const lines = (requests: HTMLElement) =>
    within(requests)
      .queryAllByTestId('request-line')
      .map((line) => {
        const words = within(line).getByTestId('request-words')
        const cut = words.querySelector('.truncate')
        expect(cut?.textContent).toBe(words.textContent)
        expect(cut).toHaveAttribute('title', words.textContent)
        return [within(line).queryByTestId('request-source')?.textContent, words.textContent]
      })

  it('gives each of the two form notes its own labelled line, whole on hover', () => {
    const { requests } = draw(
      wrote(
        block('Shared-request', 'family', REG_NOTE),
        block('COVID-19 Bunking Requests', 'family', INFO_NOTE)
      )
    )
    expect(lines(requests)).toEqual([
      ['Reg Form', REG_NOTE],
      ['Fam Info', INFO_NOTE],
    ])
  })

  it.each([
    ['Reg Form', 'Shared-request', REG_NOTE],
    ['Fam Info', 'COVID-19 Bunking Requests', INFO_NOTE],
  ])('labels a lone %s note too, and draws no empty line', (label, source, note) => {
    const { requests } = draw(wrote(block(source, 'family', note)))
    expect(lines(requests)).toEqual([[label, note]])
  })

  // 2024 and 2025: the registration form's box had another name in CampMinder.
  it('shows the earlier Reg Form note beside Fam Info, first, as later seasons do', () => {
    const { requests } = draw(
      wrote(
        block('COVID-19 Bunking Requests', 'family', INFO_NOTE),
        block('FAM CAMP-Share Comments', 'family', REG_NOTE)
      )
    )
    expect(lines(requests)).toEqual([
      ['Reg Form', REG_NOTE],
      ['Fam Info', INFO_NOTE],
    ])
  })

  it.each([
    ['Reg Form', 'Shared-request', REG_NOTE],
    ['Reg Form', 'FAM CAMP-Share Comments', REG_NOTE],
    ['Fam Info', 'COVID-19 Bunking Requests', INFO_NOTE],
  ])('leaves the bunk request form out beside a %s note (%s)', (label, source, note) => {
    const { requests } = draw(
      wrote(block(source, 'family', note), block('Share Bunk With', 'family', 'Vikram Lomax'))
    )
    expect(lines(requests)).toEqual([[label, note]])
  })

  const OFFICE_NOTE = 'Seen by the office'
  const PHONE_NOTE = 'Called the family, ground floor is best'
  const staffWrote = (...request_blocks: Array<ReturnType<typeof block>>) =>
    party({ share: { preference: 'unknown', request_text: '', request_blocks } })
  /** The staff icon, found by its drawing so a wrong name can't hide it. */
  const tents = (cell: HTMLElement) => [...cell.querySelectorAll('svg.lucide-tent')]

  // Both of staff's notes, by the names the side panel gives them (owner, 2026-12-24).
  it.each([
    ['Bunking Notes', 'BunkingNotes Notes', PHONE_NOTE],
    ['Internal Bunk Notes', 'Internal Bunk Notes', OFFICE_NOTE],
  ])('turns %s into a tent icon with its text on hover', (label, source, text) => {
    const { requests } = draw(staffWrote(block(source, 'staff', text)))
    expect(requests).not.toHaveTextContent(text)
    expect(tents(requests)).toHaveLength(1)
    expect(hoverWords(within(requests).getByRole('button', { name: label }))).toBe(
      `${label} (staff): ${text}`
    )
  })

  it('keeps one tent for a family with both staff notes, each named on its own line', () => {
    const { requests } = draw(asked)
    expect(tents(requests)).toHaveLength(1)
    fireEvent.focus(
      within(requests).getByRole('button', { name: 'Bunking Notes, Internal Bunk Notes' })
    )
    expect(
      [...screen.getByRole('tooltip').querySelectorAll('p')].map((line) => line.textContent)
    ).toEqual([
      `Bunking Notes (staff): ${PHONE_NOTE}`,
      `Internal Bunk Notes (staff): ${OFFICE_NOTE}`,
    ])
  })

  it('draws no tent for a blank staff note, or when the server withheld both', () => {
    expect(tents(draw(staffWrote(block('Internal Bunk Notes', 'staff', '  '))).requests)).toEqual(
      []
    )
    const withheld = (asked.share?.request_blocks ?? []).filter(
      (each) => each.authorship !== 'staff'
    )
    const { requests } = draw({ ...asked, share: { ...asked.share, request_blocks: withheld } })
    expect(tents(requests)).toEqual([])
  })

  it('falls back to the joined text when the blocks came back empty', () => {
    const { requests } = draw(
      party({
        share: { preference: 'unknown', request_text: 'Near the Garcias', request_blocks: [] },
      })
    )
    expect(within(requests).getByTestId('request-words')).toHaveTextContent('Near the Garcias')
  })

  // A family with neither form note keeps a line when one of these has text.
  // They never join the two form notes.
  it.each([
    [
      'Share Bunk With',
      [
        block('BunkingNotes Notes', 'staff', 'Called the family'),
        block('Share Bunk With', 'family', 'Vikram Lomax'),
      ],
      'Vikram Lomax',
      'Bunk Form',
      'Bunk Request Form',
    ],
    [
      'the joined text, when only staff blocks arrived',
      [block('Internal Bunk Notes', 'staff', 'Seen by the office')],
      'Near the Lomaxes',
      undefined,
      undefined,
    ],
  ])(
    'falls back to %s when neither form note has text',
    (_, request_blocks, words, label, long) => {
      const fallback = party({
        share: { preference: 'unknown', request_text: 'Near the Lomaxes', request_blocks },
      })
      expect(lines(draw(fallback).requests)).toEqual([[label, words]])
      // The side panel gives the same note the long form of the same name.
      if (long !== undefined) {
        render(<ShareRequestPanel party={fallback} />)
        expect(screen.getByRole('button', { name: long })).toBeInTheDocument()
      }
    }
  )

  it('never prints a staff block as the family’s words', () => {
    const { requests } = draw(
      party({
        share: {
          preference: 'unknown',
          request_text: '',
          request_blocks: [
            block('BunkingNotes Notes', 'staff', 'Called the family'),
            block('Internal Bunk Notes', 'staff', 'Seen by the office'),
          ],
        },
      })
    )
    expect(within(requests).queryByTestId('request-words')).toBeNull()
  })

  it('prints no line when the family wrote nothing', () => {
    const { requests } = draw(party({ share: { preference: 'no_share' } }))
    expect(within(requests).getByRole('button', { name: 'Share: Will not share' })).toBeVisible()
    expect(within(requests).queryByTestId('request-words')).toBeNull()
  })

  it('says a family that declined did not ask to share, only when its cabin is shared', () => {
    const declined = party({ share: { preference: 'no_share', eligibility: 'declined' } })
    expect(draw(declined, { sharesCabin: true }).requests).toHaveTextContent(
      'Did not request sharing'
    )
    expect(draw(declined, { sharesCabin: false }).requests).not.toHaveTextContent(
      'Did not request sharing'
    )
    expect(draw(asked, { sharesCabin: true }).requests).not.toHaveTextContent(
      'Did not request sharing'
    )
  })

  const jotform = (over: Partial<NonNullable<RosterPartyRow['bunking_request']>> = {}) =>
    guest({
      bunking_request: {
        state: 'request',
        current_text: 'Soledad Upchurch',
        coming_with: ['friends'],
        ...over,
      },
    })

  it('draws an adult guest’s Jotform icons and what they asked for', () => {
    const { requests } = draw(jotform(), { sessionType: 'adult' })
    expect(
      within(requests).getByRole('button', { name: 'Jotform: Has a bunking request' })
    ).toBeInTheDocument()
    expect(
      within(requests).getByRole('button', { name: 'Coming with friends' })
    ).toBeInTheDocument()
    const words = within(requests).getByTestId('request-words')
    expect(words).toHaveTextContent('Soledad Upchurch')
    expect(words).toHaveClass('truncate')
    expect(hoverWords(words)).toBe('Soledad Upchurch')
    expect(within(requests).queryByTestId('request-source')).toBeNull()
  })

  it('prints no line for a guest who asked for nothing', () => {
    const { requests } = draw(jotform({ state: 'none', current_text: '' }), {
      sessionType: 'adult',
    })
    expect(within(requests).queryByTestId('request-words')).toBeNull()
  })

  it('shows nothing of a Jotform the server withheld', () => {
    const { requests } = draw(guest({ bunking_request: null }), { sessionType: 'adult' })
    expectNothing(requests)
  })
})

describe('the Housing needs cell', () => {
  it('turns a need red when the cabin does not meet it, as the board does', () => {
    const { needs } = draw(
      party({
        effective_bathroom: 'none',
        flags: { needs_private_bathroom: true, needs_power: true, needs_step_free: true },
      }),
      { unit: CABIN }
    )
    const names = within(needs)
      .getAllByRole('button')
      .map((each) => each.getAttribute('aria-label'))
    expect(names).toEqual([
      'Bathroom in unit — the cabin does not meet it',
      'Power',
      'Step-free — the cabin does not meet it',
    ])
    expect(within(needs).getByTestId('need-glyph-bathroom').className).toMatch(/bg-red-100/)
    expect(within(needs).getByTestId('need-glyph-power').className).not.toMatch(/bg-red/)
  })

  it('keeps accommodation required and requested apart, ahead of the needs', () => {
    const flags = { needs_accommodation: true, needs_power: true }
    const requested = draw(party({ flags }))
    const first = within(requested.needs).getAllByRole('button')[0] as HTMLElement
    expect(hoverWords(first)).toBe('Accommodation requested')
    requested.container.remove()

    const required = draw(party({ flags: { ...flags, accommodation_is_mandatory: true } }))
    const mark = within(required.needs).getAllByRole('button')[0] as HTMLElement
    expect(hoverWords(mark)).toBe('Accommodation required')
  })

  it('draws a child under two, and an infant from the adult form, as icons', () => {
    const { needs } = draw(party({ flags: { has_child_under_two: true, has_infant: true } }))
    expect(within(needs).getByRole('button', { name: 'Child under 2' })).toBeInTheDocument()
    expect(within(needs).getByRole('button', { name: 'Infant in party' })).toBeInTheDocument()
  })

  it('is empty for a party that asked for nothing', () => {
    expectNothing(draw(party({ flags: {} })).needs)
  })
})
