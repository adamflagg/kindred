/**
 * The board tab: area-grouped sections of slot cards, with the unplaced
 * families in the floating corner queue rather than a rail.
 *
 * With no scenario this is a CampMinder MIRROR and read-only, and the surface
 * has to say so — otherwise a staff member reasonably reads a board as
 * something they can move things on.
 *
 * Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { LodgingBoard } from './LodgingBoard'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

// A person-grain party's FamilyDetailsPanel now also mounts AdultJourneySection
// (the adult guest's camper journey), which reaches `useCamperJourneyWithCurrentYear` ->
// `useAuth` and throws without a provider. Grain-blind, like
// `FamilyDetailsPanel.test.tsx`'s own mock: this file's tests are not about
// the journey, only about not crashing when the panel opens one.
vi.mock('../../hooks/camper/useCamperJourneyWithCurrentYear', () => ({
  useCamperJourneyWithCurrentYear: () => ({
    history: [],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
  }),
}))

// `medicalFetchMode.real` toggles this file's ONE `useHouseholdMedical` mock
// between the fast canned value every other suite in this file wants and the
// REAL hook, wired through the mocked `fetchHouseholdMedical` service call
// below -- so "the actual medical fetch" describe block near the bottom of this
// file can drive the genuine fetch path without touching the ~30 other
// tests here, which never flip it. `vi.hoisted` is required: `vi.mock`
// factories run before any other module-level code, so a plain `const`
// referenced inside one would be a use-before-initialization error.
const { medicalFetchMode, mockFetchHouseholdMedical } = vi.hoisted(() => ({
  medicalFetchMode: { real: false },
  mockFetchHouseholdMedical: vi.fn(),
}))

vi.mock('../../services/lodgingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/lodgingApi')>()
  return {
    ...actual,
    fetchHouseholdMedical: (...args: unknown[]) =>
      (mockFetchHouseholdMedical as (...a: unknown[]) => unknown)(...args),
  }
})

vi.mock('../../hooks/useWeekendRoster', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useWeekendRoster')>()
  return {
    ...actual,
    useHouseholdMedical: (year: number, householdCmId: number | null, enabled: boolean) =>
      medicalFetchMode.real
        ? actual.useHouseholdMedical(year, householdCmId, enabled)
        : { data: undefined, isLoading: false, error: null },
  }
})

// The board reaches auth through `useLodgingPlacement` now. It renders inside
// AuthProvider in the app; here the provider would be pure ceremony, and these
// tests never write.
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// One client per TEST, built outside the render path. Constructing it inside
// the wrapper body rebuilds it on every render, discarding the cache and
// starting a fresh loading pass underneath assertions that already resolved.
// Same fix as `admin/lodging/LodgingUnitsPanel.test.tsx`.
let client: QueryClient

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

// The board reads its collapsed areas from the query string, so it needs a
// router. `MemoryRouter` rather than a real one: these tests assert on the
// location, and a shared history between tests would leak `?closed=` forward.
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/weekend/fc1/housing']}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

/** Renders the live query string, so a test can read what a click wrote. */
function LocationProbe() {
  const location = useLocation()
  return <output data-testid="search">{location.search}</output>
}

function routerWrapper(initialEntry: string) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>
          {children}
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>
    )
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
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    ...overrides,
  }
}

describe('LodgingBoard — layout', () => {
  /**
   * A party placed on a unit the payload does not contain, which is one of the
   * three routes into `board.offBoard` (see `boardLayout.ts`'s invariant 2).
   * Without one the off-board section never renders at all, and the layout
   * tests below silently checked a single grid while claiming to check both.
   */
  const strandedParty = party({
    household_cm_id: 103,
    display_name: 'Okafor',
    sort_name: 'Okafor',
    unit_code: 'ghost-1',
    unit_name: 'Ghost 1',
  })

  /**
   * EVERY grid that has to agree on the layout: the per-area card grids and
   * the off-board family grid.
   *
   * The off-board one cannot be reached through `[data-unit-card]` — it holds
   * `FamilyCard`s, which carry no such attribute — so selecting only through
   * that attribute could never have covered it, however many parties a test
   * passed. It is scoped through its own section heading rather than a bare
   * `[data-family-card]` lookup, because occupant cards inside unit cards
   * carry that attribute too and their well is not one of these grids.
   */
  function layoutGrids(container: HTMLElement): HTMLElement[] {
    const unitGrids = [...container.querySelectorAll('[data-unit-card]')].map(
      (card) => card.parentElement
    )
    const section = screen
      .getByRole('heading', { name: /Placed outside the board/ })
      .closest('section')
    const offBoardCard = section?.querySelector('[data-family-card]')
    const grids = [...unitGrids, offBoardCard?.parentElement]
    // Both kinds present, or the assertions below are vacuous for one of them.
    expect(unitGrids.length).toBeGreaterThan(0)
    expect(offBoardCard).not.toBeNull()
    return grids.filter((grid): grid is HTMLElement => grid !== null && grid !== undefined)
  }

  it('draws one section per area', () => {
    render(
      <LodgingBoard
        parties={[]}
        units={[
          unit(),
          unit({
            unit_id: 'u2',
            code: 'ridge-1',
            name: 'Ridge 1',
            area_code: 'NR',
            area_name: 'North Ridge',
          }),
        ]}
        year={2026}
      />,
      { wrapper }
    )
    expect(screen.getByRole('heading', { name: /Cedar Grove/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /North Ridge/ })).toBeInTheDocument()
  })

  it("says an area heading's small size on the heading itself, so it takes the plain type (#2954)", () => {
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, { wrapper })
    expect(screen.getByRole('heading', { name: /Cedar Grove/ })).toHaveClass('text-[11px]')
  })

  it('shows the building count alongside rooms and families in the area header — #2009', () => {
    // Two halves of one house are DIFFERENT buildings under the
    // immediate-parent grain ruled on #2008, so three rooms read as two
    // buildings, not one.
    const halvedHouseUnits = [
      unit({ unit_id: 'up', code: 'upstairs', is_container: true }),
      unit({ unit_id: 'down', code: 'downstairs', is_container: true }),
      unit({ code: 'up-r1', parent_code: 'upstairs' }),
      unit({ unit_id: 'u2', code: 'up-r2', parent_code: 'upstairs' }),
      unit({ unit_id: 'u3', code: 'down-r1', parent_code: 'downstairs' }),
    ]
    render(<LodgingBoard parties={[]} units={halvedHouseUnits} year={2026} />, { wrapper })
    expect(screen.getByText('3 rooms · 0 families · 2 buildings')).toBeInTheDocument()
  })

  it('reads one room, one family and one building in the singular', () => {
    render(<LodgingBoard parties={[]} units={[unit({ code: 'solo' })]} year={2026} />, { wrapper })
    expect(screen.getByText(/^1 room · 0 families · 1 building$/)).toBeInTheDocument()
  })

  it('spaces the card grid on summer’s gap-3', () => {
    /*
     * `BunkingBoardByArea` lays its bunks out at `gap-3` (12px); this board
     * ran at `gap-2.5` (10px). Two pixels, but it is the same grammar
     * mismatch as the type scale was — summer uses the stock scale and this
     * board reached for a half-step beside it (CLAUDE.md §4).
     *
     * Both grids, not one: the off-board section is the same grid of the same
     * cards, and a 2px disagreement between the two is the kind of thing that
     * survives for a year because nobody sees them adjacent.
     *
     * Classes, not computed style — jsdom parses no Tailwind.
     */
    const { container } = render(
      <LodgingBoard parties={[strandedParty]} units={[unit()]} year={2026} />,
      { wrapper }
    )
    for (const grid of layoutGrids(container)) {
      expect(grid).toHaveClass('gap-3')
      expect(grid).not.toHaveClass('gap-2.5')
    }
  })

  it('sizes columns so summer’s four fit, not five', () => {
    /*
     * `minmax(280px)` rather than `minmax(200px)`. Measured on the real board
     * at a 1600px viewport, where the grid gets 1188px: 200px auto-fills to
     * FIVE columns at 228px, 280px to FOUR at 288px — which is summer's
     * `xl:grid-cols-4` arrived at from the other direction.
     *
     * Two things bought, both measured:
     *   - truncated unit titles fall from 12 of 82 to 2, since an 18px title
     *     has only ~180px to work with at 228px once padding and the capacity
     *     figure are out;
     *   - the amenity row gains ~60px of free space on its last line (median
     *     153px → 213px, 25th percentile 115px → 175px), which is roughly one
     *     more indicator chip on every card.
     *
     * It does NOT reduce how often that row wraps — 28/29/25 cards at one,
     * two and three lines at BOTH widths. The wrapping is structural, not a
     * width problem: the card's full-width rows — the write-in cards' own
     * frames, and the reason line — take their own line whatever the card is.
     * (This measurement was taken while `UnitAvailabilityControl` still drew
     * the widest of them; that control was cut in kindred#2072 stage 3 and the
     * structural point survives it, since the remaining rows are `w-full` for
     * the same reason.)
     *
     * Cost is 11% more scroll (board 5172px → 5754px), which is what fewer
     * columns means.
     */
    const { container } = render(
      <LodgingBoard parties={[strandedParty]} units={[unit()]} year={2026} />,
      { wrapper }
    )
    for (const grid of layoutGrids(container)) {
      expect(grid).toHaveClass('grid-cols-[repeat(auto-fill,minmax(280px,1fr))]')
      expect(grid).not.toHaveClass('grid-cols-[repeat(auto-fill,minmax(200px,1fr))]')
    }
  })

  it('lets the cards fill their row instead of hanging from the top', () => {
    /*
     * `items-start` left a short card at its natural height with page
     * background showing below it, which is why the board read as broken
     * rather than empty. Board-wide that was 3,034px of gap across 24 rows.
     *
     * Removing it reclaims nothing on its own -- the row is already as tall as
     * its tallest card -- so this only works alongside the occupant well in
     * `LodgingUnitCard`, which is what makes a stretched empty card look
     * deliberate. The two are one change; see the well tests.
     */
    const { container } = render(
      <LodgingBoard parties={[strandedParty]} units={[unit()]} year={2026} />,
      { wrapper }
    )
    for (const grid of layoutGrids(container)) {
      expect(grid).not.toHaveClass('items-start')
    }
  })

  it('collapses an area section', async () => {
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, { wrapper })
    expect(screen.getByText('Cedar 1')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    expect(screen.queryByText('Cedar 1')).not.toBeInTheDocument()
  })

  it('has no unplaced rail eating the width', () => {
    // The rail cost 240px of every board, permanently, for a list that is
    // usually short. Summer has never had one.
    render(<LodgingBoard parties={[party()]} units={[unit()]} year={2026} />, { wrapper })
    expect(screen.queryByRole('complementary', { name: /unplaced/i })).not.toBeInTheDocument()
  })

  it('puts unplaced parties in the corner queue', async () => {
    render(<LodgingBoard parties={[party()]} units={[unit()]} year={2026} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: /1 unplaced parties/i }))
    expect(screen.getByTestId('family-card-name')).toHaveTextContent('Johnson')
  })

  it('says so when nobody is waiting', async () => {
    render(
      <LodgingBoard
        parties={[party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /0 unplaced parties/i }))
    expect(screen.getByText(/Everyone has a cabin/i)).toBeInTheDocument()
  })
})

describe('LodgingBoard — collapsed areas live in the URL', () => {
  /*
   * CLAUDE.md §4: tab state lives in the URL so it is linkable and survives a
   * reload. Collapse is not a tab, but it is the same claim -- collapsing
   * seven of eight areas IS the filter this board was said to lack, and held
   * in `useState` it evaporated on every reload. The board is 6,208px tall
   * since the slot-shape change, so collapsing is now how you keep one area on
   * screen.
   *
   * A query param, not a path segment: the view is already a segment
   * (`/weekend/:ref/:view`) because it selects WHAT you are looking at. This
   * modifies how that view is arranged, which is what a query string is for.
   */
  it('opens with an area already collapsed when the URL says so', () => {
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, {
      wrapper: routerWrapper('/weekend/fc1/housing?closed=CG'),
    })
    expect(screen.getByRole('heading', { name: /Cedar Grove/ })).toBeInTheDocument()
    expect(screen.queryByText('Cedar 1')).not.toBeInTheDocument()
  })

  it('writes the area token when one is collapsed', async () => {
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, {
      wrapper: routerWrapper('/weekend/fc1/housing'),
    })
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    expect(screen.getByTestId('search')).toHaveTextContent('closed=CG')
  })

  it('drops the parameter entirely when the last area is reopened', async () => {
    // Rather than leaving `?closed=` hanging on the URL, which is noise in a
    // link and reads as though something is still filtered.
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, {
      wrapper: routerWrapper('/weekend/fc1/housing?closed=CG'),
    })
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    expect(screen.getByTestId('search')).not.toHaveTextContent('closed')
  })

  it('keeps every other query parameter it found', async () => {
    // The board does not own the query string. Rebuilding it from scratch
    // would silently drop whatever else a caller had put there.
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, {
      wrapper: routerWrapper('/weekend/fc1/housing?scenario=7'),
    })
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    expect(screen.getByTestId('search')).toHaveTextContent('scenario=7')
    expect(screen.getByTestId('search')).toHaveTextContent('closed=CG')
  })

  it('keeps both areas collapsed when two are closed in turn', async () => {
    /*
     * Nothing covered more than one collapsed area, and a browser check that
     * LOOKED like it had found a bug here is what surfaced the gap. (It had
     * not — the probe reused stale DOM handles across a re-render.) The risk
     * is real regardless: the second write has to merge with the first rather
     * than replace it.
     */
    render(
      <LodgingBoard
        parties={[]}
        units={[
          unit(),
          unit({
            unit_id: 'u2',
            code: 'ridge-1',
            name: 'Ridge 1',
            area_code: 'NR',
            area_name: 'North Ridge',
          }),
        ]}
        year={2026}
      />,
      { wrapper: routerWrapper('/weekend/fc1/housing') }
    )
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    await userEvent.click(screen.getByRole('button', { name: /North Ridge/ }))

    expect(screen.queryByText('Cedar 1')).not.toBeInTheDocument()
    expect(screen.queryByText('Ridge 1')).not.toBeInTheDocument()
    // Repeated entries, not a comma list: `URLSearchParams` would encode the
    // comma and the URL would stop being readable.
    expect(screen.getByTestId('search')).toHaveTextContent('closed=CG&closed=NR')
    expect(screen.getByTestId('search')).not.toHaveTextContent('%2C')
  })

  it('collapses only the area that was clicked', async () => {
    render(
      <LodgingBoard
        parties={[]}
        units={[
          unit(),
          unit({
            unit_id: 'u2',
            code: 'ridge-1',
            name: 'Ridge 1',
            area_code: 'NR',
            area_name: 'North Ridge',
          }),
        ]}
        year={2026}
      />,
      { wrapper: routerWrapper('/weekend/fc1/housing') }
    )
    await userEvent.click(screen.getByRole('button', { name: /Cedar Grove/ }))
    expect(screen.queryByText('Cedar 1')).not.toBeInTheDocument()
    expect(screen.getByText('Ridge 1')).toBeInTheDocument()
  })
})

describe('LodgingBoard — the mode belongs to the header', () => {
  it('does not repeat the mode over the content', () => {
    // The header's ModeBadge is the one indicator, as it is on summer's
    // bunking board — which carries no chip of its own. Two indicators is one
    // more than can be kept honest: the chip here was hardcoded amber and went
    // on claiming the mirror after #1967 let staff select a draft.
    render(<LodgingBoard parties={[]} units={[unit()]} year={2026} />, { wrapper })
    expect(screen.queryByText(/CampMinder mirror/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/read-only/i)).not.toBeInTheDocument()
  })

  it('offers nothing draggable', () => {
    // Asserts on `aria-roledescription`, which is what dnd-kit actually sets.
    // This previously looked for `[draggable="true"]` — the HTML5 attribute
    // dnd-kit never uses — so it would have kept passing after drag shipped,
    // which is the one thing it exists to catch.
    const { container } = render(
      <LodgingBoard
        parties={[party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    expect(container.querySelector('[aria-roledescription="draggable"]')).toBeNull()
  })
})

describe('LodgingBoard — the consent flag', () => {
  function sharedBoard() {
    return render(
      <LodgingBoard
        parties={[
          party({
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
            share: {
              preference: 'no_share',
              proximity: [],
              request_text: '',
              eligibility: 'declined',
              eligibility_source: 'form',
            },
          }),
          party({
            household_cm_id: 102,
            display_name: 'Garcia',
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
            share: {
              preference: 'yes_share',
              proximity: ['with'],
              request_text: '',
              eligibility: 'open',
              eligibility_source: 'form',
            },
          }),
        ]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
  }

  it('surfaces the one real sharing conflict on the slot', () => {
    sharedBoard()
    // Exact text, not a regex: FamilyCard also renders a "Declined sharing"
    // chip for the party itself, and a loose match cannot tell the slot's
    // flag from the card's chip.
    expect(screen.getByText('1 family did not request sharing')).toBeInTheDocument()
  })

  // The board-level "N shared cabins need a look" stinger and its
  // accompanying consent-rule paragraph were struck (kindred, 2026-08-23):
  // the per-slot flag below is what staff actually act on, and the banner
  // summarised a count nothing else on the board reads.
  it('renders no board-level flag banner or consent-rule text', () => {
    sharedBoard()
    expect(screen.queryByText(/needs a look/i)).not.toBeInTheDocument()
    expect(screen.queryByTestId('consent-rule')).not.toBeInTheDocument()
  })
})

describe('LodgingBoard — nobody disappears', () => {
  it('lists a party placed on something the board cannot draw', () => {
    // A merge none of whose rooms the board has, so there is no card for it.
    // Dropping the party would make the board quietly disagree with the roster.
    render(
      <LodgingBoard
        parties={[party({ unit_code: '', unit_name: 'Cedar 3 + Cedar 4', is_merged_slot: true })]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    expect(screen.getByText(/Placed outside the board/i)).toBeInTheDocument()
    expect(
      screen.getByText('Assigned to a room the board does not draw a card for.')
    ).toBeInTheDocument()
    // kindred#2074 removed the household salutation from the card -- it
    // leads with the children instead, so the identity check moves there.
    expect(screen.getByText(/Noah Johnson/)).toBeInTheDocument()
  })

  it('draws a merge on each room it has, not outside the board', () => {
    const merged = party({
      unit_code: '',
      unit_codes: ['cedar-1', 'cedar-2'],
      unit_name: 'Cedar 1 + Cedar 2',
      is_merged_slot: true,
    })
    const units = [
      unit({ unit_id: 'u1', code: 'cedar-1', name: 'Cedar 1' }),
      unit({ unit_id: 'u2', code: 'cedar-2', name: 'Cedar 2' }),
    ]
    render(<LodgingBoard parties={[merged]} units={units} year={2026} />, { wrapper })

    expect(screen.queryByText(/Placed outside the board/i)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Noah Johnson/)).toHaveLength(2)
  })

  it('grades the need glyphs of an off-board party against its real cabin', () => {
    /*
     * ⚠️ THIS PINS A PROP THAT WAS LOAD-BEARING AND UNDEFENDED (post-merge
     * review of #2505, P1-3). The `unit={resolvePartyUnit(...)}` on this
     * section's `FamilyCard` could be DELETED with the whole weekend suite
     * green, and `FamilyCardProps.unit` is optional so `tsc` said nothing.
     *
     * Deleting it makes `resolveNeedGlyphs(party, undefined)` return every
     * asked need at `fits` — the card would draw a family's power glyph in its
     * full hue, a positive claim that a cabin meets a need, about a cabin this
     * section never resolved. "Fit not verified" used to cover that case and
     * is struck (vocabulary §3), so the glyph is the only carrier left.
     *
     * The reachable shape is invariant 2's third route: a CONTAINER with no
     * drawable rooms. It is real, it is in the payload — so `resolvePartyUnit`
     * resolves it — and the board still cannot draw a card for it.
     */
    const childless = unit({
      unit_id: 'u9',
      code: 'ghost-house',
      name: 'Ghost House',
      is_container: true,
      // `power_coverage` must be set explicitly: this file's `unit()` helper
      // carries none of the resolved coverage columns, which is most of why
      // nothing here exercised the glyph grading.
      power_coverage: 'none',
    })
    render(
      <LodgingBoard
        parties={[
          party({
            household_cm_id: 104,
            display_name: 'Garcia',
            sort_name: 'Garcia',
            unit_code: 'ghost-house',
            unit_name: 'Ghost House',
            flags: { needs_power: true },
          }),
        ]}
        units={[unit(), childless]}
        year={2026}
      />,
      { wrapper }
    )
    expect(screen.getByText(/Placed outside the board/i)).toBeInTheDocument()
    expect(screen.getByTestId('need-glyph-power').className).toContain('bg-red-100')
  })

  it('does not draw that section when everything fits on the board', () => {
    render(<LodgingBoard parties={[party()]} units={[unit()]} year={2026} />, { wrapper })
    expect(screen.queryByText(/Placed outside the board/i)).not.toBeInTheDocument()
  })
})

describe('LodgingBoard — the detail panel', () => {
  it('opens on a family card and shows the request text the card withheld', async () => {
    render(
      <LodgingBoard
        parties={[
          party({
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
            share: {
              preference: 'yes_share',
              proximity: ['with'],
              request_text: 'Hoping for a cabin near the creek.',
            },
          }),
        ]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    expect(screen.queryByText('Hoping for a cabin near the creek.')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByText('Hoping for a cabin near the creek.')).toBeInTheDocument()
  })
})

describe('LodgingBoard — the card gets the registry its sharing chip needs', () => {
  it('chips a container-named household against one named a room beneath it', () => {
    // WIRING, not logic. `overlappingPartyKeys` is the one definition of
    // overlap and it expands a container code to its rooms — but only if it is
    // handed the registry. `buildBoard` always has it; `LodgingUnitCard` takes
    // it as an OPTIONAL prop defaulting to `[]` (so the many leaf-card tests
    // need not pass one), which means the board silently dropping `units` here
    // restores the exact bug the expansion exists to fix, one level up, with
    // the card's own unit tests still green because they pass `units`
    // directly. This is the assertion that fails if that prop goes missing.
    render(
      <LodgingBoard
        parties={[
          party({
            household_cm_id: 101,
            display_name: 'Alpha',
            unit_code: 'house',
            unit_name: 'The House',
            share: { eligibility: 'declined' },
          }),
          party({
            household_cm_id: 102,
            display_name: 'Beta',
            unit_code: 'r1',
            unit_name: 'Room 1',
            share: { eligibility: 'declined' },
          }),
        ]}
        units={[
          unit({ unit_id: 'uh', code: 'house', name: 'The House', is_container: true }),
          unit({ unit_id: 'u_r1', code: 'r1', name: 'Room 1', parent_code: 'house' }),
          unit({ unit_id: 'u_r2', code: 'r2', name: 'Room 2', parent_code: 'house' }),
        ]}
        year={2026}
      />,
      { wrapper }
    )
    // Alpha fans down onto both rooms; Beta holds `r1`. They overlap in `r1`,
    // so both carry the per-party chip there. Alpha's copy on `r2` is nobody's
    // share, which is why this is 2 and not 3.
    expect(screen.getAllByText('Did not request sharing')).toHaveLength(2)
  })
})

describe('LodgingBoard — an empty registry', () => {
  it('explains an empty board instead of rendering nothing', () => {
    render(<LodgingBoard parties={[]} units={[]} year={2026} />, { wrapper })
    expect(screen.getByText('No lodging units in the registry yet.')).toBeInTheDocument()
    expect(screen.getByText('Add them in Weekend → Setup.')).toBeInTheDocument()
  })
})

describe('LodgingBoard — the details panel updates in place', () => {
  it('does not remount the panel when a second family is opened', async () => {
    // Summer's panel is unkeyed, so switching campers updates it rather than
    // sliding it out and back in. A remount would replay the entrance
    // animation for a panel that never left the screen.
    render(
      <LodgingBoard
        parties={[
          party({ display_name: 'Johnson Household', sort_name: 'Johnson', household_cm_id: 101 }),
          party({
            display_name: 'Chen Household',
            sort_name: 'Chen',
            household_cm_id: 102,
            // kindred#2074: the card leads with the children now, and the
            // default fixture's child is 'Noah Johnson' regardless of which
            // household overrides display_name -- distinct children are what
            // make the two cards reachable apart below.
            children: [{ person_cm_id: 9002, display_name: 'Mia Chen', age: 6, grade: 0 }],
            // kindred#2084: the panel's own identity is the attending-adult
            // list now, not `display_name` -- and the default fixture's
            // adult ('Emma Johnson') is shared by both households here, so
            // this must override it too, or the panel would read identically
            // for both and this test could pass while showing the FIRST
            // household's details under the second one.
            adults: [{ adult_number: 1, display_name: 'Priya Chen', relationship: 'Mother' }],
          }),
        ]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    // Both parties are left unplaced (no unit_code/unit_name override) so
    // both cards are reachable from the corner queue and the panel can be
    // switched between them without touching the board itself.
    await userEvent.click(screen.getByRole('button', { name: /2 unplaced parties/i }))
    await userEvent.click(screen.getByRole('button', { name: /Noah Johnson/ }))
    const first = screen.getByTestId('family-details-panel')

    await userEvent.click(screen.getByRole('button', { name: /Mia Chen/ }))
    const second = screen.getByTestId('family-details-panel')

    expect(second).toBe(first)
    expect(second).toHaveTextContent('Priya Chen')
  })
})

describe('LodgingBoard — clears a stale selection (kindred#2062)', () => {
  // A weekend switch re-renders the board with a different `parties` prop
  // without unmounting it, so the previously-open family's panel — including
  // its medical narrative — stayed open over the new weekend's roster.
  it('closes the panel when the selected party is no longer in parties', async () => {
    const { rerender } = render(
      <LodgingBoard
        parties={[party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(
      <LodgingBoard
        parties={[
          party({
            household_cm_id: 102,
            display_name: 'Chen',
            sort_name: 'Chen',
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
          }),
        ]}
        units={[unit()]}
        year={2026}
      />
    )
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })

  // The trap: a refetch that returns the SAME parties (new array identity,
  // same content) must not close a panel out from under whoever has it open.
  it('keeps the panel open when parties refetches with the same content', async () => {
    const makeParties = () => [party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]
    const { rerender } = render(
      <LodgingBoard parties={makeParties()} units={[unit()]} year={2026} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(<LodgingBoard parties={makeParties()} units={[unit()]} year={2026} />)
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
  })
})

describe('LodgingBoard — closes the panel all the way to the ORIGINAL parties (kindred#2137 bug 1)', () => {
  // The #2062 tests above stop at ONE rerender: B replaces A and the panel
  // closes. That passes against the broken implementation just as well as
  // the fixed one. The actual bug only shows up on a THIRD rerender that
  // returns to the roster the panel was originally opened against: without
  // clearing the stored selection, `partyKey` matches again and the panel
  // silently reopens with no click, re-issuing a real medical fetch for a
  // household nobody asked to see.
  it('does not resurrect the panel when the party reappears (A -> B -> A)', async () => {
    const johnson = party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })
    const chen = party({
      household_cm_id: 102,
      display_name: 'Chen',
      sort_name: 'Chen',
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
    })
    const { rerender } = render(<LodgingBoard parties={[johnson]} units={[unit()]} year={2026} />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    // B: Johnson drops out of the roster (a weekend switch).
    rerender(<LodgingBoard parties={[chen]} units={[unit()]} year={2026} />)
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()

    // A: back to a roster that once again contains Johnson (switching back
    // to the first weekend, already cached this session). This is the bug.
    rerender(<LodgingBoard parties={[johnson]} units={[unit()]} year={2026} />)
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })
})

describe('LodgingBoard — reflects the live party, not the one captured at click time (kindred#2137 bug 3)', () => {
  it('shows the post-drag cabin after the selected party is placed elsewhere', async () => {
    const johnson = party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })
    const { rerender } = render(
      <LodgingBoard
        parties={[johnson]}
        units={[unit(), unit({ unit_id: 'u2', code: 'ridge-a', name: 'Ridge A' })]}
        year={2026}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toHaveTextContent('Cedar 1')

    // An optimistic drag placement (`dragPlacement.ts`'s `applyPlacement`)
    // returns a NEW party object with a changed `unit_code`/`unit_name`, kept
    // at the same `partyKey`. The panel must show the post-drag cabin, not
    // the object captured when the card was clicked.
    const draggedJohnson = { ...johnson, unit_code: 'ridge-a', unit_name: 'Ridge A' }
    rerender(
      <LodgingBoard
        parties={[draggedJohnson]}
        units={[unit(), unit({ unit_id: 'u2', code: 'ridge-a', name: 'Ridge A' })]}
        year={2026}
      />
    )
    expect(screen.getByTestId('family-details-panel')).toHaveTextContent('Ridge A')
    expect(screen.getByTestId('family-details-panel')).not.toHaveTextContent('No cabin yet')
  })
})

describe('LodgingBoard — isPanelOpen and useDismissOnDeadSpace track panelParty, not raw selection (kindred#2137)', () => {
  // Nothing in this file asserted on either prop before -- reverting them to
  // `selected !== null` would still pass the whole suite. The floating badge
  // shifts left (`translateX(-28.5rem)`) only while `isPanelOpen` is true,
  // which is what makes it an observable proxy for the prop.
  function badgeTransform(container: HTMLElement): string | undefined {
    const badge = container.querySelector('[data-floating-badge]')
    return badge instanceof HTMLElement ? badge.style.transform : undefined
  }

  it('shifts the unplaced badge while the panel is open and un-shifts once the party departs', async () => {
    const johnson = party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })
    const { container, rerender } = render(
      <LodgingBoard parties={[johnson]} units={[unit()]} year={2026} />,
      { wrapper }
    )
    expect(badgeTransform(container)).toBe('none')

    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(badgeTransform(container)).toBe('translateX(-28.5rem)')

    // Johnson drops out of the roster -- `panelParty` resolves null, and
    // `isPanelOpen` must follow it back to false rather than staying pinned
    // on a `selected` that never got cleared.
    rerender(<LodgingBoard parties={[]} units={[unit()]} year={2026} />)
    expect(badgeTransform(container)).toBe('none')
  })
})

describe('LodgingBoard — clears the selection on a SESSION change (kindred#2138)', () => {
  // #2062's guard above only clears `selected` when the household stops
  // matching `partyKey` — and `partyKey` carries no session dimension
  // (partyKey.ts). A household enrolled in BOTH weekends still matches
  // after the switch, so the #2062 tests (which use a party that
  // disappears) pass without ever exercising this path. This one keeps the
  // same household in `parties` across the rerender and changes only
  // `sessionCmId`.
  it('closes the panel on a session change even though the same household is still in parties', async () => {
    const johnsonInBothWeekends = () => [party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]
    const { rerender } = render(
      <LodgingBoard
        parties={johnsonInBothWeekends()}
        units={[unit()]}
        year={2026}
        sessionCmId={101}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    // Same household, same partyKey — a different weekend's roster.
    rerender(
      <LodgingBoard
        parties={johnsonInBothWeekends()}
        units={[unit()]}
        year={2026}
        sessionCmId={202}
      />
    )
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })

  // CampMinder reuses a weekend's id from one season to the next, so the id
  // alone does not say the weekend changed. The other season's roster is
  // already cached here: nothing loads in between, so nothing remounts.
  it('closes the panel when the season changes under the same weekend id', async () => {
    const parties = [party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]
    const { rerender } = render(
      <LodgingBoard parties={parties} units={[unit()]} year={2026} sessionCmId={101} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(<LodgingBoard parties={parties} units={[unit()]} year={2025} sessionCmId={101} />)
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })

  // The companion trap to #2062's own: a rerender that keeps the SAME
  // session must not close a panel out from under whoever has it open, even
  // when `parties` is a fresh array identity from a refetch.
  it('keeps the panel open when the session is unchanged, even across a parties refetch', async () => {
    const makeParties = () => [party({ unit_code: 'cedar-1', unit_name: 'Cedar 1' })]
    const { rerender } = render(
      <LodgingBoard parties={makeParties()} units={[unit()]} year={2026} sessionCmId={101} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(
      <LodgingBoard parties={makeParties()} units={[unit()]} year={2026} sessionCmId={101} />
    )
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
  })
})

describe('LodgingBoard — the actual medical fetch (kindred#2139)', () => {
  // Every other test in this file mocks `useHouseholdMedical` to a constant,
  // so `HousingNeedDetails`'s fetch -- the exact harm #2062 named -- is never
  // exercised by any assertion in the whole suite. This block flips
  // `medicalFetchMode.real` to drive the GENUINE `useHouseholdMedical` hook,
  // through the same mocked-service-plus-`useApiWithAuth` harness
  // `useWeekendRoster.test.tsx` already uses to drive its own hooks for
  // real.
  beforeEach(() => {
    medicalFetchMode.real = true
    mockFetchHouseholdMedical.mockReset().mockResolvedValue({
      household_cm_id: 2000001,
      year: 2026,
      bathroom_explain: 'Grandmother cannot manage the walk at night.',
    })
  })

  afterEach(() => {
    medicalFetchMode.real = false
  })

  it('fetches the real medical narrative when the panel opens', async () => {
    render(
      <LodgingBoard
        parties={[
          party({
            household_cm_id: 2000001,
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
            flags: { needs_private_bathroom: true },
          }),
        ]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    expect(mockFetchHouseholdMedical).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: /Johnson/ }))

    await waitFor(() => {
      expect(mockFetchHouseholdMedical).toHaveBeenCalledWith(expect.anything(), 2026, 2000001)
    })
    expect(
      await screen.findByText('Grandmother cannot manage the walk at night.')
    ).toBeInTheDocument()
  })

  it('never fetches for a party with no household to look up', async () => {
    render(
      <LodgingBoard
        parties={[
          party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 5001,
            display_name: 'Priya Patel',
            sort_name: 'Priya Patel',
            adults: [],
            children: [],
            unit_code: 'cedar-1',
            unit_name: 'Cedar 1',
          }),
        ]}
        units={[unit()]}
        year={2026}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Priya Patel/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
    expect(mockFetchHouseholdMedical).not.toHaveBeenCalled()
  })
})

describe('LodgingBoard — the weekend type reaches every card (kindred#2765)', () => {
  // `WeekendRosterPage` hands `sessionType` down; the board must pass it to
  // each card, or an adult weekend's shared cabin is judged on beds.
  const guests = Array.from({ length: 9 }, (_, i) =>
    party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 600 + i,
      display_name: `Guest ${String(i)}`,
      adults: [],
      children: [],
      party_size: 1,
      unit_code: 'ridge-d',
      unit_name: 'Ridge D',
    })
  )
  const shared = unit({ code: 'ridge-d', name: 'Ridge D', shareability: 'shareable', sleeps: 15 })

  it('judges a shared cabin against 8 guests on an adult weekend', () => {
    render(<LodgingBoard parties={guests} units={[shared]} year={2026} sessionType="adult" />, {
      wrapper,
    })
    expect(screen.getByTestId('unit-occupancy')).toHaveTextContent('9/8')
    expect(screen.getByTestId('unit-occupancy')).toHaveClass('text-destructive')
  })

  it('judges the same cabin on beds on a family weekend', () => {
    render(<LodgingBoard parties={guests} units={[shared]} year={2026} />, { wrapper })
    expect(screen.getByTestId('unit-occupancy')).toHaveTextContent('9/15')
  })
})

describe('LodgingBoard — the weekend type reaches every card’s Jotform marks (kindred#2759)', () => {
  const guest = (overrides: Partial<RosterPartyRow>) =>
    party({
      grain: 'person',
      household_cm_id: 0,
      adults: [],
      children: [],
      party_size: 1,
      bunking_request: { state: 'request', current_text: 'Emma Johnson' },
      ...overrides,
    })
  const guests = [
    // In a cabin card.
    guest({
      person_cm_id: 1000004,
      display_name: 'Olivia Chen',
      unit_code: 'ridge-d',
      unit_name: 'Ridge D',
    }),
    // Off the board: placed on a unit the payload does not carry.
    guest({
      person_cm_id: 1000005,
      display_name: 'Riley Sam',
      unit_code: 'ghost-1',
      unit_name: 'Ghost 1',
    }),
    // Unplaced: in the corner queue.
    guest({ person_cm_id: 1000006, display_name: 'Emma Johnson', unit_code: '', unit_name: '' }),
  ]
  const shared = unit({ code: 'ridge-d', name: 'Ridge D', shareability: 'shareable', sleeps: 15 })

  it('draws the anchor in a cabin, off the board and in the unplaced queue on an adult weekend', async () => {
    render(<LodgingBoard parties={guests} units={[shared]} year={2026} sessionType="adult" />, {
      wrapper,
    })
    expect(screen.getAllByRole('button', { name: 'Jotform: Has a bunking request' })).toHaveLength(
      2
    )
    await userEvent.click(screen.getByRole('button', { name: /1 unplaced parties/i }))
    expect(screen.getAllByRole('button', { name: 'Jotform: Has a bunking request' })).toHaveLength(
      3
    )
  })

  it('draws none on a family weekend', () => {
    render(<LodgingBoard parties={guests} units={[shared]} year={2026} />, { wrapper })
    expect(screen.queryByRole('button', { name: /^Jotform:/ })).toBeNull()
  })
})

describe('LodgingBoard — a male-only weekend reaches the queue (kindred#2859)', () => {
  const guest = party({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000007,
    display_name: 'Noah Weiss',
    sort_name: 'Weiss',
    adults: [],
    children: [],
    party_size: 1,
    unit_code: '',
    unit_name: '',
  })

  it('drops Child under 2 from the queue filters', async () => {
    render(
      <LodgingBoard parties={[guest]} units={[unit()]} year={2026} sessionType="adult" maleOnly />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /1 unplaced parties/i }))
    const filters = screen.getByTestId('unplaced-filters')
    expect(filters.querySelector('[aria-label="Child under 2"]')).toBeNull()
    expect(filters.querySelector('[aria-label="Power"]')).not.toBeNull()
  })
})

describe('LodgingBoard — the Adult Reg queue filter (OD-52)', () => {
  it('offers the chip off the WHOLE board, dimmed once every own card is placed', async () => {
    const placedOwnCard = party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 1000011,
      display_name: 'Liam Garcia',
      adults: [{ adult_number: 1, display_name: 'Liam Garcia', age: 41, adult_reg: true }],
      children: [],
      party_size: 1,
      adult_reg: true,
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
    })
    const unplacedFamily = party({ household_cm_id: 1000012, unit_code: '', unit_name: '' })
    render(
      <LodgingBoard
        parties={[placedOwnCard, unplacedFamily]}
        units={[unit()]}
        year={2026}
        sessionType="family"
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /1 unplaced parties/i }))
    const chip = within(screen.getByTestId('unplaced-filters')).getByRole('button', {
      name: 'Adult Reg',
    })
    expect(chip).toHaveTextContent('0')
    expect(chip).toBeDisabled()
  })

  it('hands the weekend name to the panel, whose head names an own card by its form', async () => {
    const ownCard = party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 1000013,
      display_name: 'Riley Johnson',
      adults: [{ adult_number: 1, display_name: 'Riley Johnson', age: 52, adult_reg: true }],
      children: [],
      party_size: 1,
      adult_reg: true,
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
    })
    render(
      <LodgingBoard
        parties={[ownCard]}
        units={[unit()]}
        year={2027}
        sessionType="family"
        weekendName="Family Camp 2"
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Riley Johnson/ }))
    // Said once, in the head (owner ruling 2026-12-08: the panel explains nothing more).
    expect(screen.getAllByText('Adult Reg: Family Camp 2')).toHaveLength(1)
  })
})

describe('LodgingBoard — the weekend type reaches the panel (kindred#2759)', () => {
  const guest = party({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 1000004,
    display_name: 'Olivia Chen',
    sort_name: 'Olivia Chen',
    adults: [],
    children: [],
    party_size: 1,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    bunking_request: { state: 'request', current_text: 'Emma Johnson' },
  })

  it('opens an adult guest on the Jotform section', async () => {
    render(<LodgingBoard parties={[guest]} units={[unit()]} year={2026} sessionType="adult" />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    expect(screen.getByRole('button', { name: 'Bunking request (Jotform)' })).toBeInTheDocument()
  })
})

/** kindred#2768 (wording only): the session's type picks the noun, never a card's grain. */
describe('LodgingBoard — an adult weekend counts guests', () => {
  const person = (id: number, overrides: Partial<RosterPartyRow> = {}) =>
    party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: id,
      display_name: 'Liam Garcia',
      children: [],
      party_size: 1,
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
      ...overrides,
    })

  it.each([
    [[], '1 room · 0 guests · 1 building'],
    [[person(1000011)], '1 room · 1 guest · 1 building'],
    [[person(1000011), person(1000012)], '1 room · 2 guests · 1 building'],
  ])('in the area header (%#)', (parties, header) => {
    render(<LodgingBoard parties={parties} units={[unit()]} year={2026} sessionType="adult" />, {
      wrapper,
    })
    expect(screen.getByText(header)).toBeInTheDocument()
  })

  it('and Family Camp still counts families, an Adult Reg card included', () => {
    render(
      <LodgingBoard
        parties={[person(1000011, { adult_reg: true })]}
        units={[unit()]}
        year={2026}
        sessionType="family"
      />,
      { wrapper }
    )
    expect(screen.getByText('1 room · 1 family · 1 building')).toBeInTheDocument()
  })
})

/** Two guests of an adult weekend in one cabin (kindred#2754). */
const [PILAR, KATYA] = (
  [
    [1000001, 'Pilar Birdsong'],
    [1000002, 'Katya Popescu'],
  ] as const
).map(([person_cm_id, display_name]) =>
  party({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id,
    display_name,
    sort_name: display_name,
    adults: [{ adult_number: 1, display_name, relationship: '' }],
    children: [],
    party_size: 1,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
    unit_codes: ['cedar-1'],
  })
) as [RosterPartyRow, RosterPartyRow]

describe('LodgingBoard — an adult weekend guest’s panel', () => {
  it('switches to a cabin-mate', async () => {
    render(
      <LodgingBoard parties={[PILAR, KATYA]} units={[unit()]} year={2026} sessionType="adult" />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Pilar Birdsong/ }))
    expect(screen.getByTestId('guest-details-panel')).toHaveTextContent('Close')
    await userEvent.click(
      within(screen.getByTestId('cabin-mates')).getByRole('button', { name: 'Katya Popescu' })
    )
    expect(
      within(screen.getByTestId('guest-details-panel')).getByRole('heading', {
        name: 'Katya Popescu',
      })
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('cabin-mates')).getByRole('button', { name: 'Pilar Birdsong' })
    ).toBeInTheDocument()
  })
})
