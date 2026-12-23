/**
 * The roster table renders both grains: a household party (family camp,
 * where CampMinder enrols only the children) and a person party (adult
 * weekends, where individuals enrol directly).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { NEED_FILTER_OPTIONS } from './AccessibilityFlagList'
import { HouseholdRosterTable } from './HouseholdRosterTable'
import { NEED_GLYPHS } from './needGlyphs'
import { partyAttention } from './rosterAttention'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

// A person-grain party's FamilyDetailsPanel now also mounts PersonJourneyCard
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
// file can drive the genuine fetch path without touching the rest of this
// file's tests, which never flip it. `vi.hoisted` is required: `vi.mock`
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

// Only reached when `medicalFetchMode.real` is true — `useHouseholdMedical`
// itself is mocked away for every other test in this file, so it never
// invokes `useApiWithAuth` for them.
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

let client: QueryClient

// MemoryRouter added for kindred#2329 / the adult guest's camper journey:
// a person-grain row's FamilyDetailsPanel header is now a `<Link>` to the
// guest's camper record, which throws outside a Router context.
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  // kindred#2084: the row's visible identity is now the attending-adult list
  // (`householdIdentity.ts`), not `display_name`. Defaulting the sole adult's
  // name to match `displayName` keeps every existing `display_name` override
  // in this file behaving as the row's on-screen label, same as before the
  // identity source changed -- callers that need a specific adult roster
  // still override `adults` explicitly, which wins over this default.
  const displayName = overrides.display_name ?? 'The Johnson Family'
  return {
    grain: 'household',
    household_cm_id: 2000001,
    person_cm_id: 0,
    display_name: displayName,
    adults: [{ adult_number: 1, display_name: displayName, relationship: 'Parent' }],
    children: [{ person_cm_id: 1000001, display_name: 'Emma Johnson', age: 9, grade: 4 }],
    party_size: 2,
    unit_code: '',
    unit_name: '',
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    share: {
      preference: 'unknown',
      preference_raw: '',
      proximity: [],
      request_text: '',
    },
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
    ...overrides,
  }
}

describe('HouseholdRosterTable', () => {
  it('shows an empty state rather than an empty table', () => {
    // "Households" would be wrong for an adult weekend, which enrols people.
    render(<HouseholdRosterTable year={2026} parties={[]} />, { wrapper })
    expect(screen.getByText('No one is enrolled for this weekend.')).toBeInTheDocument()
    expect(screen.getByText(/once registrations sync from CampMinder/)).toBeInTheDocument()
  })

  it('groups by attention, putting parties without a cabin above settled ones', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Settled Family', unit_name: 'Ridge A' }),
          party({ display_name: 'Waiting Family', unit_name: '', household_cm_id: 2000002 }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Needs a cabin')).toBeInTheDocument()
    expect(screen.getByText('Settled')).toBeInTheDocument()

    const names = screen.getAllByText(/Family$/).map((n) => n.textContent)
    expect(names.indexOf('Waiting Family')).toBeLessThan(names.indexOf('Settled Family'))
  })

  it('carries attention level and count on the section header alone, with no per-row stripe', () => {
    // kindred#2072-rail: the row's left border used to repeat the section it
    // already sits under -- CONSTANT within a section, so it added no
    // information (the same fence #2179 applied to the shared-space ring).
    // The section header is now the sole carrier: it names the level AND
    // says how many parties are in it.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Settled Family', unit_name: 'Ridge A' }),
          party({ display_name: 'Waiting Family', unit_name: '', household_cm_id: 2000002 }),
        ]}
      />,
      { wrapper }
    )

    const heading = screen.getByText('Needs a cabin')
    expect(heading.closest('th')).toHaveTextContent('1')

    // No attention-keyed left border on the row that used to carry it.
    const waitingNameEl = screen
      .getAllByTestId('household-row-name')
      .find((el) => el.textContent === 'Waiting Family')
    const nameCell = waitingNameEl?.closest('td')
    expect(nameCell?.className ?? '').not.toMatch(/border-l-\[3px\]/)
    expect(nameCell?.className ?? '').not.toMatch(/border-(red|amber|sky)-(400|500)/)
  })

  it('draws no heading for the unverified band, and still draws its rows', () => {
    // ⚠️ THE BAND IS ALIVE and still guards kindred#1982 -- `partyAttention`
    // is asserted to produce it right here, so a later reader can tell a
    // HIDDEN heading from a band that quietly stopped being produced. Only
    // the HEADING goes, on the owner's 2026-08-27 ruling.
    //
    // The parties themselves must not go with it. They render UNSECTIONED, in
    // place, rather than folded into `Settled` -- see the component's own
    // comment for why folding is the one option kindred#1982 forbids.
    const unverified = party({
      display_name: 'Unverified Family',
      unit_name: 'Ridge B',
      household_cm_id: 2000003,
      flags: {
        needs_private_bathroom: false,
        needs_power: false,
        needs_accommodation: true,
        accommodation_is_mandatory: false,
        has_infant: false,
      },
    })
    expect(partyAttention(unverified).level).toBe('unverified')

    render(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ display_name: 'Settled Family', unit_name: 'Ridge A' }), unverified]}
      />,
      { wrapper }
    )

    // The other sections keep their headings and their counts.
    expect(screen.getByText('Settled')).toBeInTheDocument()
    // The band's own heading is gone.
    expect(screen.queryByText('Fit not verified')).not.toBeInTheDocument()
    // Its party is not -- still one row per party, the unverified one included.
    const names = screen.getAllByTestId('household-row-name').map((n) => n.textContent)
    expect(names).toEqual(['Unverified Family', 'Settled Family'])
  })

  it('does not draw section headings when every party shares one state', () => {
    // An untouched adult weekend: heading the whole roster "Needs a cabin"
    // repeats what the banner already said.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'One', unit_name: '' }),
          party({ display_name: 'Two', unit_name: '', household_cm_id: 2000002 }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.queryByText('Needs a cabin')).not.toBeInTheDocument()
  })

  it('drops the Requests column entirely when no party has a request', () => {
    // Adult weekends do not fill the share fields; a dead column is worse
    // than no column.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            grain: 'person',
            display_name: 'Olivia Chen',
            children: [],
            share: {
              preference: 'unknown',
              preference_raw: '',
              proximity: [],
              request_text: '',
            },
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.queryByText('Requests')).not.toBeInTheDocument()
  })

  it('keeps the Requests column when any party answered', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ share: { preference: 'yes_share', proximity: ['with'] } })]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Requests')).toBeInTheDocument()
  })

  it('keeps the Requests column for a household whose only text is in a block', () => {
    // kindred#2330: 32 rostered 2026 households carry their ask ONLY in the
    // bunking-CSV lane, so `request_text` is blank for them while
    // `request_blocks` is not. Testing the joined column alone would drop the
    // column on a roster whose every request is one of those.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            share: {
              preference: 'unknown',
              preference_raw: '',
              proximity: [],
              request_text: '',
              request_blocks: [
                {
                  source_field: 'Share Bunk With',
                  authorship: 'family',
                  entries: [{ text: 'With the Garcia family', contributors: [] }],
                },
              ],
            },
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Requests')).toBeInTheDocument()
  })

  it('renders adults and children counts for a household party', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            display_name: 'The Johnson Family', // stale salutation, no longer rendered
            adults: [{ adult_number: 1, display_name: 'Samuel Johnson', relationship: 'Parent' }],
          }),
        ]}
      />,
      { wrapper }
    )
    // kindred#2084: the row's identity is the attending-adult list, not
    // `display_name` -- and it duplicates the members line below for a
    // single-adult household, so this reads the identity through its own
    // testid rather than `getByText`, which would find both.
    expect(screen.getByTestId('household-row-name')).toHaveTextContent('Samuel Johnson')
    expect(screen.queryByText('The Johnson Family')).not.toBeInTheDocument()
    expect(screen.getByText('1 adult · 1 child')).toBeInTheDocument()
    expect(screen.getByText('Emma Johnson (9.00)')).toBeInTheDocument()
  })

  it('counts the PEOPLE printed, not the bed number, for an infant household', () => {
    // kindred#2152: `composition()` prints the members it renders below, so it
    // must never read `party.party_size`. Since #2046 that field is a BED
    // count -- the server discounts a child under 18 months -- so here it says
    // 2 while three people are named. Whichever way this row drifted the two
    // lines would contradict each other on screen.
    //
    // This also pins why `composition()` does NOT call `partyHeadcount`
    // despite wanting the people number: it needs the adult and child figures
    // BROKEN OUT to build the string, and `partyHeadcount` returns only their
    // sum. Collapsing it would turn "1 adult · 2 children" into "3".
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            party_size: 2,
            adults: [{ adult_number: 1, display_name: 'Olivia Chen', relationship: 'Parent' }],
            children: [
              { person_cm_id: 1000010, display_name: 'Mateo Chen', age: 6, grade: 1 },
              { person_cm_id: 1000011, display_name: 'Ivy Chen', age: 0.11, grade: 0 },
            ],
            flags: {
              needs_private_bathroom: false,
              needs_power: false,
              needs_accommodation: false,
              accommodation_is_mandatory: false,
              has_infant: true,
            },
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('1 adult · 2 children')).toBeInTheDocument()
    expect(screen.queryByText('1 adult · 1 child')).not.toBeInTheDocument()
    expect(screen.queryByText('3')).not.toBeInTheDocument()
  })

  it('does not count a blank adult slot -- family_camp_adults is not a fixed five', () => {
    // Scan finding on kindred#2084: `composition()` counted `party.adults`
    // raw, inflating the figure shown right beside the (now-filtered)
    // identity label.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            adults: [
              { adult_number: 1, display_name: 'Samuel Johnson', relationship: 'Parent' },
              { adult_number: 2, display_name: '', relationship: '' },
            ],
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('1 adult · 1 child')).toBeInTheDocument()
    expect(screen.queryByText('2 adults · 1 child')).not.toBeInTheDocument()
  })

  it('drops a blank adult slot from the members line rather than a dangling separator', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            adults: [
              { adult_number: 1, display_name: 'Samuel Johnson', relationship: 'Parent' },
              { adult_number: 2, display_name: '', relationship: '' },
            ],
          }),
        ]}
      />,
      { wrapper }
    )
    const membersLine = screen.getByTestId('household-row-members')
    expect(membersLine).toHaveTextContent('Samuel Johnson · Emma Johnson (9.00)')
    expect(membersLine.textContent).not.toMatch(/,\s*·/)
  })

  it('renders age in CampMinder yy.mm format through displayCampMinderAge', () => {
    // kindred#2088: the row printed `String(child.age)` verbatim. Both
    // fractional and whole ages must go through the shared helper summer
    // already uses -- two-digit months, no leading-zero years.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            children: [
              { person_cm_id: 1000001, display_name: 'Noah', age: 1.5, grade: 0 },
              { person_cm_id: 1000002, display_name: 'Ava', age: 0.06, grade: 0 },
            ],
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Noah (1.50)')).toBeInTheDocument()
    expect(screen.getByText('Ava (0.06)')).toBeInTheDocument()
  })

  it('pluralises adults and children correctly', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            adults: [
              { adult_number: 1, display_name: 'Olivia Chen', relationship: 'Parent' },
              { adult_number: 2, display_name: 'Liam Garcia', relationship: 'Parent' },
            ],
            children: [
              { person_cm_id: 1000001, display_name: 'Olivia Chen', age: 9, grade: 4 },
              { person_cm_id: 1000003, display_name: 'Liam Garcia', age: 7, grade: 2 },
            ],
            party_size: 4,
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('2 adults · 2 children')).toBeInTheDocument()
  })

  it('renders a child of unknown age without a bare parenthesis', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            children: [
              { person_cm_id: 1000001, display_name: 'Emma Johnson', age: null, grade: null },
            ],
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
  })

  it('shows the assigned unit, or "Unassigned" when there is none', () => {
    const { rerender } = render(<HouseholdRosterTable year={2026} parties={[party()]} />, {
      wrapper,
    })
    expect(screen.getByText('Unassigned')).toBeInTheDocument()

    rerender(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ unit_code: 'ridge-a', unit_name: 'Ridge A' })]}
      />
    )
    expect(screen.getByText('Ridge A')).toBeInTheDocument()
  })

  it('marks a merged slot so staff know two rooms were combined', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ unit_name: 'Wawona', is_merged_slot: true })]}
      />,
      { wrapper }
    )
    // kindred#2177: the "two rooms combined" detail is on a reachable tooltip.
    const merged = screen.getByRole('button', { name: 'Merged' })
    expect(merged).not.toHaveAttribute('title')
    fireEvent.focus(merged)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Two rooms combined into one slot')
  })

  it('never nests an interactive control inside another one — checked by ROLE, not TAG (kindred#2222)', () => {
    // kindred#2177's structural guard, re-keyed for kindred#2222. The
    // original matched on the TAG (`button button`); re-keyed onto the
    // computed accessible ROLE instead — `getAllByRole('button')` catches
    // both a native `<button>` and an explicit `role="button"` element, so a
    // future regression that makes the wrapping cell itself an ARIA button
    // (without literally being a `<button>` tag) still trips this, where a
    // tag-only selector would not.
    const { container } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            is_returning: true,
            is_merged_slot: true,
            share: {
              preference: 'no_share',
              preference_raw: 'No, prefer not to share',
              proximity: [],
              request_text: '',
            },
          }),
        ]}
      />,
      { wrapper }
    )
    const roleButtons = within(container).getAllByRole('button')
    expect(roleButtons.length).toBeGreaterThan(0)
    for (const outer of roleButtons) {
      const nested = roleButtons.filter((el) => el !== outer && outer.contains(el))
      expect(nested).toHaveLength(0)
      expect(outer.querySelectorAll('[tabindex]:not([tabindex="-1"])')).toHaveLength(0)
    }
  })

  it('would still catch a bare tabIndex left on the row even without a role', () => {
    // The guard immediately above only walks INSIDE each `getAllByRole
    // ('button')` match -- `outer.querySelectorAll('[tabindex]...')`. A
    // `tabIndex` added directly to the wrapping `<tr>`, which never carries
    // a "button" role itself, sits outside every button's subtree and is
    // invisible to that loop entirely. Scanning the whole container instead
    // is what catches it: every element actually put into the tab order by
    // an EXPLICIT `tabindex` must also carry the button role -- a subset
    // check, not equality, because a native `<button>` is already focusable
    // without ever needing an explicit `tabindex` attribute at all (none of
    // this row's buttons carry one today, unlike `FamilyCard`'s draggable
    // control, which gets its `tabIndex` explicitly from dnd-kit).
    const { container } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            is_returning: true,
            is_merged_slot: true,
            share: {
              preference: 'no_share',
              preference_raw: 'No, prefer not to share',
              proximity: [],
              request_text: '',
            },
          }),
        ]}
      />,
      { wrapper }
    )
    const tabbable = Array.from(container.querySelectorAll('[tabindex]:not([tabindex="-1"])'))
    const roleButtons = within(container).getAllByRole('button')
    for (const el of tabbable) {
      expect(roleButtons).toContain(el)
    }
  })

  it('spells out the returning and first-time badges as visible words, with no title and no sr-only detail', () => {
    // kindred#2177 replaced `title` with visible text for these two badges,
    // since a `<button>`'s content model forbids the interactive tooltip
    // trigger used everywhere else on the board (kindred#2222: the badges
    // are a SIBLING of the row's own open control, not its child). A
    // closed-state `sr-only` detail sentence used to sit beside each badge
    // as well — kindred#2348 deleted it: no assistive tech reads this app
    // (`frontend/CLAUDE.md`), and the invisible-but-rendered text was what
    // let browser find-in-page match a sentence nothing on screen showed.
    // The visible word already IS the fact; nothing further belongs in the
    // DOM.
    const { rerender } = render(
      <HouseholdRosterTable year={2026} parties={[party({ is_returning: true })]} />,
      { wrapper }
    )
    expect(screen.getByText('Returning')).not.toHaveAttribute('title')
    expect(screen.getByText('Returning').tagName).toBe('SPAN')
    expect(screen.queryByText('(stayed with us before)')).not.toBeInTheDocument()

    rerender(<HouseholdRosterTable year={2026} parties={[party({ is_returning: false })]} />)
    expect(screen.getByText('First-time')).not.toHaveAttribute('title')
    expect(screen.queryByText('(first time at camp)')).not.toBeInTheDocument()
  })

  it('flags a returning family', () => {
    render(<HouseholdRosterTable year={2026} parties={[party({ is_returning: true })]} />, {
      wrapper,
    })
    expect(screen.getByText('Returning')).toBeInTheDocument()
  })

  it('marks a first-time family when is_returning is false', () => {
    render(<HouseholdRosterTable year={2026} parties={[party({ is_returning: false })]} />, {
      wrapper,
    })
    expect(screen.getByText('First-time')).toBeInTheDocument()
    expect(screen.queryByText('Returning')).not.toBeInTheDocument()
  })

  it('marks a first-time family when is_returning is undefined', () => {
    const p = party()
    delete p.is_returning
    render(<HouseholdRosterTable year={2026} parties={[p]} />, {
      wrapper,
    })
    expect(screen.getByText('First-time')).toBeInTheDocument()
    expect(screen.queryByText('Returning')).not.toBeInTheDocument()
  })

  // RECORDED SPEC CHANGE (kindred#2767, owner ruling 2026-09-23). This test
  // pinned SILENCE for an adult weekend guest, when the server never computed
  // `is_returning` at person grain. It does now -- any prior enrolled adult
  // session, by the guest's own id -- so the row states it.
  it.each([
    [true, 'Returning', 'First-time'],
    [false, 'First-time', 'Returning'],
  ])(
    'states returning status for an adult weekend guest (person grain, is_returning=%s)',
    (isReturning, shown, hidden) => {
      render(
        <HouseholdRosterTable
          year={2026}
          parties={[
            party({ grain: 'person', display_name: 'Olivia Chen', is_returning: isReturning }),
          ]}
        />,
        { wrapper }
      )
      expect(screen.getByText(shown)).toBeInTheDocument()
      expect(screen.queryByText(hidden)).not.toBeInTheDocument()
    }
  )

  it('shows the arrival ETA when the family gave one', () => {
    render(
      <HouseholdRosterTable year={2026} parties={[party({ arrival_eta: 'Friday around 4pm' })]} />,
      {
        wrapper,
      }
    )
    expect(screen.getByText('Friday around 4pm')).toBeInTheDocument()
  })

  it('renders a person-grain party for an adult weekend', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 1000004,
            display_name: 'Olivia Chen',
            adults: [{ adult_number: 1, display_name: 'Olivia Chen', relationship: '' }],
            children: [],
            party_size: 1,
          }),
        ]}
      />,
      { wrapper }
    )
    expect(screen.getByText('Olivia Chen')).toBeInTheDocument()
    expect(screen.getByText('1 adult')).toBeInTheDocument()
  })

  it('offers no medical reveal for a party that has no household', () => {
    // Adult weekends enrol the person directly, so `household_cm_id` is 0 and
    // there is nothing to look a narrative up by. The reveal would only ever
    // request /households/0/medical, so the row says what it knows instead.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 1000004,
            display_name: 'Olivia Chen',
            flags: {
              needs_private_bathroom: false,
              needs_power: false,
              needs_accommodation: false,
              accommodation_is_mandatory: false,
              has_infant: false,
            },
          }),
        ]}
      />,
      { wrapper }
    )
    // kindred#1889: a roster row carries chips only. The narrative — and any
    // trace that one exists — belongs to FamilyDetailsPanel, which shows one
    // household at a time. This row is one of 62 on the page.
    expect(screen.queryByRole('button', { name: /medical detail/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/medical/i)).not.toBeInTheDocument()
  })

  it('keeps household and person parties with colliding ids as distinct rows', () => {
    // The two grains number independently, so a household cm_id can equal a
    // person cm_id. A key built from only one of them would collapse the rows.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ household_cm_id: 7, person_cm_id: 0, display_name: 'The Johnson Family' }),
          party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 7,
            display_name: 'Olivia Chen',
            children: [],
          }),
        ]}
      />,
      { wrapper }
    )
    // kindred#2084: 'The Johnson Family' now also appears in the members
    // line for a single-adult household, so this reads each row's identity
    // through its own testid rather than `getByText`, which would find both.
    const names = screen.getAllByTestId('household-row-name').map((el) => el.textContent)
    expect(names).toEqual(['The Johnson Family', 'Olivia Chen'])
  })

  it('renders one table row per party, not collapsed into the header (kindred#2063)', () => {
    // `role="button"` on the row's own `<tr>` overrides the native `row`
    // role — `queryAllByRole('row')` had collapsed to 1 (the header alone),
    // and the four `<td>` cells lost their owning row.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Johnson Family', household_cm_id: 2000001 }),
          party({ display_name: 'Chen Family', household_cm_id: 2000002 }),
        ]}
      />,
      { wrapper }
    )
    // Header row + one row per party. Both parties share an attention
    // section here, so there is no extra section-heading row to account for.
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })
})

describe('HouseholdRosterTable — the row opens FamilyDetailsPanel (kindred#1996)', () => {
  // kindred#1889 made the row chips-only and moved the medical narrative to
  // FamilyDetailsPanel — but the row it did that to carried no way back to
  // the panel at all. These pin the reachability fix, not the panel's own
  // content, which FamilyDetailsPanel.test.tsx already covers.
  it('opens the panel when a roster row is clicked', async () => {
    render(<HouseholdRosterTable year={2026} parties={[party()]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: /The Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
    expect(screen.getByTestId('family-panel-backdrop')).toBeInTheDocument()
  })

  it('opens the panel from the keyboard, not just a pointer click', async () => {
    render(<HouseholdRosterTable year={2026} parties={[party()]} />, { wrapper })
    screen.getByRole('button', { name: /The Johnson Family/ }).focus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
  })

  it('opens the panel on Space, and stops the row from scrolling the page', () => {
    // Space's native behavior is "scroll the page a viewport" — the same key
    // that opens the panel. Without preventDefault(), a staff member tabbing
    // onto a row on the 62-row roster and pressing Space gets the panel AND
    // a full-viewport scroll.
    render(<HouseholdRosterTable year={2026} parties={[party()]} />, { wrapper })
    const row = screen.getByRole('button', { name: /The Johnson Family/ })
    row.focus()

    let keydownEvent: KeyboardEvent | undefined
    row.addEventListener('keydown', (event) => {
      keydownEvent = event
    })
    fireEvent.keyDown(row, { key: ' ' })

    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
    expect(keydownEvent?.defaultPrevented).toBe(true)
  })

  it('does not remount the panel when switching from one row to another', async () => {
    // Mirrors LodgingBoard's own guard (LodgingBoard.test.tsx): the panel is
    // unkeyed, so switching families updates it in place rather than sliding
    // it out and back in. This is also the row-specific trap the issue calls
    // out — a naive `<tr>` click handler can read as dead space to
    // `useDismissOnDeadSpace` and fight the reopen instead of switching.
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({ display_name: 'Johnson Family', household_cm_id: 2000001 }),
          party({ display_name: 'Chen Family', household_cm_id: 2000002 }),
        ]}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    const first = screen.getByTestId('family-details-panel')

    await userEvent.click(screen.getByRole('button', { name: /Chen Family/ }))
    const second = screen.getByTestId('family-details-panel')

    expect(second).toBe(first)
    expect(second).toHaveTextContent('Chen Family')
    expect(second).toHaveClass('animate-slide-in-right')
  })

  it('closes the panel on a dead-space click once the dismissal listener attaches', async () => {
    render(<HouseholdRosterTable year={2026} parties={[party()]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: /The Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-in-right')

    // `useDismissOnDeadSpace` attaches its listener a macrotask after the
    // panel opens (see its own docstring) — let it, or this would pass for
    // the wrong reason: nothing listening yet, rather than the guard working.
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.click(document.body)
    expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
  })
})

describe('HouseholdRosterTable — clears a stale selection (kindred#2062)', () => {
  // A weekend switch re-renders this table with a different `parties` prop
  // but never unmounts it, so the previously-open household stayed open over
  // the new weekend's roster — including its `FamilyDetailsPanel`, which
  // shows a medical narrative that no longer belongs to anyone on screen.
  it('closes the panel when the selected party is no longer in parties', async () => {
    const { rerender } = render(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ display_name: 'Johnson Family', household_cm_id: 2000001 })]}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(
      <HouseholdRosterTable
        year={2026}
        parties={[party({ display_name: 'Chen Family', household_cm_id: 2000002 })]}
      />
    )
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })

  // The trap: a refetch that returns the SAME parties (new array identity,
  // same content) must not close a panel out from under whoever has it open.
  it('keeps the panel open when parties refetches with the same content', async () => {
    const makeParties = () => [party({ display_name: 'Johnson Family', household_cm_id: 2000001 })]
    const { rerender } = render(<HouseholdRosterTable year={2026} parties={makeParties()} />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(<HouseholdRosterTable year={2026} parties={makeParties()} />)
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
  })
})

describe('HouseholdRosterTable — closes the panel all the way to the ORIGINAL parties (kindred#2137 bug 1)', () => {
  // The #2062 tests above stop at ONE rerender: B replaces A and the panel
  // closes. That passes against the broken implementation just as well as
  // the fixed one. The actual bug only shows up on a THIRD rerender that
  // returns to the roster the panel was originally opened against: without
  // clearing the stored selection, `partyKey` matches again and the panel
  // silently reopens with no click, re-issuing a real medical fetch for a
  // household nobody asked to see.
  it('does not resurrect the panel when the party reappears (A -> B -> A)', async () => {
    const johnson = party({ display_name: 'Johnson Family', household_cm_id: 2000001 })
    const chen = party({ display_name: 'Chen Family', household_cm_id: 2000002 })
    const { rerender } = render(<HouseholdRosterTable year={2026} parties={[johnson]} />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    // B: Johnson drops out of the roster (a weekend switch).
    rerender(<HouseholdRosterTable year={2026} parties={[chen]} />)
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()

    // A: back to a roster that once again contains Johnson (switching back
    // to the first weekend, already cached this session). This is the bug.
    rerender(<HouseholdRosterTable year={2026} parties={[johnson]} />)
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })
})

describe('HouseholdRosterTable — reflects the live party, not the one captured at click time (kindred#2137 bug 3)', () => {
  it('shows the freshly assigned cabin after an optimistic placement', async () => {
    const johnson = party({
      display_name: 'Johnson Family',
      household_cm_id: 2000001,
      unit_code: 'cedar-1',
      unit_name: 'Cedar 1',
    })
    const { rerender } = render(<HouseholdRosterTable year={2026} parties={[johnson]} />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toHaveTextContent('Cedar 1')

    // A drag placement elsewhere (`dragPlacement.ts`'s `applyPlacement`)
    // returns a NEW party object with a changed `unit_code`/`unit_name`, kept
    // at the same `partyKey`. The panel must show the new cabin, not the
    // object captured when the row was clicked.
    const movedJohnson = { ...johnson, unit_code: 'ridge-a', unit_name: 'Ridge A' }
    rerender(<HouseholdRosterTable year={2026} parties={[movedJohnson]} />)
    expect(screen.getByTestId('family-details-panel')).toHaveTextContent('Ridge A')
    expect(screen.getByTestId('family-details-panel')).not.toHaveTextContent('No cabin yet')
  })
})

describe('HouseholdRosterTable — clears the selection on a SESSION change (kindred#2138)', () => {
  // #2062's guard only clears `selected` when the household stops matching
  // `partyKey` — and `partyKey` carries no session dimension (partyKey.ts).
  // A household enrolled in BOTH weekends still matches after the switch, so
  // the #2062 tests above (which use a party that disappears) pass without
  // ever exercising this path. This one keeps the same household in
  // `parties` across the rerender and changes only `sessionCmId`.
  it('closes the panel on a session change even though the same household is still in parties', async () => {
    const johnsonInBothWeekends = () => [
      party({ display_name: 'Johnson Family', household_cm_id: 2000001 }),
    ]
    const { rerender } = render(
      <HouseholdRosterTable year={2026} sessionCmId={101} parties={johnsonInBothWeekends()} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    // Same household, same partyKey — a different weekend's roster.
    rerender(
      <HouseholdRosterTable year={2026} sessionCmId={202} parties={johnsonInBothWeekends()} />
    )
    expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
  })

  // The companion trap to #2062's own: a rerender that keeps the SAME
  // session must not close a panel out from under whoever has it open, even
  // when `parties` is a fresh array identity from a refetch.
  it('keeps the panel open when the session is unchanged, even across a parties refetch', async () => {
    const makeParties = () => [party({ display_name: 'Johnson Family', household_cm_id: 2000001 })]
    const { rerender } = render(
      <HouseholdRosterTable year={2026} sessionCmId={101} parties={makeParties()} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

    rerender(<HouseholdRosterTable year={2026} sessionCmId={101} parties={makeParties()} />)
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
  })
})

describe('HouseholdRosterTable — the actual medical fetch (kindred#2139)', () => {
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
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            display_name: 'Johnson Family',
            household_cm_id: 2000001,
            flags: { needs_private_bathroom: true },
          }),
        ]}
      />,
      { wrapper }
    )
    expect(mockFetchHouseholdMedical).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: /Johnson Family/ }))

    await waitFor(() => {
      expect(mockFetchHouseholdMedical).toHaveBeenCalledWith(expect.anything(), 2026, 2000001)
    })
    expect(
      await screen.findByText('Grandmother cannot manage the walk at night.')
    ).toBeInTheDocument()
  })

  it('never fetches for a party with no household to look up', async () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={[
          party({
            grain: 'person',
            household_cm_id: 0,
            person_cm_id: 1000004,
            display_name: 'Olivia Chen',
          }),
        ]}
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()
    expect(mockFetchHouseholdMedical).not.toHaveBeenCalled()
  })
})

/** The row's own identity label (kindred#2084: attending adults, not `display_name`). */
function visibleRowNames(): Array<string | null> {
  return screen.getAllByTestId('household-row-name').map((el) => el.textContent)
}

describe('HouseholdRosterTable — filters by housing need (kindred#2251)', () => {
  // Each override carries its own `adults` entry with a name distinct from
  // the household `display_name` -- `partyIdentityLabel` renders the
  // ATTENDING ADULTS, not `display_name` (kindred#2084), so `visibleRowNames`
  // above is what these tests assert against.
  const bathroomFamily = party({
    display_name: 'Bathroom Family',
    household_cm_id: 2000010,
    adults: [{ adult_number: 1, display_name: 'Bathroom Parent', relationship: 'Parent' }],
    flags: {
      needs_private_bathroom: true,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  })
  const powerFamily = party({
    display_name: 'Power Family',
    household_cm_id: 2000011,
    adults: [{ adult_number: 1, display_name: 'Power Parent', relationship: 'Parent' }],
    flags: {
      needs_private_bathroom: false,
      needs_power: true,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  })
  const infantFamily = party({
    display_name: 'Infant Family',
    household_cm_id: 2000012,
    adults: [{ adult_number: 1, display_name: 'Infant Parent', relationship: 'Parent' }],
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: true,
    },
  })
  const fridgeFamily = party({
    display_name: 'Fridge Family',
    household_cm_id: 2000014,
    adults: [{ adult_number: 1, display_name: 'Fridge Parent', relationship: 'Parent' }],
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_fridge: true,
      needs_step_free: false,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  })
  const stepFreeFamily = party({
    display_name: 'Step Free Family',
    household_cm_id: 2000015,
    adults: [{ adult_number: 1, display_name: 'Step Free Parent', relationship: 'Parent' }],
    flags: {
      needs_private_bathroom: false,
      needs_power: false,
      needs_fridge: false,
      needs_step_free: true,
      needs_accommodation: false,
      accommodation_is_mandatory: false,
      has_infant: false,
    },
  })
  const noNeedsFamily = party({
    display_name: 'No Needs Family',
    household_cm_id: 2000013,
    adults: [{ adult_number: 1, display_name: 'No Needs Parent', relationship: 'Parent' }],
  })

  it('offers one toggle per flag AccessibilityFlagList already renders', () => {
    render(<HouseholdRosterTable year={2026} parties={[bathroomFamily, powerFamily]} />, {
      wrapper,
    })
    expect(screen.getByRole('button', { name: 'Accommodation' })).toBeInTheDocument()
    // "Bathroom in unit", not "Private bathroom" -- the chip's word now comes
    // from `NEED_GLYPHS`, and kindred#2501 moved the rule to presence.
    expect(screen.getByRole('button', { name: 'Bathroom in unit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Power' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fridge' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Step-free' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Infant in party' })).toBeInTheDocument()
  })

  it('renders a chip for every NEED_FILTER_OPTIONS entry, so a fifth need needs no edit here', () => {
    // The list is DERIVED from `NEED_GLYPHS` (see AccessibilityFlagList).
    // Asserting against the constant rather than six literals is what makes a
    // future fifth graded need surface on this toolbar automatically.
    render(<HouseholdRosterTable year={2026} parties={[bathroomFamily, powerFamily]} />, {
      wrapper,
    })
    for (const option of NEED_FILTER_OPTIONS) {
      expect(screen.getByRole('button', { name: option.label })).toBeInTheDocument()
    }
    for (const glyph of NEED_GLYPHS) {
      expect(screen.getByRole('button', { name: glyph.label })).toBeInTheDocument()
    }
  })

  it('narrows the roster to the fridge need (kindred#2224)', async () => {
    // Six 2026 households ask for a fridge; before this the roster had no way
    // to find them at all.
    render(
      <HouseholdRosterTable year={2026} parties={[fridgeFamily, powerFamily, noNeedsFamily]} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Fridge' }))
    expect(visibleRowNames()).toEqual(['Fridge Parent'])
  })

  it('narrows the roster to the step-free need (kindred#2438)', async () => {
    render(
      <HouseholdRosterTable year={2026} parties={[stepFreeFamily, powerFamily, noNeedsFamily]} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Step-free' }))
    expect(visibleRowNames()).toEqual(['Step Free Parent'])
  })

  it('narrows the roster to parties matching the selected need', async () => {
    render(
      <HouseholdRosterTable year={2026} parties={[bathroomFamily, powerFamily, noNeedsFamily]} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    expect(visibleRowNames()).toEqual(['Power Parent'])
  })

  it('marks the active toggle pressed, and clears it back to the full roster on a second click', async () => {
    render(<HouseholdRosterTable year={2026} parties={[powerFamily, noNeedsFamily]} />, {
      wrapper,
    })
    const powerToggle = screen.getByRole('button', { name: 'Power' })
    expect(powerToggle).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(powerToggle)
    expect(powerToggle).toHaveAttribute('aria-pressed', 'true')
    expect(visibleRowNames()).toEqual(['Power Parent'])

    await userEvent.click(powerToggle)
    expect(powerToggle).toHaveAttribute('aria-pressed', 'false')
    expect(visibleRowNames().sort()).toEqual(['No Needs Parent', 'Power Parent'])
  })

  it('is an OR across two selected needs, not an AND', async () => {
    render(
      <HouseholdRosterTable year={2026} parties={[powerFamily, infantFamily, noNeedsFamily]} />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    await userEvent.click(screen.getByRole('button', { name: 'Infant in party' }))

    // Neither family has BOTH flags -- an AND filter would show zero rows.
    expect(visibleRowNames().sort()).toEqual(['Infant Parent', 'Power Parent'])
  })

  it('reports a filtered-empty roster distinctly from an actually-empty one', async () => {
    render(<HouseholdRosterTable year={2026} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    expect(screen.queryByText('No one is enrolled for this weekend.')).not.toBeInTheDocument()
    expect(screen.getByText(/No one matches the selected housing needs/)).toBeInTheDocument()
  })

  it('does not warn about historical data on the current season', async () => {
    render(<HouseholdRosterTable year={2026} parties={[powerFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    expect(screen.queryByText(/2026 season/)).not.toBeInTheDocument()
  })

  it('does not warn on a historical season when the selected need has real history (accommodation)', async () => {
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Accommodation' }))
    expect(screen.queryByText(/2026 season/)).not.toBeInTheDocument()
  })

  it('does not warn for fridge or step-free either — they share accommodation\u2019s provenance', async () => {
    // NOT a 2026-only column, unlike bathroom/power. Both are derived in the
    // Go sync from the accommodation NARRATIVE (`accommodationExplainFieldNames`
    // in `pocketbase/sync/family_camp_derived.go`), whose source fields existed
    // in earlier seasons — which is the same reason `needs_accommodation` is
    // excluded from `HISTORICAL_GAP_KEYS`. Adding the two new chips to the gap
    // set would show a caveat that is false about them.
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Fridge' }))
    await userEvent.click(screen.getByRole('button', { name: 'Step-free' }))
    expect(screen.queryByText(/2026 season/)).not.toBeInTheDocument()
    expect(screen.queryByText(/missing data/i)).not.toBeInTheDocument()
  })

  it('warns that private-bathroom/power data does not exist before the 2026 season (kindred#2251 caveat)', async () => {
    // family-camp-grain-campaign.md Trap 1 / D2: needs_private_bathroom and
    // needs_power are 0 for every pre-2026 row. An empty result here must not
    // read as "nobody needed it" -- it is "we never asked the question yet."
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    expect(screen.getByText(/2026 season/)).toBeInTheDocument()
    expect(screen.getByText(/missing data/i)).toBeInTheDocument()
  })

  it('warns that the infant chip has no historical data either, since it can only ever be empty (kindred#2251 D18)', async () => {
    // D18: has_infant is 0 on all 3,923 family_camp_registrations rows across
    // all ten years -- the chip is a permanent no-match, not a bathroom/power-
    // style 2026-only gap. Folding it into the same caveat set means a pre-
    // 2026 click explains itself instead of silently landing on the generic
    // zero-match empty state with no context.
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Infant in party' }))
    expect(screen.getByText(/missing data/i)).toBeInTheDocument()
  })

  it('names the infant question in that caveat, not the bathroom/power one it did not filter on', async () => {
    // Routing infant through the banner is only worth anything if the banner
    // says something true about infants. The bathroom/power sentence is both
    // irrelevant to a click on this chip and wrong about it -- has_infant is
    // 0 in 2026 as well, so "only recorded starting the 2026 season" does not
    // describe this flag at any year.
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Infant in party' }))
    const caveat = screen.getByText(/missing data/i)
    expect(caveat.textContent).toMatch(/infant/i)
    expect(caveat.textContent).not.toMatch(/private bathroom/i)
  })

  it('keeps the bathroom/power caveat wording when one of those is selected alongside infant', async () => {
    // The 2026-column sentence is the approved copy for the flags it was
    // written for, and stays exactly as it shipped whenever one of them is
    // active -- the infant branch must not swallow it.
    render(<HouseholdRosterTable year={2024} parties={[noNeedsFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    await userEvent.click(screen.getByRole('button', { name: 'Infant in party' }))
    expect(screen.getByText(/2026 season/)).toBeInTheDocument()
  })

  it('warns on a historical season even when the OR filter still finds matches', async () => {
    // The caveat is about the BATHROOM/POWER signal specifically, which is
    // silently incomplete even when the combined OR result is non-empty.
    render(<HouseholdRosterTable year={2025} parties={[infantFamily]} />, { wrapper })
    await userEvent.click(screen.getByRole('button', { name: 'Power' }))
    await userEvent.click(screen.getByRole('button', { name: 'Infant in party' }))
    expect(visibleRowNames()).toEqual(['Infant Parent'])
    expect(screen.getByText(/2026 season/)).toBeInTheDocument()
  })

  // The companion trap to the kindred#2138 panel-reset tests above
  // (:850-919): a filter chosen on one weekend must not silently keep
  // narrowing the roster after staff switch to a different weekend.
  // `sessionCmId` is the only thing that changes across the rerender --
  // same component instance, same `parties` shape -- mirroring how those
  // tests isolate the session-change path from a household dropping out of
  // `parties` entirely.
  it('clears the selected-needs filter on a session change (kindred#2138 companion)', async () => {
    const rosterForEitherWeekend = () => [powerFamily, noNeedsFamily]
    const { rerender } = render(
      <HouseholdRosterTable year={2026} sessionCmId={101} parties={rosterForEitherWeekend()} />,
      { wrapper }
    )
    const powerToggle = screen.getByRole('button', { name: 'Power' })
    await userEvent.click(powerToggle)
    expect(powerToggle).toHaveAttribute('aria-pressed', 'true')
    expect(visibleRowNames()).toEqual(['Power Parent'])

    // A weekend switch -- staff picks a different session from the switcher.
    rerender(
      <HouseholdRosterTable year={2026} sessionCmId={202} parties={rosterForEitherWeekend()} />
    )

    expect(screen.getByRole('button', { name: 'Power' })).toHaveAttribute('aria-pressed', 'false')
    expect(visibleRowNames().sort()).toEqual(['No Needs Parent', 'Power Parent'])
  })
})

// The roster export affordance's placement and gating (kindred#2433 §4.6).
// The button's own behaviour is covered in RosterExportButton.test.tsx; what
// this block pins is that the table only offers it where it can succeed.
describe('roster export button', () => {
  const exportParties = [party({ display_name: 'Settled Family', unit_name: 'Ridge A' })]

  it('offers the export on a family weekend to someone who can manage lodging', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={exportParties}
        sessionCmId={1000001}
        sessionType="family"
        canManage
      />,
      { wrapper }
    )
    expect(screen.getByRole('button', { name: /export roster/i })).toBeInTheDocument()
  })

  // Gated in the UI as well as at the API: the endpoint requires
  // bunking.manage, so showing the button to a read-only viewer offers an
  // action whose only outcome is a 403.
  it('hides the export from a viewer without bunking.manage', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={exportParties}
        sessionCmId={1000001}
        sessionType="family"
        canManage={false}
      />,
      { wrapper }
    )
    expect(screen.queryByRole('button', { name: /export roster/i })).not.toBeInTheDocument()
  })

  it('hides the export on an adult weekend', () => {
    render(
      <HouseholdRosterTable
        year={2026}
        parties={exportParties}
        sessionCmId={1000001}
        sessionType="adult"
        canManage
      />,
      { wrapper }
    )
    expect(screen.queryByRole('button', { name: /export roster/i })).not.toBeInTheDocument()
  })

  // The props are optional and default to "no export", matching sessionCmId's
  // own default — most tests in this file render one weekend and never pass
  // them, and none of them should sprout a button.
  it('hides the export when the new props are not supplied at all', () => {
    render(<HouseholdRosterTable year={2026} parties={exportParties} />, { wrapper })
    expect(screen.queryByRole('button', { name: /export roster/i })).not.toBeInTheDocument()
  })
})

describe('HouseholdRosterTable — the weekend type reaches the panel (kindred#2759)', () => {
  it('opens an adult guest on the Jotform section', async () => {
    const guest = party({
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: 1000004,
      display_name: 'Olivia Chen',
      children: [],
      bunking_request: { state: 'request', current_text: 'Emma Johnson' },
    })
    render(<HouseholdRosterTable year={2026} parties={[guest]} sessionType="adult" />, {
      wrapper,
    })
    await userEvent.click(screen.getByRole('button', { name: /Olivia Chen/ }))
    expect(screen.getByRole('button', { name: 'Bunking request (Jotform)' })).toBeInTheDocument()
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

describe('HouseholdRosterTable — an adult weekend guest’s panel', () => {
  it('switches to a cabin-mate, one a filter has hidden from the table included', async () => {
    const parties = [{ ...PILAR, flags: { needs_power: true } }, KATYA]
    render(
      <HouseholdRosterTable
        year={2026}
        parties={parties}
        units={[{ unit_id: 'u1', code: 'cedar-1', name: 'Cedar 1' } as LodgingUnitRow]}
        sessionType="adult"
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: /^Power/ }))
    expect(screen.queryByText('Katya Popescu')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Pilar Birdsong' }))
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
