/**
 * The detail panel is what makes §3.8's omissions a DEFERRAL rather than a
 * loss — request text and the medical narrative are one click away, not gone.
 *
 * It wears the frame summer campers and adult weekend guests have
 * (kindred#2756, owner's ruling of 2026-12-23): head, facts strip, folding
 * sections, the shared journey section, and a foot.
 *
 * Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { HistoricalRecord } from '../../hooks/camper/types'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { HOUSEHOLD, NotesScopeFixture, noteRow, scopeValue } from '../../test/notesScope'
import { SubjectNotesSection } from '../notes/SubjectNotesSection'
import { acquireOverlayToken, isTopOverlay, releaseOverlayToken } from '../../kit/modalStack'
import { FamilyDetailsPanel } from './FamilyDetailsPanel'
import { partyAttention } from './rosterAttention'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

const isAdmin = { value: true }

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: isAdmin.value,
    permissions: [],
    hasPermission: () => isAdmin.value,
    hasAnyPermission: () => isAdmin.value,
  }),
}))

const medicalResult = {
  value: { data: undefined, isLoading: false, error: null } as {
    data: unknown
    isLoading: boolean
    error: Error | null
  },
}

const journeyResult = {
  value: { data: undefined, isLoading: false, error: null } as {
    data: unknown
    isLoading: boolean
    error: Error | null
  },
}

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => medicalResult.value,
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
  useHouseholdJourney: (...args: unknown[]) => {
    journeyCalls.push(args[0] as number | null)
    return journeyResult.value
  },
}))

/** Every `householdCmId` the journey hook was handed, in call order. */
const journeyCalls: Array<number | null> = []

const personJourneyCalls: Array<[number | null, number]> = []
/** A test that needs each adult's own journey sets it here, by CampMinder id. */
const personHistories = new Map<number | null, typeof personJourney.value>()
const personJourney = {
  value: {
    history: [
      { year: 2025, sessionName: "Women's Weekend", sessionType: 'adult', bunkName: 'River F' },
    ] as HistoricalRecord[],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 5 },
    isLoading: false,
    error: null as Error | null,
  },
}
// AdultJourneySection's one read since kindred#2812: the camper record's own
// current-year build over the shared feed. A plain source of rows here.
vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: (personCmId: number | null, year: number) => {
    personJourneyCalls.push([personCmId, year])
    return personHistories.get(personCmId) ?? personJourney.value
  },
}))

// One client per TEST, built outside the render path. Constructing it inside
// the wrapper body rebuilds it on every render, discarding the cache and
// starting a fresh loading pass underneath assertions that already resolved.
// Same fix as `admin/lodging/LodgingUnitsPanel.test.tsx`.
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

// MemoryRouter added for kindred#2329: a linked child's name inside the
// household-year-members modal this panel hosts is now a `<Link>`, which
// throws outside a Router context.
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

/**
 * Drives whichever `animationend` React actually listens for here — which is
 * NOT necessarily what `fireEvent.animationEnd` fires.
 *
 * jsdom has no global `AnimationEvent`, so React's own feature detection
 * (`"AnimationEvent" in window`, react-dom's event-plugin setup) reads this as
 * a browser with no unprefixed support and registers its listener for the
 * vendor-prefixed `webkitAnimationEnd` instead — jsdom's own `<div>.style`
 * exposes `WebkitAnimation`, which is what sends it down that branch.
 * `@testing-library/dom`'s `fireEvent.animationEnd` dispatches only the
 * unprefixed name, which is real DOM traffic (a plain listener sees it) but
 * never reaches `onAnimationEnd` — confirmed by hand before writing this.
 *
 * Firing BOTH names rather than hardcoding the prefixed one: React registers
 * exactly one of the two, so `onAnimationEnd` still fires exactly once
 * either way, and this survives a jsdom upgrade that starts defining
 * `AnimationEvent` (at which point React would listen for the unprefixed
 * name instead) with no maintenance.
 */
function fireAnimationEnd(el: HTMLElement) {
  fireEvent(el, new Event('animationend', { bubbles: true, cancelable: true }))
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
}

const REQUEST_TEXT = 'We would like to be near the Garcia family if there is room.'

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 101,
    display_name: 'Johnson',
    // The server's family name (kindred#3007): the household's children at
    // this weekend, which here is Noah alone.
    family_name: 'The Johnson Family',
    adults: [
      { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
      { adult_number: 2, display_name: 'David Johnson', relationship: 'Father' },
    ],
    children: [
      {
        person_cm_id: 9001,
        display_name: 'Noah Johnson',
        last_name: 'Johnson',
        age: 8,
        grade: 3,
        is_under_two: false,
      },
    ],
    party_size: 3,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    is_merged_slot: false,
    arrival_eta: 'Friday 6pm',
    is_returning: true,
    share: {
      preference: 'yes_share',
      proximity: ['with'],
      request_text: REQUEST_TEXT,
    },
    flags: { needs_power: true },
    ...overrides,
  }
}

function unit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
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
    is_confirmed: false,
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

beforeEach(() => {
  isAdmin.value = true
  medicalResult.value = { data: undefined, isLoading: false, error: null }
  journeyResult.value = { data: undefined, isLoading: false, error: null }
  journeyCalls.length = 0
  personJourneyCalls.length = 0
  personHistories.clear()
})

const panel = () => screen.getByTestId('family-details-panel')
const strip = () => screen.getByTestId('family-strip')
/** The folding sections' headers, top to bottom, each with its count badge. */
const folds = () => [...panel().querySelectorAll('section > button')].map((b) => b.textContent)
/** The line of facts under the name. */
const headFacts = () =>
  panel().querySelector('h2')?.parentElement?.parentElement?.nextElementSibling?.textContent

describe('FamilyDetailsPanel — the shared frame (kindred#2756)', () => {
  it('puts who is coming in the head, and the cabin, arrival and returning in the strip', () => {
    render(<FamilyDetailsPanel party={party()} unit={unit()} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })
    expect(headFacts()).toBe('2 adults•1 child')
    expect([...strip().querySelectorAll('div > div > span')].map((el) => el.textContent)).toEqual([
      'Cedar 1 · Cedar Grove',
      'Friday 6pm',
      'Returning',
    ])
  })

  it('counts one adult and several children in words that fit', () => {
    const base = party()
    render(
      <FamilyDetailsPanel
        party={party({
          adults: (base.adults ?? []).slice(0, 1),
          children: [...(base.children ?? []), { person_cm_id: 9002, display_name: 'Ava Johnson' }],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(headFacts()).toBe('1 adult•2 children')
  })

  it('folds its sections in the order they are read, the family open to start with', () => {
    render(
      <FamilyDetailsPanel
        party={party({ flags: { needs_power: true } })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(folds()).toEqual(['Family3', 'Share request', 'Housing needs', 'Family Camp history'])
    fireEvent.click(screen.getByRole('button', { name: /^Family\s*3$/ }))
    expect(screen.queryByTestId('family-panel-adults')).toBeNull()
  })

  it('puts allergies and diet between Housing needs and the history, closed (kindred#2578)', () => {
    medicalResult.value = {
      data: { allergy_gate: 'yes', allergy_info: 'Noah: tree nuts.', dietary_gate: 'no' },
      isLoading: false,
      error: null,
    }
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(folds()).toEqual([
      'Family3',
      'Share request',
      'Housing needs',
      'Allergies and dietAllergies only',
      'Family Camp history',
    ])
    expect(screen.queryByText('Noah: tree nuts.')).toBeNull()
  })

  it('marks what staff should notice in the strip: no cabin, a first-timer', () => {
    render(
      <FamilyDetailsPanel
        party={party({ unit_code: '', unit_name: '', is_returning: false })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    for (const words of ['No cabin yet', 'First-time']) {
      expect(within(strip()).getByText(words).parentElement).toHaveClass('text-amber-300')
    }
  })

  it('ends with Close for a family, which has no record page of its own', async () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.queryByRole('link', { name: /Full Details|CampMinder/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(panel()).toHaveClass('animate-slide-out-right')
  })
})

describe('FamilyDetailsPanel — the content the card omits', () => {
  it('shows the verbatim request text, one click from the board', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText(REQUEST_TEXT)).toBeInTheDocument()
  })

  it('renders the medical narrative without a reveal click', () => {
    // kindred#1889 removed the click-to-reveal: it was gated on a flag true
    // for every household, so it gated nothing. A `bunking.manage` holder now
    // sees the text directly (`isAdmin` is true for this suite).
    medicalResult.value = {
      data: { bathroom_explain: 'Grandmother cannot manage the walk at night.' },
      isLoading: false,
      error: null,
    }
    render(
      <FamilyDetailsPanel
        party={party({ flags: { needs_private_bathroom: true } })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )

    expect(screen.getByText('Grandmother cannot manage the walk at night.')).toBeInTheDocument()
  })

  it('does not render the narrative for an adult-weekend party', () => {
    // A person-grain party has no household, so there is nothing to look a
    // narrative up by. This pins the PANEL's grain gate -- `isHousehold`
    // deciding `householdCmId`, and the `> 0 ? : null` below it -- which is
    // the half that decides whether a person-grain party ever asks for
    // `/households/0/medical`. `HousingNeedDetails` is handed `householdCmId`
    // as a prop rather than deriving it itself, so this grain gate lives
    // here and only here.
    //
    // The hook mock is grain-blind on purpose: it returns a narrative for
    // ANY arguments. So the only thing that can keep this text off the panel
    // is the gate, and mutating either half turns this red -- which the
    // assertion it replaced could not do, having outlived the button it
    // looked for.
    medicalResult.value = {
      data: { bathroom_explain: 'Grandmother cannot manage the walk at night.' },
      isLoading: false,
      error: null,
    }
    render(
      <FamilyDetailsPanel
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 5001,
          adults: [],
          children: [],
          flags: { needs_private_bathroom: true },
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(
      screen.queryByText('Grandmother cannot manage the walk at night.')
    ).not.toBeInTheDocument()
  })

  it('renders the merged housing-need rows and no separate medical block', () => {
    render(
      <FamilyDetailsPanel
        party={party({ flags: { needs_private_bathroom: true } })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByTestId('need-row-bathroom')).toBeInTheDocument()
    expect(screen.queryByText('Allergies')).not.toBeInTheDocument()
    expect(screen.queryByText('Dietary')).not.toBeInTheDocument()
  })
})

describe('FamilyDetailsPanel — household identity', () => {
  /*
   * kindred#2180, owner ruling 2026-08-09: "The X Family" REPLACES the
   * attending-adult headline. The adults are not lost and are not demoted to
   * a sub-line -- they stay in the Party list alongside the children, which
   * the section below pins.
   *
   * That supersedes kindred#2084's choice ON THIS SURFACE ONLY, and it is not
   * a return of what #2084 deleted: the salutation was CampMinder's
   * `mailing_title`, which disagreed with the real adult list on about a quarter
   * of 2026's rostered households. A surname derived from the children's own
   * `persons.last_name` carries none of that. The other four surfaces still
   * use `partyIdentityLabel`.
   *
   * The fixture's `display_name: 'Johnson'` deliberately matches neither the
   * adult list nor the derived label's full form, so a bare heading of
   * 'Johnson' would mean the old salutation leaked back in.
   */
  it('names the household from its children’s surnames, not the salutation or the adults', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByRole('heading', { name: 'The Johnson Family' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Johnson' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Emma Johnson · David Johnson' })
    ).not.toBeInTheDocument()
  })

  // kindred#3007: the headline is the server's `family_name` -- the
  // household's children at this weekend -- printed, never rebuilt from
  // `party.children`. The joining and hyphen rules are pinned once, in
  // tests/unit/bunking/households.
  it('prints the server’s family name rather than rebuilding it from the children', () => {
    render(
      <FamilyDetailsPanel
        party={party({ family_name: 'The Garcia & Johnson Family' })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByRole('heading', { name: 'The Garcia & Johnson Family' })).toBeInTheDocument()
  })

  // `family_camp_adults.last_name` is empty on every 2026 row, so the adults
  // can never supply the surname -- when the children cannot either (the
  // server sends no family name), this falls back to the attending-adult
  // label rather than to "The Family".
  it('falls back to the attending adults when no child carries a surname', () => {
    render(
      <FamilyDetailsPanel
        party={party({
          family_name: '',
          children: [{ person_cm_id: 9001, display_name: 'Noah', last_name: '', age: 8 }],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(
      screen.getByRole('heading', { name: 'Emma Johnson · David Johnson' })
    ).toBeInTheDocument()
  })

  it('falls back to display_name when no adult and no child has a name on file', () => {
    render(
      <FamilyDetailsPanel
        party={party({ display_name: 'Household 4021', family_name: '', adults: [], children: [] })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByRole('heading', { name: 'Household 4021' })).toBeInTheDocument()
  })

  // The owner's ruling in full: the headline stops naming the adults, and the
  // adults are STILL THERE, in the members list with the kids. This is the
  // half that would go quiet if the headline change were made alone.
  it('still lists the adults in the Family section once the headline stops naming them', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    const adults = screen.getByTestId('family-panel-adults')
    expect(adults).toHaveTextContent('Emma Johnson')
    expect(adults).toHaveTextContent('David Johnson')
    expect(screen.getByRole('heading', { name: 'The Johnson Family' })).toBeInTheDocument()
  })

  it('keeps its own display_name for a person-grain party -- it IS the identity', () => {
    render(
      <FamilyDetailsPanel
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 5001,
          display_name: 'Priya Patel',
          adults: [{ adult_number: 1, display_name: 'Priya Patel' }],
          children: [],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByRole('heading', { name: 'Priya Patel' })).toBeInTheDocument()
  })

  it('lists adults with their relationships', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
    expect(screen.getByText('Mother')).toBeInTheDocument()
    expect(screen.getByText('David Johnson')).toBeInTheDocument()
  })

  it('drops a blank adult slot from the Party list -- family_camp_adults is not a fixed five', () => {
    // Scan finding on kindred#2084: a slot with no name on file rendered as
    // an empty <li>, the same bug the identity label and the roster row's
    // members line already had to guard against.
    render(
      <FamilyDetailsPanel
        party={party({
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: '', relationship: '' },
          ],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    // Scoped to the adults <ul> specifically -- the panel has other
    // `role="list"` blocks (HousingNeedDetails) whose item count isn't
    // this test's concern, and the header now also reads "Emma Johnson"
    // (kindred#2084), so a plain `getByText` would be ambiguous.
    expect(screen.getByTestId('family-panel-adults').querySelectorAll('li')).toHaveLength(1)
  })

  it('lists children with ages and grades', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText('Noah Johnson')).toBeInTheDocument()
    expect(screen.getByText(/Age 8/)).toBeInTheDocument()
  })

  // kindred#2779: a child's grade reads `grade_name` in the SHORT style (owner
  // ruling 2026-09-23: a slide-in panel keeps the compact form), and nothing
  // without one.
  it.each<[string | null, number | null, string | null]>([
    ['3rd', 3, '3rd'],
    ['12th+', 13, 'Grad'],
    ['K', 0, 'K'],
    ['Pre-K', -1, 'Pre-K'],
    [null, 0, null],
  ])('shows grade_name %s (grade %s) as %s', (gradeName, grade, expected) => {
    render(
      <FamilyDetailsPanel
        party={party({
          children: [
            {
              person_cm_id: 9001,
              display_name: 'Noah Johnson',
              last_name: 'Johnson',
              age: 5,
              grade,
              grade_name: gradeName,
            },
          ],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    const line = screen.getByText(/^Age 5/)
    expect(line.textContent).toBe(expected === null ? 'Age 5.00' : `Age 5.00 · ${expected}`)
  })

  it('renders age in CampMinder yy.mm format through displayCampMinderAge', () => {
    // kindred#2088: the panel printed `String(child.age)` verbatim. Both
    // fractional and whole ages must go through the shared helper summer
    // already uses -- two-digit months, no leading-zero years.
    render(
      <FamilyDetailsPanel
        party={party({
          children: [
            { person_cm_id: 9001, display_name: 'Noah Johnson', age: 1.5, grade: 0 },
            { person_cm_id: 9002, display_name: 'Ava Johnson', age: 0.06, grade: 0 },
          ],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByText('Age 1.50')).toBeInTheDocument()
    expect(screen.getByText('Age 0.06')).toBeInTheDocument()
  })

  it('reports party size, arrival and returning status', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText(/Friday 6pm/)).toBeInTheDocument()
    expect(screen.getByText('Returning')).toBeInTheDocument()
  })

  it('marks a first-time family when is_returning is false', () => {
    render(
      <FamilyDetailsPanel party={party({ is_returning: false })} year={2026} onClose={vi.fn()} />,
      {
        wrapper,
      }
    )
    expect(screen.getByText('First-time')).toBeInTheDocument()
    expect(screen.queryByText('Returning')).not.toBeInTheDocument()
  })

  it('marks a first-time family when is_returning is undefined', () => {
    const p = party()
    delete p.is_returning
    render(<FamilyDetailsPanel party={p} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })
    expect(screen.getByText('First-time')).toBeInTheDocument()
    expect(screen.queryByText('Returning')).not.toBeInTheDocument()
  })

  // RECORDED SPEC CHANGE (kindred#2767, owner ruling 2026-09-23). This test
  // pinned SILENCE for an adult weekend guest, when `_build_person_parties`
  // never computed `is_returning`. It does now -- any prior enrolled adult
  // session, by the guest's own id -- so both badges state it.
  it.each([
    [true, 'Returning', 'First-time'],
    [false, 'First-time', 'Returning'],
  ])(
    'states returning status for an adult weekend guest (person grain, is_returning=%s)',
    (isReturning, shown, hidden) => {
      render(
        <FamilyDetailsPanel
          party={party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 5001,
            is_returning: isReturning,
          })}
          year={2026}
          onClose={vi.fn()}
        />,
        { wrapper }
      )
      expect(screen.getByText(shown)).toBeInTheDocument()
      expect(screen.queryByText(hidden)).not.toBeInTheDocument()
    }
  )
})

describe('FamilyDetailsPanel — current placement', () => {
  it('names the unit and its area', () => {
    render(<FamilyDetailsPanel party={party()} unit={unit()} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })
    expect(within(strip()).getByText('Cedar 1 · Cedar Grove')).toBeInTheDocument()
  })

  it('says a merged slot is a merge', () => {
    render(
      <FamilyDetailsPanel
        party={party({ unit_code: '', unit_name: 'Cedar 3 + Cedar 4', is_merged_slot: true })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(strip()).toHaveTextContent('Cedar 3 + Cedar 4')
    const merged = screen.getByRole('button', { name: 'Merged' })
    expect(merged).not.toHaveAttribute('title')
    fireEvent.focus(merged)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Two rooms combined into one slot')
  })

  it('closes only the tooltip on Escape, never the panel underneath it', () => {
    // kindred#2177 x kindred#2073. The panel's own Escape handler sits on
    // `document`; the tooltip's sits on its trigger, so it stops the event by
    // propagation before the panel ever sees it. `ui/modalStack` exists
    // because two `document` listeners cannot do that to each other.
    render(
      <FamilyDetailsPanel
        party={party({ unit_code: '', unit_name: 'Cedar 3 + Cedar 4', is_merged_slot: true })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    const merged = screen.getByRole('button', { name: 'Merged' })
    fireEvent.click(merged)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()

    fireEvent.keyDown(merged, { key: 'Escape' })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    const panel = screen.getByTestId('family-details-panel')
    expect(panel).not.toHaveClass('animate-slide-out-right')
    expect(panel).toHaveClass('animate-slide-in-right')
  })

  it('says an unplaced party has no cabin yet', () => {
    render(
      <FamilyDetailsPanel
        party={party({ unit_code: '', unit_name: '' })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByText('No cabin yet')).toBeInTheDocument()
  })

  it('reports the fit verdict', () => {
    // ⚠️ THE VERDICT MOVED WITH kindred#2526, not the assertion's point. The
    // fixture cabin is unconfirmed with no resolved power coverage, which
    // used to short-circuit to `Fit not verified` on `is_confirmed` alone.
    // Confirmation no longer gates the check, so the panel now grades the
    // cabin and reports what it found.
    render(
      <FamilyDetailsPanel
        party={party({ flags: { needs_power: true } })}
        unit={unit()}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByText("Cabin doesn't fit the request: no power")).toBeInTheDocument()
  })

  it('prints nothing for the unverified band, which still EXISTS', () => {
    // ⚠️ THE BAND IS ALIVE. `partyAttention` still returns `unverified` for
    // this exact party -- asserted here, not assumed -- and it still guards
    // kindred#1982: a resolved `private` with no cabin behind it must not read
    // as `settled`. What changed on 2026-08-27 is only that THIS PANEL stops
    // printing it, on the owner's ruling that "Fit not verified" adds nothing
    // beside a cabin name the reader is already looking at.
    //
    // Pinned as producer-plus-absence rather than absence alone, so a later
    // reader can tell a HIDDEN band from a band that quietly stopped being
    // produced -- the second would be the kindred#1982 regression.
    const generic = party({ flags: { needs_accommodation: true } })
    const answered = unit({ is_confirmed: true, has_power: true, power_coverage: 'all' })
    expect(partyAttention(generic, answered).level).toBe('unverified')

    render(<FamilyDetailsPanel party={generic} unit={answered} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })

    expect(screen.queryByText(/Fit not verified/)).not.toBeInTheDocument()
  })

  it('still prints the required band, which is not hidden', () => {
    // The other two bands that reach this line are untouched. `unmet` is
    // covered by "reports the fit verdict" above; this is `required`.
    const mandatory = party({ flags: { accommodation_is_mandatory: true } })
    expect(partyAttention(mandatory, unit()).level).toBe('required')

    render(<FamilyDetailsPanel party={mandatory} unit={unit()} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })

    expect(screen.getByText('Needs Accommodation: cannot attend without it')).toBeInTheDocument()
  })
})

describe('FamilyDetailsPanel — interaction contract', () => {
  it('marks itself so the board click-outside handler can spare it', () => {
    const { container } = render(
      <FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />,
      { wrapper }
    )
    expect(container.querySelector('[data-panel="camper-details"]')).toBeInTheDocument()
  })

  it('lays a click-outside catcher over the page', () => {
    const { container } = render(
      <FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />,
      { wrapper }
    )
    expect(container.querySelector('.pointer-events-none.fixed.inset-0')).toBeInTheDocument()
  })

  it('keeps the click-outside catcher pass-through by default, so board cards stay reachable underneath it', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-none')
    expect(screen.getByTestId('panel-backdrop')).not.toHaveClass('pointer-events-auto')
  })

  it('makes the click-outside catcher interactive when backdropInteractive is set (kindred#2650 follow-up)', () => {
    // `WeekendRosterPage`'s attribution-chip call site opts in: it has no
    // board underneath to pass clicks through to (only the `CabinWeekendModal`
    // that spawned this panel), so the backdrop must catch a genuine outside
    // click itself rather than leak it to the modal's own backdrop.
    render(
      <FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} backdropInteractive />,
      { wrapper }
    )
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-auto')
    expect(screen.getByTestId('panel-backdrop')).not.toHaveClass('pointer-events-none')
  })

  it('closes on the close button', async () => {
    const onClose = vi.fn()
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={onClose} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: /close panel/i }))
    // The slide-out animation runs first; jsdom fires animationend only when
    // driven, so the close is requested rather than immediate.
    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })

  it('runs the exit animation when the parent requests a close', () => {
    render(
      <FamilyDetailsPanel party={party()} year={2026} requestClose={true} onClose={vi.fn()} />,
      { wrapper }
    )
    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })

  it('calls onClose when the exit animation ends, but not the entrance animation', () => {
    // Break `handleAnimationEnd` and the panel goes on `animate-slide-out-right`
    // forever — the class-flip alone (the two tests above) does not catch that,
    // since `onClose` is never asserted. This is the one test in the file that
    // actually pins the close all the way through.
    const onClose = vi.fn()
    const { rerender } = render(
      <FamilyDetailsPanel party={party()} year={2026} onClose={onClose} />,
      { wrapper }
    )

    // Entering: the same handler is attached, but `exiting` is false and the
    // guard must swallow it.
    fireAnimationEnd(screen.getByTestId('family-details-panel'))
    expect(onClose).not.toHaveBeenCalled()

    // Same route as 'runs the exit animation when the parent requests a
    // close': `requestClose` flips `exiting` true and the class to
    // `animate-slide-out-right`.
    rerender(
      <FamilyDetailsPanel party={party()} year={2026} requestClose={true} onClose={onClose} />
    )
    fireAnimationEnd(screen.getByTestId('family-details-panel'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('lets a family selected mid-close arrive open, not mid-exit', async () => {
    // The board and map stopped keying this panel per party, so it updates in
    // place instead of remounting (`LodgingBoard.test.tsx`, "does not remount
    // the panel when a second family is opened"). `isClosing` is the one thing
    // that remount used to reset for free: close the Johnsons, click the
    // Garcias inside the 300ms slide-out, and without a reset the Garcias
    // inherit the Johnsons' exit and the panel closes on them.
    //
    // `requestClose` needs no equivalent — the parent's `openParty` already
    // sets it false. This is only about the panel's own state.
    const onClose = vi.fn()
    const { rerender } = render(
      <FamilyDetailsPanel party={party()} year={2026} onClose={onClose} />,
      { wrapper }
    )

    await userEvent.click(screen.getByRole('button', { name: /close panel/i }))
    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')

    rerender(
      <FamilyDetailsPanel
        party={party({ household_cm_id: 102, display_name: 'Garcia' })}
        year={2026}
        onClose={onClose}
      />
    )

    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-in-right')
    // The animation started before the switch still ends; it must not be read
    // as this family's exit.
    fireAnimationEnd(screen.getByTestId('family-details-panel'))
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('FamilyDetailsPanel — the headcount agrees with the printed adult/child list (kindred#2152)', () => {
  /*
   * `party.party_size` became a BED count under kindred#1925/#2046: the
   * server drops blank/placeholder adult slots from it AND discounts a child
   * under 18 months at session start, so it can legitimately disagree with
   * the names this panel actually prints in the Party section below. The
   * panel's own headcount must agree with ITS list, not the raw report --
   * that's the same fix FamilyCard's badge got, applied to the third copy.
   */
  it('counts the printed adults and children rather than reading party_size', () => {
    render(<FamilyDetailsPanel party={party({ party_size: 0 })} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })
    expect(folds()).toContain('Family3')
  })

  it('shows the printed headcount even when the reported bed count is lower (the infant-discount case)', () => {
    // party_size: 2 is the bed count kindred#2046 would report for this
    // fixture's 2 adults + 1 child if the child were an infant -- the panel
    // must still show 3, agreeing with the 2 adults + 1 child list beneath
    // it, not the server's bed figure.
    render(<FamilyDetailsPanel party={party({ party_size: 2 })} year={2026} onClose={vi.fn()} />, {
      wrapper,
    })
    expect(folds()).toContain('Family3')
  })

  it('does not count a placeholder adult slot', () => {
    render(
      <FamilyDetailsPanel
        party={party({
          party_size: 0,
          adults: [
            { adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' },
            { adult_number: 2, display_name: 'NA', relationship: '' },
          ],
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(folds()).toContain('Family2')
    expect(headFacts()).toBe('1 adult•1 child')
  })

  it('marks a child under two, and does not mark one whose age merely rounds to 2', () => {
    const p = party({
      children: [
        {
          person_cm_id: 1000001,
          display_name: 'Riley Sam',
          last_name: 'Sam',
          age: 1.05,
          grade: null,
          is_under_two: true,
          session_cm_ids: [],
        },
        {
          person_cm_id: 1000002,
          display_name: 'Olivia Chen',
          last_name: 'Chen',
          age: 2.01,
          grade: null,
          is_under_two: false,
          session_cm_ids: [],
        },
      ],
    })
    render(<FamilyDetailsPanel party={p} year={2026} onClose={vi.fn()} />, { wrapper })

    expect(screen.getByTestId('under-two-1000001')).toBeInTheDocument()
    expect(screen.queryByTestId('under-two-1000002')).not.toBeInTheDocument()
  })
})

/**
 * kindred#2073. The household journey is the family-camp sibling of the
 * camper journey, and the panel is where a household is looked at one at a
 * time — the same grain argument that lets `HousingNeedDetails` fetch on
 * mount here and never on a roster row.
 */
describe('the household journey', () => {
  it('renders the year-over-year record for a household', () => {
    journeyResult.value = {
      data: {
        household_cm_id: 101,
        years: [
          {
            year: 2025,
            housing: 'placed',
            cabin_name: 'Cedar Lodge - Room 2',
            adults: [],
            children: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    }

    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

    expect(screen.getByTestId('household-journey')).toBeInTheDocument()
    expect(screen.getByText('Cedar Lodge - Room 2')).toBeInTheDocument()
  })

  it('looks the journey up by the household CampMinder id', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

    expect(journeyCalls).toContain(101)
  })

  it('never fetches one for an adult weekend guest, who has no household', () => {
    render(
      <FamilyDetailsPanel
        party={party({ grain: 'person', household_cm_id: 0, person_cm_id: 5001 })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )

    expect(screen.queryByTestId('household-journey')).not.toBeInTheDocument()
    expect(journeyCalls).toEqual([null])
  })
})

describe('adult weekend guest journey', () => {
  const guest = () =>
    party({ grain: 'person', household_cm_id: 0, person_cm_id: 5001, display_name: 'Emma Johnson' })

  it("shows the adult's own journey, and its count line in the strip", () => {
    render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByTestId('person-journey')).toBeInTheDocument()
    expect(screen.getByText('River F')).toBeInTheDocument()
    expect(within(strip()).getByText('5 adult weekends')).toBeInTheDocument()
    expect(personJourneyCalls).toContainEqual([5001, 2026])
  })

  // Owner ruling 2026-09-22 (late): every sidebar shows the journey the same
  // compact way as the summer board's modal — a family weekend by its bare
  // title, no subtitle. Only the full camper page keeps the subtitle.
  it('shows a family weekend by its bare title — the compact journey, no subtitle', () => {
    const loaded = personJourney.value
    personJourney.value = {
      ...loaded,
      history: [
        {
          year: 2024,
          sessionName: 'Family Camp 8: Sprouts Weekend w/ Cityside JCC (w/ kids 10 and under)',
          sessionType: 'family',
          bunkName: 'Cedar Lodge',
        },
      ],
    }
    try {
      render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
      const card = screen.getByTestId('person-journey')
      expect(within(card).getByText('Family Camp 8')).toBeInTheDocument()
      expect(within(card).queryByText('Sprouts')).toBeNull()
      expect(within(card).queryByText('Family')).toBeNull()
    } finally {
      personJourney.value = loaded
    }
  })

  it('passes the journey loading state through — no "First year at camp!" while it loads', () => {
    const loaded = personJourney.value
    personJourney.value = {
      ...loaded,
      history: [],
      counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
      isLoading: true,
    }
    try {
      render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
      const card = screen.getByTestId('person-journey')
      expect(within(card).getByText('Loading...')).toBeInTheDocument()
      expect(within(card).queryByText(/first year at camp/i)).toBeNull()
      expect(within(strip()).getByText('2 family weekends').parentElement).toHaveClass('invisible')
    } finally {
      personJourney.value = loaded
    }
  })

  // CR #1 (kindred#2753): `error` now threads through AdultJourneySection the
  // same way `isLoading` already does, so the weekend sidebar gets the same
  // fix as the camper record — a failed feed reads as "couldn't load", not
  // "first year here".
  it('passes the journey error through — a muted error line, not "First year at camp!"', () => {
    const loaded = personJourney.value
    personJourney.value = {
      ...loaded,
      history: [],
      counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
      isLoading: false,
      error: new Error('boom'),
    }
    try {
      render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
      const card = screen.getByTestId('person-journey')
      expect(within(card).getByText("Couldn't load past years")).toBeInTheDocument()
      expect(within(card).queryByText(/first year at camp/i)).toBeNull()
    } finally {
      personJourney.value = loaded
    }
  })

  it('never renders a person journey for a household', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.queryByTestId('person-journey')).not.toBeInTheDocument()
    expect(personJourneyCalls).toEqual([])
  })

  it("links to the adult's camper record for the board's year, in a new tab (kindred#2329)", () => {
    render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
    const link = screen.getByRole('link', { name: 'Full Details' })
    expect(link).toHaveAttribute('href', '/camper/5001?year=2026')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('says a lone adult CampMinder no longer returns is not in CampMinder, with no link there', () => {
    const retired = { ...guest(), guest: { retired_at: '2026-11-03 08:00:00.000Z' } }
    render(<FamilyDetailsPanel party={retired} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.getByText('Not in CampMinder')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /CampMinder/ })).toBeNull()
  })

  it("does not link a household's name", () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.queryByRole('link', { name: /Johnson/ })).toBeNull()
  })
})

/**
 * kindred#2073 made this panel the first one in the repo to HOST a `ui/Modal`,
 * and that is a new interaction, not just a new component.
 *
 * Both the panel and `ui/Modal` register their Escape handler on `document`,
 * so neither can stand the other down by propagation — the modal's `onClose`
 * and the panel's own would both run on a single press, and the family the
 * staff member was reading would disappear behind the dialog they were only
 * trying to dismiss. The panel yields while a modal is open.
 */
describe('Escape with a dialog open on top', () => {
  function openTheMembersModal() {
    journeyResult.value = {
      data: {
        household_cm_id: 101,
        years: [
          {
            year: 2025,
            housing: 'placed',
            cabin_name: 'Cedar Lodge - Room 2',
            adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
            children: [
              {
                person_cm_id: 9001,
                display_name: 'Noah Johnson',
                last_name: 'Johnson',
                age: 8,
                grade: 3,
              },
            ],
          },
        ],
      },
      isLoading: false,
      error: null,
    }

    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })
    fireEvent.click(screen.getByRole('button', { name: 'See members for 2025' }))
    expect(screen.getByTestId('modal-content')).toBeInTheDocument()
  }

  it('dismisses the modal without also dismissing the panel', () => {
    openTheMembersModal()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByTestId('modal-content')).not.toBeInTheDocument()
    // `animate-slide-out-right` is the panel committing to its exit; the
    // `onClose` prop only fires once that animation ends, so asserting on the
    // prop alone would pass while the panel visibly slid away.
    const panel = screen.getByTestId('family-details-panel')
    expect(panel).not.toHaveClass('animate-slide-out-right')
    expect(panel).toHaveClass('animate-slide-in-right')
  })

  it('still closes the panel on Escape once the modal is gone', () => {
    openTheMembersModal()

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })
})

/**
 * kindred#2650 opens this panel the OTHER direction from the describe block
 * above: instead of the panel hosting a `ui/Modal`, `CabinWeekendModal` (a
 * `ui/Modal`) can now open THIS panel on top of ITSELF, from a family-name
 * click inside `SessionAttributionRow`. `hasOpenModal()` alone cannot answer
 * "am I on top" for this direction — it only ever answered "is anything open
 * at all", which is why the panel must participate in `ui/modalStack`'s own
 * token stack (`acquireOverlayToken`/`isTopOverlay`), exactly as `ui/Modal`
 * itself does, rather than special-casing one direction and not the other.
 */
describe('Escape when opened ON TOP of an existing overlay (kindred#2650)', () => {
  it('closes on the FIRST Escape when opened on top of an overlay that was already there', () => {
    // The panel opened AFTER `outerToken`, so it is the one visually on top
    // (`CabinWeekendModal` opened first, this panel opened from a click
    // inside it) — Escape has to reach IT first, not the overlay underneath.
    const outerToken = acquireOverlayToken()
    try {
      render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

      fireEvent.keyDown(document, { key: 'Escape' })

      const panel = screen.getByTestId('family-details-panel')
      expect(panel).toHaveClass('animate-slide-out-right')
    } finally {
      releaseOverlayToken(outerToken)
    }
  })

  it('takes over the top of the stack from an overlay opened BEFORE it, so that overlay stands down too', () => {
    // The scenario this whole describe block exists for: `CabinWeekendModal`
    // (a `ui/Modal`) acquires its token, opens, and THEN this panel opens on
    // top of it — the reverse of "hosting a modal" above. Unless the panel
    // acquires its OWN token here, `outerToken` stays topmost, and
    // `CabinWeekendModal`'s own `isTopOverlay(outerToken)` check (see
    // `ui/Modal.tsx`) would still say yes — closing the MODAL on the very
    // first Escape while this panel, still visually on top, stays open.
    // Asserted directly against the stack rather than through CSS classes,
    // since `ui/Modal` itself is not rendered here.
    const outerToken = acquireOverlayToken()
    try {
      render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

      expect(isTopOverlay(outerToken)).toBe(false)
    } finally {
      releaseOverlayToken(outerToken)
    }
  })

  it('closes on Escape once it is itself the topmost overlay', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })
})

/**
 * kindred#2650 follow-up. This panel's OWN `[data-testid="panel-backdrop"]`
 * click handler had the exact same gap Escape used to have (fixed above): it
 * called `handleClose` unconditionally, with no `isTopOverlay` check, so a
 * click that reached it while a modal sat on top of this panel would close
 * BOTH.
 *
 * ⚠️ These tests below run WITHOUT `backdropInteractive`, i.e. this
 * backdrop's DEFAULT, `pointer-events-none` shape — the one every call site
 * but `WeekendRosterPage`'s uses. In a real browser at THAT default this
 * backdrop cannot physically receive a click at all (deliberately: it lets a
 * click pass through to a board row underneath and switch families directly,
 * the same contract `CamperDetailsPanel`'s identical backdrop has).
 * `fireEvent.click` below dispatches directly at the node regardless of that
 * CSS, which is how this suite reaches it at all — jsdom does not enforce
 * `pointer-events` (confirmed against real Chromium: a real click never
 * reaches this element at the default). This gate is defence-in-depth for
 * that common case — construction, not the accident the panel's own
 * pointer-events happened to hide it behind.
 *
 * `WeekendRosterPage`'s call site is the one exception: it sets
 * `backdropInteractive`, making this SAME gate the real, load-bearing
 * click-outside mechanism there (the panel is portaled outside `#root`'s
 * `inert` subtree and its backdrop genuinely catches the click — see
 * `WeekendRosterPage.test.tsx`'s "closes only the panel on a click outside
 * both" for that end-to-end path, and `backdropInteractive`'s own prop doc
 * on `FamilyDetailsPanelProps` for the full mechanism).
 */
describe('backdrop-click ownership when opened ON TOP of an existing overlay (kindred#2650)', () => {
  it('does not close on its own backdrop click while a modal is on top of it', () => {
    // The panel must mount FIRST and acquire ITS token before the modal
    // opens on top of it — the "see members" direction (`Escape with a
    // dialog open on top` above), not the "opened ON TOP of an existing
    // overlay" direction (below). Acquiring a token before render would
    // make the PANEL topmost instead, which is a different test.
    const onClose = vi.fn()
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={onClose} />, { wrapper })
    const topToken = acquireOverlayToken()
    try {
      fireEvent.click(screen.getByTestId('panel-backdrop'))

      const panel = screen.getByTestId('family-details-panel')
      expect(panel).not.toHaveClass('animate-slide-out-right')
      expect(panel).toHaveClass('animate-slide-in-right')
    } finally {
      releaseOverlayToken(topToken)
    }
  })

  it('closes on its own backdrop click once it is itself the topmost overlay', () => {
    render(<FamilyDetailsPanel party={party()} year={2026} onClose={vi.fn()} />, { wrapper })

    fireEvent.click(screen.getByTestId('panel-backdrop'))

    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })
})

describe('request + needs sections — render-identical golden (kindred#2759 extract)', () => {
  it('household', async () => {
    render(
      <FamilyDetailsPanel
        party={party({
          share: { preference: 'yes_share', proximity: ['with'], wants_with_named: true },
          flags: { needs_power: true, needs_accommodation: true },
        })}
        year={2026}
        onClose={() => {}}
      />,
      { wrapper }
    )
    await expect(screen.getByTestId('family-details-panel').innerHTML).toMatchFileSnapshot(
      './__golden__/family-details-panel.household.golden.txt'
    )
  })

  it('adult guest (person grain)', async () => {
    render(
      <FamilyDetailsPanel
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 1000004,
          display_name: 'Olivia Chen',
          flags: { needs_private_bathroom: true },
        })}
        year={2026}
        onClose={() => {}}
      />,
      { wrapper }
    )
    await expect(screen.getByTestId('family-details-panel').innerHTML).toMatchFileSnapshot(
      './__golden__/family-details-panel.person.golden.txt'
    )
  })
})

describe('FamilyDetailsPanel — an adult guest’s sections (kindred#2759)', () => {
  const guest = () =>
    party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 1000004,
      display_name: 'Olivia Chen',
      children: [],
      bunking_request: { state: 'request', current_text: 'Emma Johnson' },
    })

  it('is the guest panel on an adult weekend, Jotform before housing needs (kindred#2754)', () => {
    const party = { ...guest(), flags: { needs_power: true } }
    render(<FamilyDetailsPanel party={party} year={2026} sessionType="adult" onClose={vi.fn()} />, {
      wrapper,
    })
    const text = screen.getByTestId('guest-details-panel').textContent
    expect(text.indexOf('Bunking request (Jotform)')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('Bunking request (Jotform)')).toBeLessThan(text.indexOf('Housing needs'))
    expect(text).not.toContain('Share request')
    expect(screen.queryByTestId('family-details-panel')).toBeNull()
  })

  // A lone Adult Reg adult is person-grain too, on a Family Camp board: the weekend's type decides.
  it('stays the Family Camp panel for one person on a Family Camp weekend', () => {
    render(
      <FamilyDetailsPanel party={guest()} year={2026} sessionType="family" onClose={vi.fn()} />,
      { wrapper }
    )
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
    expect(screen.queryByTestId('guest-details-panel')).toBeNull()
  })

  it('keeps the family sections without the weekend type', () => {
    render(<FamilyDetailsPanel party={guest()} year={2026} onClose={vi.fn()} />, { wrapper })
    expect(screen.queryByRole('heading', { name: 'Bunking request (Jotform)' })).toBeNull()
  })
})

describe('FamilyDetailsPanel — pixel identity without a note slot (board notes)', () => {
  it('renders exactly what main renders', () => {
    const { baseElement } = render(
      <FamilyDetailsPanel party={party()} unit={unit()} year={2026} onClose={vi.fn()} />,
      { wrapper }
    )
    // `normalizeIds` lives only in `FamilyCard.notes.test.tsx`,
    // unexported, and is NOT imported here: importing any symbol from a
    // `*.test.tsx` file executes that file's top-level `describe`/`vi.mock`
    // calls as a side effect of module resolution, which re-registered
    // FamilyCard's whole suite (and its `usePermissions` mock) inside THIS
    // file's run and broke an unrelated admin-gated test (verified by hand
    // before writing this). No shared, non-test helper exports it either.
    // Confirmed empirically that this panel's default render contains no
    // React `useId`-style token (`«r0»`/`:r0:`) for `normalizeIds` to strip,
    // so snapshotting the raw markup is safe here.
    expect(baseElement.innerHTML).toMatchSnapshot()
  })
})

describe('FamilyDetailsPanel — the Note section comes first (board notes)', () => {
  function bodyOf(): Element | null | undefined {
    return screen.getByText('Share request').closest('section')?.parentElement
  }

  it('renders the slot as the body’s first child, before everything else', () => {
    render(
      <FamilyDetailsPanel
        party={party()}
        unit={unit()}
        year={2026}
        onClose={vi.fn()}
        notesSlot={<section data-testid="notes-slot" />}
      />,
      { wrapper }
    )
    expect(bodyOf()?.firstElementChild).toBe(screen.getByTestId('notes-slot'))
  })

  it('shows no Note section at all while the family has no note', () => {
    // REGRESSION PIN: this passes before the `notesSlot` prop exists too --
    // an unwired panel shows no note section either. It is written now
    // alongside the others so the whole describe block is asserted together.
    render(
      <NotesScopeFixture value={scopeValue()}>
        <FamilyDetailsPanel
          party={party()}
          unit={unit()}
          year={2026}
          onClose={vi.fn()}
          notesSlot={<SubjectNotesSection subject={HOUSEHOLD} label="Johnson" />}
        />
      </NotesScopeFixture>,
      { wrapper }
    )
    expect(document.querySelector('[data-notes-section]')).toBeNull()
    expect(bodyOf()?.firstElementChild?.textContent).toMatch(/^Cabin doesn't fit/)
  })

  it('shows the note first once there is one', () => {
    render(
      <NotesScopeFixture value={scopeValue([noteRow(HOUSEHOLD, 'Grandma comes Saturday.')])}>
        <FamilyDetailsPanel
          party={party()}
          unit={unit()}
          year={2026}
          onClose={vi.fn()}
          notesSlot={<SubjectNotesSection subject={HOUSEHOLD} label="Johnson" />}
        />
      </NotesScopeFixture>,
      { wrapper }
    )
    expect(bodyOf()?.firstElementChild).toHaveAttribute('data-notes-section')
    expect(screen.getByText('Grandma comes Saturday.')).toBeInTheDocument()
  })
})

describe('FamilyDetailsPanel — Adult Reg adults on a Family Camp board (OD-52)', () => {
  const W = 'Family Camp 2'
  const notAsked = {
    preference: 'unknown' as const,
    proximity: [],
    request_text: '',
    eligibility: 'not_asked' as const,
  }
  const joinedFamily = () =>
    party({
      household_cm_id: 2001,
      display_name: 'Chen',
      adults: [
        { adult_number: 1, display_name: 'Emma Chen', relationship: 'Mother' },
        { adult_number: 2, display_name: 'Samuel Chen', relationship: 'Father' },
        { adult_number: 3, display_name: 'Liam Chen', age: 68, adult_reg: true },
      ],
      children: [
        { person_cm_id: 9101, display_name: 'Olivia Chen', last_name: 'Chen', age: 8, grade: 3 },
        { person_cm_id: 9102, display_name: 'Riley Chen', last_name: 'Chen', age: 11, grade: 6 },
      ],
      party_size: 5,
      unit_code: 'cabin-4',
      unit_name: 'Cabin 4',
    })
  const ownPerson = (overrides: Partial<RosterPartyRow> = {}) =>
    party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 7001,
      display_name: 'Riley Johnson',
      adults: [{ adult_number: 1, display_name: 'Riley Johnson', age: 52, adult_reg: true }],
      children: [],
      party_size: 1,
      adult_reg: true,
      unit_code: '',
      unit_name: '',
      share: notAsked,
      flags: {},
      ...overrides,
    })
  const ownHousehold = () =>
    party({
      household_cm_id: 3001,
      display_name: 'Emma · Samuel Garcia',
      adults: [
        { adult_number: 1, display_name: 'Emma Garcia', age: 64, adult_reg: true },
        { adult_number: 2, display_name: 'Samuel Garcia', age: 66, adult_reg: true },
      ],
      children: [],
      party_size: 2,
      adult_reg: true,
      unit_code: 'lodge-2',
      unit_name: 'Lodge Room 2',
      share: notAsked,
      flags: {},
    })
  function show(p: RosterPartyRow) {
    return render(
      <FamilyDetailsPanel
        party={p}
        year={2027}
        sessionType="family"
        weekendName={W}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
  }
  const tags = () => screen.getAllByTestId('party-session-tag').map((el) => el.textContent)

  // Owner ruling 2026-12-08: an Adult Reg adult is the same as anyone else on
  // the board. The panel names their session on the right and marks them with
  // the paper-page icon, and explains nothing more: no "How ... is on this
  // card" section, no highlighted row, no single-parent hint.
  const marks = () => screen.queryAllByTestId('adult-reg-mark')
  const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement

  it('labels each member of a family with a joined adult by session', () => {
    show(joinedFamily())
    expect(tags()).toEqual([W, W, 'Adult Reg: Family Camp 2', W, W])
    expect(within(rowOf('Liam Chen · 68')).getByTestId('party-session-tag')).toHaveTextContent(
      'Adult Reg: Family Camp 2'
    )
  })

  it('marks the joined adult with the Adult Reg icon, and nobody else', () => {
    show(joinedFamily())
    expect(marks()).toHaveLength(1)
    expect(within(rowOf('Liam Chen · 68')).getByTestId('adult-reg-mark')).toBeInTheDocument()
    expect(within(rowOf('Emma Chen')).queryByTestId('adult-reg-mark')).toBeNull()
  })

  it('draws the Adult Reg row and its session like every other row, with no highlight', () => {
    show(joinedFamily())
    const arRow = rowOf('Liam Chen · 68')
    expect(arRow.className).toBe(rowOf('Emma Chen').className)
    const arTag = within(arRow).getByTestId('party-session-tag')
    expect(arTag.className).toBe(
      within(rowOf('Emma Chen')).getByTestId('party-session-tag').className
    )
  })

  it('explains nothing about how a joined adult is on the card', () => {
    show(joinedFamily())
    expect(screen.queryByRole('heading', { name: /^How / })).toBeNull()
    expect(screen.queryByText('Joined by household')).toBeNull()
    expect(screen.queryByText('Takes a bed here')).toBeNull()
    expect(screen.queryByText('If the household changes')).toBeNull()
    expect(screen.queryByText(/counted separately/)).toBeNull()
  })

  it('adds no single-parent hint when a joined adult makes two adults', () => {
    show(
      party({
        adults: [
          { adult_number: 1, display_name: 'Riley Sam', relationship: 'Mother' },
          { adult_number: 2, display_name: 'Samuel Sam', age: 71, adult_reg: true },
        ],
      })
    )
    expect(screen.queryByText(/single-parent mark/)).toBeNull()
  })

  // One adult needs no list of who is coming: the head says it all (owner, 2026-12-23).
  it('puts a lone adult’s age and form in the head, with no list and no explanation', () => {
    show(ownPerson())
    expect(headFacts()).toBe('52•Adult Reg: Family Camp 2')
    expect(screen.queryByText('Adult weekend guest')).not.toBeInTheDocument()
    expect(screen.queryByTestId('family-panel-adults')).toBeNull()
    expect(folds()).toEqual(['Camp Journey1'])
    expect(screen.queryByRole('heading', { name: /^How / })).toBeNull()
    expect(screen.queryByText('Not placed yet')).toBeNull()
  })

  it('marks both adults of an adults-only household and explains nothing', () => {
    show(ownHousehold())
    expect(headFacts()).toBe('2 adults•Adult Reg: Family Camp 2')
    expect(folds()[0]).toBe('Adults2')
    expect(tags()).toEqual(['Adult Reg: Family Camp 2', 'Adult Reg: Family Camp 2'])
    expect(marks()).toHaveLength(2)
    expect(screen.queryByRole('heading', { name: /^How / })).toBeNull()
    expect(screen.queryByText('Placed in Lodge Room 2')).toBeNull()
  })

  it('asks no share question of an own card, and still shows its needs', () => {
    show({ ...ownHousehold(), flags: { needs_power: true } })
    expect(folds()).not.toContain('Share request')
    expect(folds()).toContain('Housing needs')
  })

  it('leaves a family with no Adult Reg adult exactly as it was', () => {
    show(party())
    expect(screen.queryAllByTestId('party-session-tag')).toHaveLength(0)
    expect(screen.queryAllByTestId('adult-reg-mark')).toHaveLength(0)
  })
})

/**
 * kindred#3648: a card made up only of two or more Adult Reg adults gets one
 * history box per adult. Every other household keeps its one household box —
 * a family must never split into one box per person.
 */
describe('history on a shared Adult Reg card', () => {
  type Adult = NonNullable<RosterPartyRow['adults']>[number]
  const adult = (number: number, name: string, overrides: Partial<Adult> = {}): Adult => ({
    adult_number: number,
    display_name: name,
    adult_reg: true,
    person_cm_id: 7000 + number,
    ...overrides,
  })
  const couple = (overrides: Partial<RosterPartyRow> = {}): RosterPartyRow =>
    party({
      adult_reg: true,
      display_name: 'Emma · Samuel Garcia',
      family_name: '',
      adults: [adult(1, 'Emma Garcia'), adult(2, 'Samuel Garcia')],
      children: [],
      ...overrides,
    })
  const open = (row: RosterPartyRow) =>
    render(<FamilyDetailsPanel party={row} year={2026} onClose={() => {}} />, { wrapper })

  const expectOneHouseholdBox = () => {
    expect(screen.getAllByTestId('household-journey')).toHaveLength(1)
    expect(screen.queryByTestId('person-journey')).not.toBeInTheDocument()
    expect(personJourneyCalls).toEqual([])
  }

  it('gives each adult their own box, headed with their name, in Party order', () => {
    open(couple())
    const boxes = screen.getAllByTestId('person-journey')
    expect(boxes).toHaveLength(2)
    expect(within(boxes[0]!).getByText("Emma Garcia's journey")).toBeInTheDocument()
    expect(within(boxes[1]!).getByText("Samuel Garcia's journey")).toBeInTheDocument()
    expect(screen.queryByText('Camp Journey')).not.toBeInTheDocument()
    expect(personJourneyCalls).toContainEqual([7001, 2026])
    expect(personJourneyCalls).toContainEqual([7002, 2026])
  })

  // Owner, 2026-12-22 (second look): the boxes keep "See members", so the
  // household record is read once for the card -- but its box is not drawn.
  it('replaces the household box, and reads the household history once', () => {
    open(couple())
    expect(screen.queryByTestId('household-journey')).not.toBeInTheDocument()
    expect(journeyCalls).toEqual([101])
  })

  describe('See members in each adult’s box', () => {
    const past = (year: number, overrides: Partial<HistoricalRecord> = {}): HistoricalRecord => ({
      year,
      sessionName: 'Family Camp 2',
      sessionType: 'family',
      bunkName: 'Cabin 4',
      startDate: `${String(year)}-06-21 07:00:00.000Z`,
      ...overrides,
    })
    const journey = (history: HistoricalRecord[]) => ({
      ...personJourney.value,
      history,
    })
    const householdYear = (year: number, childName = 'Ava Garcia') => ({
      year,
      housing: 'placed',
      cabin_name: 'Cabin 4',
      sessions: [
        {
          session_cm_id: 9,
          name: 'Family Camp 2',
          start_date: `${String(year)}-06-21 07:00:00.000Z`,
        },
      ],
      adults: [],
      children: childName === '' ? [] : [{ person_cm_id: 1, display_name: childName }],
    })
    const household = (...years: Array<ReturnType<typeof householdYear>>) => {
      journeyResult.value = {
        data: { household_cm_id: 101, family_name: 'The Garcia Family', years },
        isLoading: false,
        error: null,
      }
    }
    const boxes = () => screen.getAllByTestId('person-journey')
    const links = (box: HTMLElement) =>
      within(box)
        .queryAllByRole('button', { name: /^See members for / })
        .map((button) => button.getAttribute('aria-label'))

    it('links each past Family Camp year, and opens that year’s members', async () => {
      household(householdYear(2024), householdYear(2022, 'Riley Garcia'))
      personHistories.set(7001, journey([past(2024), past(2022)]))
      personHistories.set(7002, journey([past(2024), past(2022)]))
      open(couple())
      for (const box of boxes()) {
        expect(links(box)).toEqual(['See members for 2024', 'See members for 2022'])
        // Under the cabin's name, not pushed to the box's right edge (owner, 2026-12-23).
        const link = within(box).getByRole('button', { name: 'See members for 2024' })
        expect(link.className.split(/\s+/)).not.toContain('ml-auto')
        expect(link.className.split(/\s+/)).toContain('-ml-1.5')
      }
      await userEvent.click(
        within(boxes()[1]!).getByRole('button', { name: 'See members for 2022' })
      )
      const modal = screen.getByRole('dialog', { name: 'The Garcia Family' })
      expect(within(modal).getByText('Riley Garcia')).toBeInTheDocument()
      expect(within(modal).queryByText('Ava Garcia')).not.toBeInTheDocument()
    })

    it('gives an adult who was not there no row and no link', () => {
      household(householdYear(2024))
      personHistories.set(7001, journey([past(2024)]))
      personHistories.set(7002, journey([]))
      open(couple())
      expect(links(boxes()[0]!)).toEqual(['See members for 2024'])
      expect(links(boxes()[1]!)).toEqual([])
    })

    it('links Family Camp rows only, and only past years that were attended', () => {
      household(householdYear(2026), householdYear(2024), householdYear(2023), householdYear(2021))
      const rows = journey([
        past(2026),
        past(2024, { sessionName: "Women's Weekend", sessionType: 'adult' }),
        past(2024, { sessionName: 'Session 2', sessionType: 'main' }),
        past(2023, { sessionType: 'teen' }),
        { ...past(2021), attendeeStatus: 'cancelled' },
      ])
      personHistories.set(7001, rows)
      personHistories.set(7002, rows)
      open(couple())
      expect(links(boxes()[0]!)).toEqual([])
    })

    it('links a year once, however many weekends the adult had in it', () => {
      household(householdYear(2024))
      personHistories.set(
        7001,
        journey([past(2024), past(2024, { sessionName: 'Family Camp 3', startDate: '2024-09-01' })])
      )
      open(couple())
      expect(links(boxes()[0]!)).toEqual(['See members for 2024'])
    })

    it('links a past Adult Reg year, which is that year’s Family Camp', () => {
      household(householdYear(2024))
      personHistories.set(
        7001,
        journey([past(2024, { sessionName: 'Adult Reg', sessionType: 'family_adult' })])
      )
      open(couple())
      expect(links(boxes()[0]!)).toEqual(['See members for 2024'])
    })

    // The household's year did not include that weekend, so its members are
    // not who this adult was with.
    it('draws no link for a weekend the household’s year does not hold', () => {
      household(householdYear(2024))
      personHistories.set(7001, journey([past(2024, { startDate: '2024-09-01 07:00:00.000Z' })]))
      open(couple())
      expect(links(boxes()[0]!)).toEqual([])
    })

    it('draws no link for a year with nobody to show', () => {
      household(householdYear(2024, ''))
      personHistories.set(7001, journey([past(2024)]))
      open(couple())
      expect(links(boxes()[0]!)).toEqual([])
    })

    it.each([
      ['is loading', { data: undefined, isLoading: true, error: null }],
      ['fails', { data: undefined, isLoading: false, error: new Error('nope') }],
    ])('still draws the boxes, without links, while the household history %s', (_, result) => {
      journeyResult.value = result
      personHistories.set(7001, journey([past(2024)]))
      open(couple())
      expect(boxes()).toHaveLength(2)
      expect(links(boxes()[0]!)).toEqual([])
    })

    it('adds no link to a lone adult’s box', () => {
      household(householdYear(2024))
      personHistories.set(7001, journey([past(2024)]))
      open(
        party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 7001,
          adult_reg: true,
          display_name: 'Emma Garcia',
          adults: [adult(1, 'Emma Garcia')],
          children: [],
        })
      )
      expect(links(screen.getByTestId('person-journey'))).toEqual([])
    })
  })

  it('keeps the one household box on a couple who came with a child', () => {
    open(couple({ adult_reg: false, children: party().children ?? [] }))
    expectOneHouseholdBox()
  })

  it('keeps the one household box on a family an Adult Reg adult joined', () => {
    open(
      party({
        adults: [
          { adult_number: 1, display_name: 'Emma Johnson' },
          adult(2, 'Samuel Johnson'),
          adult(3, 'Riley Sam'),
        ],
      })
    )
    expectOneHouseholdBox()
  })

  it('keeps the one household box on a household card that is not an Adult Reg card', () => {
    open(couple({ adult_reg: false }))
    expectOneHouseholdBox()
  })

  it('keeps the household box if an adult has no id to look up', () => {
    open(
      couple({ adults: [adult(1, 'Emma Garcia'), adult(2, 'Samuel Garcia', { person_cm_id: 0 })] })
    )
    expectOneHouseholdBox()
  })

  it('leaves a lone Adult Reg adult’s box headed Camp Journey', () => {
    open(
      party({
        grain: 'person',
        household_cm_id: 0,
        person_cm_id: 7001,
        adult_reg: true,
        display_name: 'Emma Garcia',
        adults: [adult(1, 'Emma Garcia')],
        children: [],
      })
    )
    expect(
      within(screen.getByTestId('person-journey')).getByText('Camp Journey')
    ).toBeInTheDocument()
  })
})

describe('FamilyDetailsPanel — the special occasion', () => {
  const draw = (special_occasions: string) =>
    render(
      <FamilyDetailsPanel
        party={party({ share: { special_occasions } })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )

  it('shows the whole answer under the family list, line breaks kept', () => {
    const answer = 'Noah turns 9 on Saturday!\nWe would love to do something small at dinner'
    draw(answer)
    const line = screen.getByTestId('family-panel-occasion')
    expect(line.textContent).toBe(answer)
    expect(line.querySelector('svg')).toHaveClass('lucide-cake', 'h-4', 'w-4')
    expect(line.lastElementChild).toHaveClass('whitespace-pre-wrap', 'break-words')
    // After the children, inside the Family section.
    expect(line.previousElementSibling).toHaveTextContent('Noah Johnson')
  })

  it('says so when they answered yes and no more', () => {
    draw('Yes')
    expect(screen.getByTestId('family-panel-occasion')).toHaveTextContent(
      "Yes, but they didn't say what"
    )
  })

  it('draws nothing when there is no answer', () => {
    draw('')
    expect(screen.queryByTestId('family-panel-occasion')).toBeNull()
  })

  it('still shows it for a lone adult, who has no list for it to sit under', () => {
    render(
      <FamilyDetailsPanel
        party={party({
          grain: 'person',
          household_cm_id: 0,
          person_cm_id: 7001,
          adult_reg: true,
          children: [],
          share: { special_occasions: 'Turning 70' },
        })}
        year={2026}
        onClose={vi.fn()}
      />,
      { wrapper }
    )
    expect(screen.getByTestId('family-panel-occasion')).toHaveTextContent('Turning 70')
  })
})
