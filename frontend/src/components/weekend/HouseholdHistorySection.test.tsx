/**
 * A household's Family Camp years in the side panel (kindred#2073), in the
 * journey section every side panel shares (kindred#2756): one line a season.
 *
 * ★ THE DATA HAS FIVE STATES, NOT TWO, and conflating any pair of them is the
 * defect this file exists to prevent. Measured on the production snapshot
 * 2026-08-09:
 *
 * 1. 2022-2025 carry housing history; many households are placed in two or
 *    more of those four years.
 * 2. 2017-2021 carry family registrations and ZERO cabin assignments,
 *    so a blank there is a gap in the RECORD — "housing unknown", never
 *    "attended, unplaced".
 * 3. Most of 2026 is not placed yet, so a blank there is a genuine to-do — "not yet
 *    placed". Keeping those two strings distinct IS the point.
 * 4. 2020 has family attendee rows and not one enrolled: the season was
 *    cancelled.
 * 5. 2021 has no family attendee rows at all although it has registrations, while
 *    `family_camp_adults` carries rows for its households — so 2021
 *    shows adults and no children, and must not read as a childless family.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router'

import type { HouseholdJourney, HouseholdJourneyRow } from '../../types/lodging'
import { HouseholdHistorySection } from './HouseholdHistorySection'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

// A linked child's name is a `<Link>` (kindred#2329), which throws outside a
// Router context — the modal is closed by default in most of these tests,
// so it wouldn't render, but "see members" tests below open it.
function renderSection(props: Parameters<typeof HouseholdHistorySection>[0]) {
  return render(
    <MemoryRouter>
      <HouseholdHistorySection {...props} />
    </MemoryRouter>
  )
}

const journeyResult = {
  value: { data: undefined, isLoading: false, error: null } as {
    data: HouseholdJourney | undefined
    isLoading: boolean
    error: Error | null
    isRefetchError?: boolean
    refetch?: () => void
  },
}

const useHouseholdJourney = vi.fn(() => journeyResult.value)

vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdJourney: (...args: unknown[]) => useHouseholdJourney(...(args as [])),
}))

beforeEach(() => {
  journeyResult.value = { data: undefined, isLoading: false, error: null }
  useHouseholdJourney.mockClear()
})

function _row(overrides: Partial<HouseholdJourneyRow> = {}): HouseholdJourneyRow {
  return {
    year: 2025,
    housing: 'placed',
    cabin_name: 'Cedar Lodge - Room 2',
    adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
    children: [
      {
        person_cm_id: 1000001,
        display_name: 'Emma Johnson',
        last_name: 'Johnson',
        age: 9,
        grade: 4,
      },
    ],
    ...overrides,
  }
}

function show(years: HouseholdJourneyRow[], currentYear = 2026, familyName = '') {
  journeyResult.value = {
    data: { household_cm_id: 2000001, family_name: familyName, years },
    isLoading: false,
    error: null,
  }
  return renderSection({ householdCmId: 2000001, currentYear })
}

/** The grid's lines, top to bottom. It has no row elements: every cell sits straight in the one grid. */
function lines() {
  const grid = screen.getByTestId('journey-rows')
  const cells = (col: string) => [...grid.querySelectorAll<HTMLElement>(`[data-col="${col}"]`)]
  let year = ''
  return cells('dot').map((_, index) => {
    const shown = cells('year')[index]!.textContent
    if (shown !== '') year = shown
    return {
      /** What the year column prints: blank on a season's second line. */
      shown,
      year: Number(year),
      weekends: cells('session')[index]!.textContent,
      cabin: cells('cabin')[index]!,
      end: cells('badge')[index]!,
    }
  })
}

function lineFor(year: number) {
  const line = lines().find((candidate) => candidate.year === year)
  if (line === undefined) throw new Error(`no line for ${String(year)}`)
  return line
}
const cabinFor = (year: number) => lineFor(year).cabin.textContent
const header = () => screen.getByTestId('household-journey').firstElementChild as HTMLElement

describe('the housing states', () => {
  it('shows the staff-written cabin for a placed year', () => {
    show([_row({ year: 2025, housing: 'placed', cabin_name: 'Cedar Lodge - Room 2' })])
    expect(cabinFor(2025)).toBe('Cedar Lodge - Room 2')
    expect(lineFor(2025).cabin.querySelector('svg.lucide-house')).not.toBeNull()
  })

  it.each([
    // The 2017-2021 gap is a gap in the RECORD: a family who went unhoused is not a thing we can say.
    ['a year that recorded no cabin for ANYBODY', 2019, 'unknown', 'Housing unknown'],
    // A to-do is a to-do only on the season somebody is working.
    ['a blank in the season being worked', 2026, 'not_placed', 'Not yet placed'],
    ['a blank in a PAST year that recorded cabins', 2023, 'not_placed', 'No cabin on file'],
  ] as const)('says of %s (%i), with no house icon', (_, year, housing, words) => {
    show([_row({ year, housing, cabin_name: '' })], 2026)
    expect(cabinFor(year)).toBe(words)
    // The house is for a cabin: beside these words it would say there is one.
    expect(lineFor(year).cabin.querySelector('svg')).toBeNull()
  })

  it('lets a long lodging name wrap instead of clipping it with an ellipsis', () => {
    // kindred#2253. A unit name with a wing or sub-unit suffix loses exactly
    // that suffix to `truncate`'s ellipsis: the half that distinguishes it
    // from a same-building sibling.
    show([_row({ year: 2025, cabin_name: 'Fernwood Lodge - West Wing Room 12B' })])
    const name = screen.getByText('Fernwood Lodge - West Wing Room 12B')
    expect(name).toHaveClass('min-w-0', 'break-words')
    expect(name).not.toHaveClass('truncate')
  })
})

describe('the enrollment states', () => {
  // kindred#2516 DELETED this chip, and deleted the state behind it. A year
  // now reaches the journey only where the household was actually enrolled,
  // so "no enrolled child on file" is not a year the section can be handed —
  // the server does not publish one. The chip could only ever have rendered
  // on a row that no longer exists.
  //
  // What it used to say is now said by the row's ABSENCE, which is how summer
  // has always said it (`fetchCamperJourney` filters `status = "enrolled"`).
  it('never renders a no-enrollment chip, because a non-enrolled year is not published', () => {
    show([_row({ year: 2021, children: [] }), _row({ year: 2025 })])

    expect(lines()).toHaveLength(2)
    expect(screen.queryByText('No enrollment')).not.toBeInTheDocument()
  })

  it('still renders a year whose children are absent, which is now an adult weekend', () => {
    // A year discovered from an ADULT weekend carries no children: the
    // attendee row is the adult's own and never enters the member walk. The
    // row must still render — the household WAS with us — and its adults come
    // from `family_camp_adults` as they always have.
    show([
      _row({
        year: 2026,
        children: [],
        adults: [{ adult_number: 1, display_name: 'Sofia Martinez', relationship: 'Parent' }],
      }),
    ])

    expect(lineFor(2026).shown).toBe('2026')
  })
})

/*
 * kindred#3007 (owner ruling 2026-12-17): the family's name is the server's
 * `family_name`, derived ONCE in `bunking/households/family_name.py`. The
 * section never rebuilds it from the rows' children; it heads the members
 * dialog, and the panel's own head already names the family.
 */
describe('the names', () => {
  it('is headed Family Camp history, with no second family name', () => {
    show([_row({ year: 2025 })], 2026, 'The Garcia & Johnson Family')
    expect(header()).toHaveTextContent(/^Family Camp history/)
    expect(screen.queryByText('The Garcia & Johnson Family')).toBeNull()
  })

  it("heads the members dialog with the server's family name", () => {
    show([_row({ year: 2025 })], 2026, 'The Garcia & Johnson Family')
    fireEvent.click(screen.getByRole('button', { name: 'See members for 2025' }))
    expect(screen.getByRole('dialog', { name: 'The Garcia & Johnson Family' })).toBeInTheDocument()
  })
})

describe('see members', () => {
  it('sits at the end of the season’s one line, never on a line of its own (owner, 2026-12-23)', () => {
    show([_row({ year: 2026 }), _row({ year: 2025 })])
    expect(lines()).toHaveLength(2)
    for (const year of [2026, 2025]) {
      expect(lineFor(year).end).toContainElement(
        screen.getByRole('button', { name: `See members for ${String(year)}` })
      )
      // Straight after the cabin: the same grid row.
      expect(lineFor(year).cabin.nextElementSibling).toBe(lineFor(year).end)
    }
  })

  it('opens THAT year’s party, never an adjacent one', () => {
    show([
      _row({
        year: 2025,
        adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
        children: [
          { person_cm_id: 1, display_name: 'Emma Johnson', last_name: 'Johnson', age: 9, grade: 4 },
        ],
      }),
      _row({
        year: 2023,
        adults: [{ adult_number: 1, display_name: 'Noah Johnson', relationship: 'Parent' }],
        children: [
          { person_cm_id: 2, display_name: 'Liam Johnson', last_name: 'Johnson', age: 6, grade: 1 },
        ],
      }),
    ])

    fireEvent.click(screen.getByRole('button', { name: 'See members for 2023' }))

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Noah Johnson')
    expect(dialog.textContent).toContain('Liam Johnson')
    expect(dialog.textContent).not.toContain('Olivia Johnson')
    expect(dialog.textContent).not.toContain('Emma Johnson')
  })

  it('offers no affordance for a year with nobody on file', () => {
    show([_row({ year: 2020, adults: [], children: [] })])

    expect(screen.queryByRole('button', { name: 'See members for 2020' })).not.toBeInTheDocument()
  })

  it('does not count a blank adult slot toward having members', () => {
    show([
      _row({
        year: 2020,
        adults: [{ adult_number: 1, display_name: 'NA', relationship: '' }],
        children: [],
      }),
    ])

    expect(screen.queryByRole('button', { name: 'See members for 2020' })).not.toBeInTheDocument()
  })
})

describe('the four query states', () => {
  const load = (isLoading: boolean, error: Error | null) => {
    journeyResult.value = { data: undefined, isLoading, error }
    return renderSection({ householdCmId: 2000001, currentYear: 2026 })
  }

  it('says it is loading, and claims no count it has not loaded yet', () => {
    // "0" is a statement of fact: over a spinner it tells a staff member a
    // returning family is a first-timer, on every open of the panel.
    load(true, null)
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    expect(header()).toHaveTextContent(/^Family Camp history$/)
  })

  it('says a failed read in place, never as a family with no history', () => {
    load(false, new Error('boom'))
    expect(screen.getByText("Couldn't load past years")).toBeInTheDocument()
    expect(screen.queryByText('No family camp history on file')).toBeNull()
    expect(header()).toHaveTextContent(/^Family Camp history$/)
  })

  it('keeps the years under one line when only a later refresh fails', () => {
    const refetch = vi.fn()
    journeyResult.value = {
      data: { years: [_row()] },
      isLoading: false,
      error: new Error('boom'),
      isRefetchError: true,
      refetch,
    }
    renderSection({ householdCmId: 2000001, currentYear: 2026 })
    expect(screen.getByText('Cedar Lodge - Room 2')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load past years")).toBeNull()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('counts the seasons, not the lines, once the record is in hand', () => {
    show([
      _row({
        year: 2026,
        sessions: [
          { session_cm_id: 1000001, name: 'Family Camp 1', start_date: '2026-05-22' },
          { session_cm_id: 1000004, name: 'Family Camp 4', start_date: '2026-09-04' },
        ],
        weekend_cabins: [
          { session_cm_id: 1000001, cabin_name: 'Meadow House 1', cabin_name_raw: '' },
          { session_cm_id: 1000004, cabin_name: 'Lake Cabin 1', cabin_name_raw: '' },
        ],
      }),
      _row({ year: 2023 }),
    ])
    expect(lines()).toHaveLength(3)
    expect(header()).toHaveTextContent(/^Family Camp history2$/)
  })

  it('says a family has no history rather than showing an empty rail', () => {
    show([])
    expect(screen.getByText('No family camp history on file')).toBeInTheDocument()
    expect(header()).toHaveTextContent(/^Family Camp history$/)
  })

  it('draws one line per year, newest first', () => {
    show([_row({ year: 2025 }), _row({ year: 2023 }), _row({ year: 2019 })])
    expect(lines().map((line) => line.shown)).toEqual(['2025', '2023', '2019'])
  })

  it('folds and unfolds', async () => {
    show([_row({ year: 2025 })])
    await userEvent.click(header())
    expect(screen.queryByTestId('journey-rows')).toBeNull()
    await userEvent.click(header())
    expect(screen.getByTestId('journey-rows')).toBeInTheDocument()
  })
})

describe('a party with no household', () => {
  it('renders nothing and never fetches', () => {
    const { container } = renderSection({ householdCmId: null, currentYear: 2026 })

    expect(container.textContent).toBe('')
    expect(useHouseholdJourney).toHaveBeenCalledWith(null)
  })
})

/**
 * kindred#2332. A prior year's housing renders in TODAY's language.
 *
 * Owner ruling 2026-08-18: *"the last year housing should use the same
 * language via the alias year over year concept so it appears in current
 * language."* The server does the resolving — `cabin_name` is already the
 * unit's present-day registry name and `cabin_name_raw` is what staff typed
 * that season. What this surface owes is the provenance, and only where the
 * two disagree: well over a third of the rows on the production snapshot. On
 * the rest, showing it would be noise.
 */
describe('the raw staff-written string, as provenance', () => {
  it('offers what staff wrote when it disagrees with the registry name', () => {
    show([
      _row({
        year: 2022,
        housing: 'placed',
        cabin_name: 'Meadow House 1',
        cabin_name_raw: 'Old Meadow 1',
      }),
    ])

    const trigger = within(lineFor(2022).cabin).getByTestId('camp-journey-cabin-provenance')
    expect(trigger.textContent).toContain('Meadow House 1')

    fireEvent.pointerEnter(trigger)

    expect(screen.getByRole('tooltip').textContent).toContain('Old Meadow 1')
  })

  it('leaves nothing pinned open after a click', () => {
    // The affordance is informational: it restates the season's raw string and
    // offers nothing to act on. Pinning it left a bubble covering the rows
    // below after a click that meant nothing, which read as a stuck popover.
    show([
      _row({
        year: 2022,
        housing: 'placed',
        cabin_name: 'Meadow House 1',
        cabin_name_raw: 'Old Meadow 1',
      }),
    ])

    const trigger = within(lineFor(2022).cabin).getByTestId('camp-journey-cabin-provenance')
    fireEvent.pointerEnter(trigger)
    fireEvent.click(trigger)
    fireEvent.pointerOut(trigger, { relatedTarget: document.body })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('says nothing extra when the raw string IS the registry name', () => {
    show([
      _row({
        year: 2025,
        housing: 'placed',
        cabin_name: 'Cedar Lodge 2',
        cabin_name_raw: 'Cedar Lodge 2',
      }),
    ])

    expect(screen.queryByTestId('camp-journey-cabin-provenance')).toBeNull()
    expect(cabinFor(2025)).toBe('Cedar Lodge 2')
  })

  it('says nothing extra on a year with no cabin at all', () => {
    show([_row({ year: 2019, housing: 'unknown', cabin_name: '', cabin_name_raw: '' })])

    expect(screen.queryByTestId('camp-journey-cabin-provenance')).toBeNull()
    expect(cabinFor(2019)).toBe('Housing unknown')
  })

  it('says nothing extra when the server sent no raw string', () => {
    // An older payload, or a client reading a field a regen dropped. The name
    // still renders; only the provenance affordance goes away.
    show([_row({ year: 2023, housing: 'placed', cabin_name: 'Meadow House 1' })])

    expect(screen.queryByTestId('camp-journey-cabin-provenance')).toBeNull()
    expect(cabinFor(2023)).toBe('Meadow House 1')
  })
})

/**
 * WHICH WEEKENDS the household attended in a year (kindred#2393).
 *
 * A journey row is a YEAR, and until now the panel never said which of a
 * season's family weekends the year was. Only about one journey
 * household-year in a hundred is multi-weekend — the denominator being every
 * traced household-year, the union of the three reads the journey issues,
 * over all years with `year > 0`.
 *
 * ⚠️ ONE CABIN, RENDERED ONCE. The year holds exactly one cabin string and
 * repeating it against each weekend is the fan-out that manufactured most of the
 * false multi-family occupancies in the phase-C shareability analysis. The
 * owner's 2026-08-18 ruling also DROPPED the "cabin recorded for the year"
 * note — staff know CampMinder overwrites the source value, and the note
 * would have sat beside the existing "No enrollment" chip saying nearly the
 * same thing.
 */
describe('the weekend line', () => {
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
  const RSC = { session_cm_id: 940000024, name: 'Ready, Set, Camp', start_date: '2025-06-13' }

  const weekendsFor = (year: number) => lineFor(year).weekends

  it('names every weekend the household attended, as plain FCx text', () => {
    show([_row({ year: 2025, sessions: [FC1, FC4] })])

    expect(weekendsFor(2025)).toBe('FC1 · FC4')
  })

  it('prints a named weekend by its ruled short label', () => {
    // The owner assigned each un-numbered weekend a label by hand against the
    // full catalogue (2026-08-18), so "Ready, Set, Camp" reads `RSC`. The
    // guarantee that survives is that nothing is abbreviated by GUESS: a name
    // outside the map prints in full. Initials-by-rule gave both "Spring
    // Family Camp" and "Summer Family Camp" the label `SFC` and read "Fall
    // Family Camp II" back as `FFCI`, on almost a third of single-weekend
    // household-years. See `weekendNames.test.ts` for the season sweep.
    show([_row({ year: 2025, sessions: [RSC] })])

    expect(weekendsFor(2025)).toBe('RSC')
  })

  it('writes out a weekend nobody named beside one staff did', () => {
    show([
      _row({
        year: 2021,
        sessions: [
          { session_cm_id: 1000001, name: '2021 Family Camp 6', start_date: '2021-09-17' },
          { session_cm_id: 1000002, name: 'Family Camp 6', start_date: '2021-09-24' },
        ],
      }),
    ])

    expect(weekendsFor(2021)).toBe('2021 Family Camp 6 · FC6')
  })

  it('never prints a bare CampMinder id when a name has no abbreviation', () => {
    // `weekendSlug` declines to address a digits-only name — the numeric space
    // belongs to CampMinder ids — and `weekendRef` falls back to the id for
    // that. A LABEL must not: `940000013` names nothing a staff member reads.
    show([
      _row({ year: 2025, sessions: [{ session_cm_id: 940000013, name: '2025', start_date: '' }] }),
    ])

    expect(weekendsFor(2025)).toBe('2025')
    expect(screen.getByTestId('journey-rows')).not.toHaveTextContent('940000013')
  })

  it('leaves the weekends blank when none is knowable', () => {
    // 2021 has no family attendee rows although it has registrations, and the
    // pre-kindred#2420 payload shape did not expand the session relation
    // either. Empty is "not knowable", so the line says nothing.
    show([_row({ year: 2021, sessions: [] })])

    expect(weekendsFor(2021)).toBe('')
  })

  it('prints the cabin ONCE for a multi-weekend year, never once per weekend', () => {
    show([
      _row({
        year: 2025,
        housing: 'placed',
        cabin_name: 'Cedar Lodge - Room 2',
        sessions: [FC1, FC4],
      }),
    ])

    expect(lines()).toHaveLength(1)
    expect(cabinFor(2025)).toBe('Cedar Lodge - Room 2')
  })

  it('adds no explanatory note for a year whose cabin belongs to no one weekend', () => {
    // The owner struck it on 2026-08-18. The rule it came from is unchanged —
    // one cabin, rendered once — but the sentence is not on the panel.
    show([
      _row({
        year: 2025,
        housing: 'placed',
        cabin_name: 'Cedar Lodge - Room 2',
        sessions: [FC1, FC4],
        housing_session_cm_id: null,
      }),
    ])

    const text = screen.getByTestId('household-journey').textContent
    expect(text).not.toContain('for the year')
    expect(text).not.toContain('unresolved')
  })
})

describe('per-weekend cabins from the CampMinder layer (kindred#2775)', () => {
  // For 2026 onward the server publishes `weekend_cabins` -- one per enrolled
  // weekend -- when EVERY weekend that year has a live CampMinder-layer row.
  // A season is one line, and one more per further DISTINCT cabin, each with
  // its own FCx weekends. When every weekend shares one cabin it is exactly
  // the single line.
  const FC1 = { session_cm_id: 1000001, name: 'Family Camp 1', start_date: '2026-05-22' }
  const FC4 = { session_cm_id: 1000004, name: 'Family Camp 4', start_date: '2026-09-04' }
  const FC6 = { session_cm_id: 1000006, name: 'Family Camp 6', start_date: '2026-10-02' }

  it('draws one line per distinct cabin, each with its own weekends', () => {
    show([
      _row({
        year: 2026,
        cabin_name: 'Meadow House 1',
        cabin_name_raw: 'Meadow House 1',
        sessions: [FC1, FC4, FC6],
        weekend_cabins: [
          { session_cm_id: FC1.session_cm_id, cabin_name: 'Meadow House 1', cabin_name_raw: '' },
          { session_cm_id: FC4.session_cm_id, cabin_name: 'Lake Cabin 1', cabin_name_raw: '' },
          { session_cm_id: FC6.session_cm_id, cabin_name: 'Meadow House 1', cabin_name_raw: '' },
        ],
      }),
    ])

    expect(lines().map((line) => [line.shown, line.weekends, line.cabin.textContent])).toEqual([
      ['2026', 'FC1 · FC6', 'Meadow House 1'],
      ['', 'FC4', 'Lake Cabin 1'],
    ])
    // The members are the season's, so they are offered once, on its first line.
    expect(screen.getAllByRole('button', { name: 'See members for 2026' })).toHaveLength(1)
    expect(lines()[1]!.end).toBeEmptyDOMElement()
  })

  it('renders identically to today’s single line when every weekend shares one cabin', () => {
    const today = _row({
      year: 2026,
      cabin_name: 'Meadow House 1',
      cabin_name_raw: 'Old Meadow 1',
      sessions: [FC1, FC4],
    })
    const { unmount } = show([today])
    const before = screen.getByTestId('journey-rows').innerHTML
    unmount()

    show([
      {
        ...today,
        weekend_cabins: [
          {
            session_cm_id: FC1.session_cm_id,
            cabin_name: 'Meadow House 1',
            cabin_name_raw: 'Old Meadow 1',
          },
          {
            session_cm_id: FC4.session_cm_id,
            cabin_name: 'Meadow House 1',
            cabin_name_raw: 'Old Meadow 1',
          },
        ],
      },
    ])

    expect(screen.getByTestId('journey-rows').innerHTML).toBe(before)
  })

  it('offers a weekend’s as-typed string on hover only where it differs', () => {
    show([
      _row({
        year: 2026,
        sessions: [FC1, FC4],
        weekend_cabins: [
          {
            session_cm_id: FC1.session_cm_id,
            cabin_name: 'Meadow House 1',
            cabin_name_raw: 'Old Meadow 1',
          },
          { session_cm_id: FC4.session_cm_id, cabin_name: 'Lake Cabin 1', cabin_name_raw: '' },
        ],
      }),
    ])

    const triggers = screen.getAllByTestId('camp-journey-cabin-provenance')
    expect(triggers).toHaveLength(1)
    fireEvent.pointerEnter(triggers[0] as HTMLElement)
    expect(screen.getByRole('tooltip').textContent).toContain('Old Meadow 1')
  })
})

// kindred#2812 (owner rulings 2026-09-24): every journey surface shows the
// current year's enrolled sessions, with or without a cabin yet. The family
// board's history already did — the household journey discovers a year from its
// ENROLLED attendees, current season included — and this pins it.
describe('the current year (kindred#2812)', () => {
  const FC1_2026 = {
    session_cm_id: 900101,
    name: 'Family Camp 1: Memorial Day Weekend',
    start_date: '2026-05-22',
  }
  const FC6_2026 = { session_cm_id: 900106, name: 'Family Camp 6', start_date: '2026-09-18' }

  it('shows the season being worked with its enrolled weekends before anyone is placed', () => {
    show([
      _row({ year: 2026, housing: 'not_placed', cabin_name: '', sessions: [FC1_2026, FC6_2026] }),
      _row({ year: 2025 }),
    ])

    expect(lineFor(2026).weekends).toBe('FC1 · FC6')
    expect(cabinFor(2026)).toBe('Not yet placed')
  })

  it('shows the season being worked with its cabin once one is placed', () => {
    show([_row({ year: 2026, sessions: [FC1_2026, FC6_2026] })])

    expect(cabinFor(2026)).toBe('Cedar Lodge - Room 2')
  })
})
