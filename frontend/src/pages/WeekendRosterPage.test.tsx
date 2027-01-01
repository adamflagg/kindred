/**
 * /weekend/:sessionRef/:view? — one weekend's roster.
 *
 * The weekend comes from the URL now, as a summer session does. Choosing
 * between weekends belongs to the lander; this page's title doubles as the
 * switcher, mirroring the summer session header.
 */
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The page's two real lazy chunks, loaded before any test's clock starts. A cold
// import can outlast `waitFor`'s one second on a busy machine, and the first test
// to wait for the board or the map would then fail on the import, not the page.
import '../components/weekend/LodgingBoard'
import '../components/weekend/LodgingMap'
import WeekendRosterPage from './WeekendRosterPage'
import { standInAppHeader } from '../test/appHeader'
import { lineageMap } from '../test/lineageFixtures'
import { seasonIndex, type SeasonIndexState } from '../utils/sessionForSeason'
import { stubWindowReportError } from '../test/test-helpers'
import { storeSessionNames } from '../test/sessionNames'

storeSessionNames()

const sessionsQuery = {
  data: undefined as unknown,
  isLoading: false,
  isFetched: false,
  error: null as Error | null,
  refetch: vi.fn(),
}
const rosterQuery = {
  data: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
  refetch: vi.fn(),
}
let friendGroups: { data: unknown; error: Error | null }

let openedCmId: number | null = null

vi.mock('../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => sessionsQuery,
  useWeekendRoster: (_year: number, sessionCmId: number | null) => {
    openedCmId = sessionCmId
    return rosterQuery
  },
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
  // Opening `FamilyDetailsPanel` for real (kindred#2650's family-name click)
  // mounts `HouseholdHistorySection`, which calls this unconditionally.
  useHouseholdJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))

// The Groups tab (kindred#1913) is a real React Query hook, and these page
// tests deliberately render without a QueryClientProvider — every other data
// hook here is mocked for the same reason. The tab strip reads only the count.
// The printed sheet repeats every unit name, which would make the board's own
// text ambiguous here; PrintableLodgingBoard.test.tsx covers its content.
// `printSuspends` holds the sheet in a never-settling load, as a slow chunk would.
let printSuspends = false
const NEVER = new Promise<never>(() => {})
let seasons: SeasonIndexState
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: seasons, error: new Error('no map'), retry: vi.fn() }),
}))

vi.mock('../components/weekend/PrintableLodgingBoard', () => ({
  PrintableLodgingBoard: () => {
    if (printSuspends) throw NEVER
    return <div data-testid="printable-lodging-board" />
  },
}))

vi.mock('../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({ isLoading: false, ...friendGroups }),
  useFriendGroupMutations: () => ({
    createGroup: vi.fn(),
    updateGroup: vi.fn(),
    updateGroupAsync: vi.fn().mockResolvedValue({}),
    deleteGroup: vi.fn(),
    isPending: false,
  }),
}))

let currentYear = 2026
vi.mock('../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025],
  }),
  useYear: () => currentYear,
}))

// Scenario creation (POST /api/scenarios, kindred#2021) reaches
// `useApiWithAuth` and `useQueryClient` through `useCreateScenario` — kept
// stubbed here even though `useScenario` below is fully mocked, since a
// real AuthProvider is otherwise required for `useApiWithAuth` to resolve.
// Without them every test in the file dies on "useAuth must be used within
// an AuthProvider".
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// Same reason, new since kindred#2538: WeekendScenarioPicker now keeps
// ScenarioManagementModal MOUNTED so its close can play an exit fade, and that
// modal calls `useSyncStatusAPI`, which calls `useAuth`. The dialog's query is
// gated on `isOpen`, but the hook itself still runs at the permanent mount --
// so without this stub every test in the file dies on "useAuth must be used
// within an AuthProvider", exactly as the note above describes. The real app
// always has the provider (App.tsx wraps everything in AuthProvider); this
// file's convention is to stub the auth-touching hooks rather than mount one.
vi.mock('../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({ data: undefined }),
}))

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

// The board mounts `useLodgingPlacement`, which mounts a real `useMutation` —
// and that reaches for a QueryClient through react-query's own internals,
// which the `useQueryClient` stub above does not satisfy. These files are
// about layout, navigation and the scenario picker; drag placement has its own
// tests in `components/weekend/LodgingBoard.drag.test.tsx`.
// kindred#2759 follow-up: the board reads the Jotform queue for its write-in
// picker (adult weekend, bunking.manage). An auth-touching query hook, stubbed
// here like the others; the picker has its own tests in writeInJotform.test.tsx.
// The Requests tab (kindred#2828 ruling 2026-09-25) reads the weekend's queue
// for its count, and renders the queue itself; both are stubbed, the queue's
// own behaviour being pinned in `components/admin/lodging/JotformQueue*.test.tsx`.
const jotformWeekendQueue = vi.fn()
vi.mock('../hooks/useJotformAdmin', () => ({
  useJotformQueue: () => ({ data: undefined, isLoading: false, error: null }),
  useJotformWeekendQueue: (...args: unknown[]) => jotformWeekendQueue(...args) as unknown,
}))
vi.mock('../components/admin/lodging/JotformQueue', () => ({
  JotformQueue: (props: { year: number; sessionCmId: number; scenario: string }) => (
    <div data-testid="requests-queue">{`${String(props.sessionCmId)}|${props.scenario}`}</div>
  ),
}))

vi.mock('../hooks/useLodgingPlacement', () => ({
  useLodgingPlacement: () => ({ move: vi.fn(() => Promise.resolve()), isMoving: false }),
}))
vi.mock('../hooks/useSpaceSwap', () => ({
  useSpaceSwap: () => ({ swap: vi.fn(() => Promise.resolve()) }),
}))

// Same reason, same board: the reserve/release control mounts a real
// `useMutation` too. Its gate is pinned in
// `components/weekend/LodgingBoard.availability.test.tsx`.
vi.mock('../hooks/useUnitAvailability', () => ({
  useUnitAvailability: () => ({
    setAvailability: vi.fn(() => Promise.resolve()),
    pendingUnitId: '',
  }),
}))

// Same reason, same board: the merge handle and split control mount a real
// `useMutation` too. Their gate is pinned in
// `components/weekend/LodgingBoard.merge.test.tsx`.
// The "Push write-ins" badge became a real React Query hook when it stopped
// counting the board's own write-ins and started reading the server's report
// of what a push would actually write (owner ruling 2026-08-28). Same reason
// as the placement/availability/merge mocks above: a real `useQuery` reaches
// for a QueryClient through react-query's own internals, which the
// `useQueryClient` stub does not satisfy. The badge itself is pinned in
// `components/weekend/PushWriteInsEntry.test.tsx`.
vi.mock('../hooks/usePushPreview', () => ({
  usePushPreview: () => ({ data: undefined, isPending: false, error: null }),
}))

// Same reasoning as usePushPreview above: a real useQuery/useMutation here
// reaches for react-query internals this file's own top-level
// `@tanstack/react-query` mock does not satisfy. The chip's own behaviour
// (count derivation, RBAC gate) is pinned in
// `components/weekend/CabinWeekendEntry.test.tsx`; this file only proves the
// page threads its own `selectedCmId`/`canManageLodging` into it correctly.
const attributionQuery = vi.fn()
vi.mock('../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: () => attributionQuery(),
}))

vi.mock('../hooks/useUnitMerge', () => ({
  useUnitMerge: () => ({
    setCombined: vi.fn(() => Promise.resolve()),
    pendingUnitId: null,
  }),
}))

// Board notes mount a scope around the board. Its data layer has its own
// suite (hooks/useSubjectNotes.test.tsx); these page tests render without a
// QueryClientProvider, so it is stubbed like every other hook here.
const subjectNotesSpy = vi.fn()
vi.mock('../hooks/useSubjectNotes', () => ({
  useSubjectNotes: (args: unknown) => {
    subjectNotesSpy(args)
    return { data: { notes: [] } }
  },
  useSaveSubjectNote: () => ({ mutateAsync: vi.fn() }),
  usePromoteSubjectNote: () => ({ mutateAsync: vi.fn() }),
}))

// The page reads the global ScenarioContext to resolve which plan the roster
// is being read in (#1967). These tests are about layout and navigation, so
// the mock stays in production mode throughout — the picker's own behaviour
// lives in `WeekendRosterPage.scenario.test.tsx`.
vi.mock('../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/useScenario')>()
  return {
    ...actual,
    useScenario: () => ({
      currentScenario: null,
      isProductionMode: true,
      scenarios: [],
      isLoading: false,
      isMutating: false,
      error: null,
      loadScenarios: vi.fn(),
      createScenario: vi.fn(),
      selectScenario: vi.fn(),
      updateScenario: vi.fn(),
      deleteScenario: vi.fn(),
      clearScenario: vi.fn(),
    }),
  }
})

// Admin and bunking.manage are tracked separately: the point of the lodging
// link's gate is that a non-admin holding bunking.manage still gets it.
let isAdmin = true
let permissions = new Set<string>()

vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin,
    permissions: [...permissions],
    hasPermission: (p: string) => isAdmin || permissions.has(p),
    hasAnyPermission: (...ps: string[]) => isAdmin || ps.some((p) => permissions.has(p)),
  }),
}))

// Pass-through spies on the two expensive derivations the header needs for
// its tab counts. Both build a whole model to read a length — `countBoardSlots`
// indexes the entire board, `countMapUnits` builds the board AND the map model
// — so calling them on every render is real work, on every tab, whether or not
// the board or map is mounted.
const countBoardSlotsSpy = vi.fn()
const countMapUnitsSpy = vi.fn()

vi.mock('../components/weekend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/weekend')>()
  return {
    ...actual,
    countBoardSlots: (...args: Parameters<typeof actual.countBoardSlots>) => {
      countBoardSlotsSpy()
      return actual.countBoardSlots(...args)
    },
    countMapUnits: (...args: Parameters<typeof actual.countMapUnits>) => {
      countMapUnitsSpy()
      return actual.countMapUnits(...args)
    },
  }
})

// A toggle, not a permanent throw — `describe('tab-level error isolation')`
// below is the only place this flips true. `LodgingBoard` is imported by
// DIRECT PATH in WeekendRosterPage.tsx (#1964), so mocking it here has to
// mirror that path rather than going through the barrel above.
let lodgingBoardShouldThrow = false

vi.mock('../components/weekend/LodgingBoard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/weekend/LodgingBoard')>()
  return {
    ...actual,
    LodgingBoard: (props: Parameters<typeof actual.LodgingBoard>[0]) => {
      // Deliberately NOT a chunk-load-error message (see `chunkLoadError.ts`)
      // — that path auto-reloads the page in `ErrorBoundary`, which this test
      // isn't about. Any panel crash should stay scoped to its own tab.
      if (lodgingBoardShouldThrow) throw new Error('Board render failed')
      return <actual.LodgingBoard {...props} />
    },
  }
})

// The `useNavigate` spy this file used to install has been removed on purpose.
// The view now lives in the URL, so a spy would have asserted that the page
// ASKED to navigate while the page it rendered stayed on the old tab — the
// exact disagreement these tests exist to catch. A real MemoryRouter plus a
// location probe asserts where the app actually ended up.

// Hoisted to file scope (rather than local to `the view in the URL`) — the
// code-splitting tests below need a unit to assert Housing renders, same as
// the URL-view tests already do.
const ONE_UNIT = {
  year: 2026,
  session_cm_id: 1000001,
  parties: [],
  counts: {},
  units: [
    {
      unit_id: 'u1',
      code: 'ridge-a',
      name: 'Ridge A',
      area_code: 'RIDGE',
      area_name: 'Ridge Side',
      sleeps: 5,
      is_confirmed: true,
      is_container: false,
      is_family_available: true,
    },
  ],
}

const FAMILY_CAMP_1 = {
  session_id: 'sess_1',
  session_cm_id: 1000001,
  name: 'Family Camp 1: Memorial Day Weekend',
  session_type: 'family',
  start_date: '2026-05-22 07:00:00.000Z',
  end_date: '2026-05-25 07:00:00.000Z',
}

const WOMENS = {
  session_id: 'sess_2',
  session_cm_id: 1000002,
  name: "Women's Weekend",
  session_type: 'adult',
  start_date: '2026-10-15 07:00:00.000Z',
  end_date: '2026-10-18 07:00:00.000Z',
}

function LocationProbe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="search">{location.search}</div>
      <button
        type="button"
        onClick={() => {
          void navigate(-1)
        }}
      >
        probe-back
      </button>
    </>
  )
}

const NO_SEASONS = seasonIndex(lineageMap([]), [])
/** 2025's weekends beside the two of 2026: one renamed since, one that did not run again. */
const TWO_SEASONS = seasonIndex(
  lineageMap([
    { year: 2025, cm_id: 1000009, key: 'WOMENS' },
    { year: 2025, cm_id: 1000008, type: 'adult' },
    { year: 2026, cm_id: 1000001, type: 'family' },
    { year: 2026, cm_id: 1000002, key: 'WOMENS' },
  ]),
  [
    { year: 2025, cm_id: 1000009, name: 'Autumn Gathering', session_type: 'adult' },
    { year: 2025, cm_id: 1000008, name: "Men's Weekend: Lake", session_type: 'adult' },
  ]
)

function pageAt(ref = '1000001', view = '', search = '') {
  const path = `/weekend/${ref}${view === '' ? '' : `/${view}`}${search}`
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  )
}

function renderPage(ref = '1000001', view = '', search = '') {
  return render(pageAt(ref, view, search))
}

/** The `<header>` landmark, for assertions about the header's own container. */
function renderHeader(ref = '1000001') {
  renderPage(ref)
  return screen.getByRole('banner')
}

beforeEach(() => {
  seasons = NO_SEASONS
  currentYear = 2026
  openedCmId = null
  isAdmin = true
  permissions = new Set()
  sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS] }
  sessionsQuery.isLoading = false
  sessionsQuery.error = null
  sessionsQuery.isFetched = false
  sessionsQuery.refetch.mockReset()
  rosterQuery.data = { year: 2026, session_cm_id: 1000001, parties: [], units: [], counts: {} }
  rosterQuery.isLoading = false
  rosterQuery.error = null
  rosterQuery.refetch.mockReset()
  friendGroups = { data: { groups: [] }, error: null }
  jotformWeekendQueue.mockReset().mockReturnValue({
    data: {
      year: 2026,
      unmatched: [{ submission_id: '66a' }, { submission_id: '66b' }],
    },
    isLoading: false,
    error: null,
  })
  attributionQuery.mockReset().mockReturnValue({
    isLoading: false,
    error: null,
    data: [],
    items: [],
    confirm: vi.fn(),
    isConfirming: false,
  })
})

describe('header', () => {
  it('writes Manage as a word beside the plan picker, as the Summer board does', () => {
    // Owner, 2026-12-28, question 287: the band's second line, in place of the gear.
    renderPage()
    expect(screen.getByRole('button', { name: 'Manage Scenarios' })).toHaveTextContent('Manage')
  })

  it('makes the weekend name the title and the switcher', () => {
    renderPage()
    expect(screen.getByRole('button', { name: /Family Camp 1/ })).toBeInTheDocument()
  })

  it('shortens the CampMinder name to its identity in the title', () => {
    // "Family Camp 1: Memorial Day Weekend" would wrap a title and swamp a
    // picker; the description belongs on the lander row.
    renderPage()
    expect(screen.queryByText(/Memorial Day Weekend/)).not.toBeInTheDocument()
  })

  it('shows the program type but not the dates', () => {
    // Summer's session header carries no date range either. Inside a weekend
    // you already know which one you are in — the dates earn their place on
    // the lander, where they are what tells one weekend from the next, and
    // `WeekendSessionList` still shows them there.
    renderPage()
    expect(screen.getByText('Family')).toBeInTheDocument()
    expect(screen.queryByText('May 22–25, 2026')).not.toBeInTheDocument()
  })

  // Owner ruling 2026-12-08: Adult Reg adults are the same as anyone else, so
  // the header carries no "with Adult Reg" chip; the icon beside each name is
  // the only Adult Reg mark.
  it('adds no Adult Reg chip to the header of a board with Adult Reg adults (OD-52)', () => {
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: [
        {
          grain: 'household',
          household_cm_id: 2000001,
          display_name: 'Chen',
          adults: [{ adult_number: 3, display_name: 'Liam Chen', adult_reg: true, age: 68 }],
          children: [{ person_cm_id: 9001, display_name: 'Olivia Chen', last_name: 'Chen' }],
        },
      ],
      units: [],
      counts: {},
    }
    renderPage()
    expect(screen.getByRole('banner')).not.toHaveTextContent(/Adult Reg/)
  })

  it('names no Adult Reg session on a board without Adult Reg adults', () => {
    renderPage()
    expect(screen.queryByText(/Adult Reg/)).not.toBeInTheDocument()
  })

  it('prints the board from a Print button on the Housing tab (OD-52)', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderPage()
    await userEvent.click(screen.getByTestId('weekend-print-board'))
    expect(print).toHaveBeenCalledTimes(1)
    expect(await screen.findByTestId('printable-lodging-board')).toBeInTheDocument()
    print.mockRestore()
  })

  it('keeps the page header off the printed board (OD-52)', () => {
    // The Housing tab only: it is the tab whose print is the board sheet.
    renderPage('1000001', 'housing')
    expect(screen.getByRole('banner')).toHaveClass('print:hidden')
    expect(screen.getByRole('navigation', { name: 'View' }).parentElement).toHaveClass(
      'print:hidden'
    )
  })

  it.each(['Roster', 'Map', 'Groups'])(
    'mounts no printed sheet while the %s tab is showing, after Housing was opened',
    async (other) => {
      // The Housing tab stays mounted (hidden) once opened; its sheet must not,
      // or the print rule drops the app chrome from every other tab's print.
      renderPage('1000001', 'housing')
      expect(await screen.findByTestId('printable-lodging-board')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: new RegExp(`^${other}`) }))
      expect(screen.queryByTestId('printable-lodging-board')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: /^Housing/ }))
      expect(await screen.findByTestId('printable-lodging-board')).toBeInTheDocument()
    }
  )

  it('paints the board while the printed sheet is still loading (OD-52)', async () => {
    // The sheet is hidden on screen, so its chunk must never hold the board's
    // spinner up: it waits behind its own boundary, which draws nothing.
    printSuspends = true
    try {
      renderPage('1000001', 'housing')
      await waitFor(() => {
        expect(screen.queryByTestId('lodging-view-loading')).not.toBeInTheDocument()
      })
      expect(screen.queryByTestId('printable-lodging-board')).not.toBeInTheDocument()
    } finally {
      printSuspends = false
    }
  })

  it.each(['roster', 'map'])(
    'keeps the header and tabs when the %s tab is printed after Housing was opened',
    async (other) => {
      renderPage('1000001', 'housing')
      await userEvent.click(screen.getByRole('tab', { name: new RegExp(`^${other}`, 'i') }))
      expect(screen.getByRole('banner')).not.toHaveClass('print:hidden')
      expect(screen.getByRole('navigation', { name: 'View' }).parentElement).not.toHaveClass(
        'print:hidden'
      )
    }
  )

  it('labels an adult weekend distinctly', () => {
    rosterQuery.data = { year: 2026, session_cm_id: 1000002, parties: [], units: [], counts: {} }
    renderPage('1000002')
    expect(screen.getByText('Adult')).toBeInTheDocument()
  })

  it('navigates to the chosen weekend rather than swapping state in place', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    await userEvent.click(await screen.findByRole('option', { name: "Women's Weekend" }))
    // ANCHORED: `/weekend/ww` is a prefix of every tab under that weekend, so
    // an unanchored match cannot tell one tab from another and would pass
    // whatever the tab-carrying test below asserts.
    //
    // `housing` because the switch carries the tab you are on, and this page
    // opened on the default.
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/ww\/housing$/)
  })

  it('stays on the tab you are looking at when you switch weekends', async () => {
    // Comparing one view across two weekends is the reason to switch from
    // inside a weekend rather than from the lander. Dropping back to the
    // roster every time makes the switcher useless for exactly that.
    renderPage('fc1', 'map')
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    await userEvent.click(await screen.findByRole('option', { name: "Women's Weekend" }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/ww\/map$/)
  })

  it('keeps the linked season across a tab click and a weekend switch', async () => {
    renderPage('fc1', 'housing', '?year=2026')
    await userEvent.click(screen.getByRole('tab', { name: /^Map/ }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/fc1\/map$/)
    expect(screen.getByTestId('search')).toHaveTextContent(/^\?year=2026$/)

    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    await userEvent.click(await screen.findByRole('option', { name: "Women's Weekend" }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/ww\/map$/)
    expect(screen.getByTestId('search')).toHaveTextContent(/^\?year=2026$/)
  })

  it('orders the picker by date, not by CampMinder sort_order', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1', "Women's Weekend"])
  })

  it('heads the page on the green band, as the Summer board is', () => {
    // The kit's band, not a box of hand-rolled classes: that is the drift this catches.
    const header = renderHeader()
    expect(header.firstElementChild).toHaveClass('from-forest-700', 'to-forest-800')
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent('Family Camp 1')
  })

  it("keeps the weekend's kind light on the green band, in dark mode too", () => {
    expect(within(renderHeader()).getByText('Family')).toHaveClass('dark:bg-forest-100')
  })

  it('carries no navigation away from the weekend', () => {
    // Both links went. Summer's session header carries neither, and neither
    // destination is stranded: AppLayout's brand link reaches `/weekend/`,
    // which redirects to the lander, and Manage reaches the lodging editor.
    //
    // Rendered as an ADMIN — the default here, and someone the old gate let
    // through. Asserting absence for a user who could never see the settings
    // link would pass whether or not the link was actually removed.
    renderPage()
    expect(screen.queryByRole('link', { name: /All weekends/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Lodging settings/i })).not.toBeInTheDocument()
  })

  it('says so when the URL names a weekend that does not exist', () => {
    renderPage('9999999')
    expect(screen.getByRole('button', { name: /Weekend not found/ })).toBeInTheDocument()
  })

  it('mounts a Visual Guide covering Roster, Board and Map — one button, not per-tab (kindred#1997)', async () => {
    // Summer's SessionHeader mounts `BunkingLegendButton` once in its header;
    // the weekend gains the same move rather than a copy bolted onto the map
    // tab, where the other two tabs could never reach it.
    renderPage('1000001', 'map')
    const trigger = screen.getByRole('button', { name: /show visual guide/i })
    expect(screen.getByRole('banner')).toContainElement(trigger)
    await userEvent.click(trigger)
    expect(screen.getByText('Visual Guide')).toBeInTheDocument()
  })
})

describe('the switcher and cancelled weekends (kindred#2333)', () => {
  // Staff-owned, no CampMinder equivalent (kindred#2092). Absence of a status
  // row — every fixture above this point — and an explicit `'active'` both
  // mean the same thing, and only `'cancelled'` is a claim.
  const WOMENS_CANCELLED = { ...WOMENS, status: 'cancelled' }

  it('omits a cancelled weekend from the switcher options', async () => {
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS_CANCELLED] }
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1'])
  })

  it('still offers a weekend with no status row, or an explicit active status', async () => {
    const FAMILY_CAMP_1_ACTIVE = { ...FAMILY_CAMP_1, status: 'active' }
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1_ACTIVE, WOMENS] }
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1', "Women's Weekend"])
  })

  it('still lists the cancelled weekend you are currently viewing, in its own switcher', async () => {
    // Otherwise the control has a `value` matching no `option` — the one case
    // where a cancelled entry belongs in the list.
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS_CANCELLED] }
    rosterQuery.data = { year: 2026, session_cm_id: 1000002, parties: [], units: [], counts: {} }
    renderPage('1000002')
    expect(screen.getByRole('button', { name: /Women's Weekend/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Women's Weekend/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1', "Women's Weekend"])
  })

  it('still reaches a cancelled weekend directly by URL', () => {
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS_CANCELLED] }
    rosterQuery.data = { year: 2026, session_cm_id: 1000002, parties: [], units: [], counts: {} }
    renderPage('1000002')
    expect(screen.queryByRole('button', { name: /Weekend not found/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Women's Weekend/ })).toBeInTheDocument()
  })
})

describe('the switcher and retired weekends (OD-08)', () => {
  // CampMinder stopped returning the weekend; something still references it, so the
  // sync kept it with a stamp. The list keeps it so its link and every slug hold.
  const WOMENS_RETIRED = { ...WOMENS, retired_at: '2026-11-30 00:00:00.000Z' }

  it('omits a retired weekend from the switcher options', async () => {
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS_RETIRED] }
    renderPage()
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1'])
  })

  it('still opens a retired weekend from a direct link, and lists it in its own switcher', async () => {
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS_RETIRED] }
    rosterQuery.data = { year: 2026, session_cm_id: 1000002, parties: [], units: [], counts: {} }
    renderPage('1000002')
    expect(screen.queryByRole('button', { name: /Weekend not found/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Women's Weekend/ }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['Family Camp 1', "Women's Weekend"])
  })
})

describe('query states', () => {
  it('shows the loading state while the roster loads', () => {
    rosterQuery.data = undefined
    rosterQuery.isLoading = true
    renderPage()
    expect(screen.getByText(/Loading weekend roster data/i)).toBeInTheDocument()
  })

  it('shows the error state when the roster query fails', () => {
    rosterQuery.data = undefined
    rosterQuery.error = new Error('boom')
    renderPage()
    expect(screen.getByText(/Failed to load weekend roster data: boom/i)).toBeInTheDocument()
  })
})

describe('a later refresh fails', () => {
  it('says so once, though the Groups tab has a read of its own that failed too', () => {
    rosterQuery.error = new Error('down')
    friendGroups = { data: { groups: [] }, error: new Error('down') }
    renderPage('1000001', 'groups')
    expect(screen.getAllByText(/The last refresh failed/)).toHaveLength(1)
  })
})

describe('the list of weekends has not been read', () => {
  // The roster of a numeric address is read beside the list, so it can be here without it. Then nobody knows whether
  // this is an adult weekend, and its figures would be a family weekend's.
  it.each(['1000002', 'ww'])(
    'says it could not be loaded, with Try again, when that read failed (%s)',
    async (ref) => {
      sessionsQuery.data = undefined
      sessionsQuery.error = new Error('read timed out')
      if (ref === 'ww') rosterQuery.data = undefined
      renderPage(ref)

      expect(screen.getByRole('button', { name: /Weekend not loaded/ })).toBeInTheDocument()
      expect(screen.queryByText(/not found|No data available/)).not.toBeInTheDocument()
      expect(screen.queryByRole('tab', { name: /Housing/ })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(sessionsQuery.refetch).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    ['1000002', 'Loading weekend roster data...'],
    ['ww', 'Loading sessions...'],
  ])('says it is loading while it is (%s)', (ref, words) => {
    // Year 0, or a slug: neither read has been asked for, so neither says it is loading.
    sessionsQuery.data = undefined
    rosterQuery.data = undefined
    renderPage(ref)

    expect(screen.getByText(words)).toBeInTheDocument()
    expect(screen.queryByText(/not found|No data available/)).not.toBeInTheDocument()
  })

  it('draws nothing of the weekend while Try again asks for it, though the roster is here', () => {
    sessionsQuery.data = undefined
    sessionsQuery.isFetched = true
    renderPage('1000002')

    expect(screen.getByText('Loading sessions...')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Housing/ })).not.toBeInTheDocument()
  })

  it('keeps the page when only a later refresh of it failed', () => {
    sessionsQuery.error = new Error('read timed out')
    renderPage()

    expect(screen.getByRole('button', { name: /Family Camp 1/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Housing/ })).toBeInTheDocument()
  })
})

describe('addressing a weekend by slug', () => {
  it('opens the weekend a slug names', () => {
    renderPage('fc1')
    expect(screen.getByRole('button', { name: /Family Camp 1/ })).toBeInTheDocument()
  })

  it('keeps the slug when moving between tabs', async () => {
    renderPage('fc1')
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/fc1/map')
  })

  it('waits for the weekend list before calling a slug unknown', () => {
    // A slug cannot be resolved without the list, so deciding early would flash
    // "Weekend not found" on every load of a perfectly good link.
    sessionsQuery.data = undefined
    sessionsQuery.isLoading = true
    rosterQuery.data = undefined
    renderPage('fc1')
    expect(screen.queryByRole('button', { name: /Weekend not found/ })).not.toBeInTheDocument()
  })

  it('says so once the list has loaded and the slug still names nothing', () => {
    renderPage('zz')
    expect(screen.getByRole('button', { name: /Weekend not found/ })).toBeInTheDocument()
    expect(screen.getByText('Session not found')).toBeInTheDocument()
  })
})

describe('addressing a weekend from another season', () => {
  beforeEach(() => {
    seasons = TWO_SEASONS
  })

  it.each(['ag', '1000009'])(
    'opens its lineage in this season from %s, at this season’s address',
    (ref) => {
      renderPage(ref, 'map', '?year=2026')
      expect(screen.getByRole('button', { name: /Women's Weekend/ })).toBeInTheDocument()
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/ww\/map$/)
      expect(screen.getByTestId('search')).toHaveTextContent(/^\?year=2026$/)
    }
  )

  it('names a weekend with nothing this season, and keeps the switcher', async () => {
    renderPage('mw')
    expect(screen.getByText("Men's Weekend has no 2026 session")).toBeInTheDocument()
    expect(screen.queryByText('No data available')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Men's Weekend/ }))
    expect(await screen.findByRole('option', { name: 'Family Camp 1' })).toBeInTheDocument()
  })

  it('opens the live one when CampMinder recreated a weekend under a new id', () => {
    const mens = { ...WOMENS, name: "Men's Weekend: Lake" }
    currentYear = 2025
    sessionsQuery.data = { year: 2025, sessions: [{ ...mens, session_cm_id: 1000008 }] }
    const page = renderPage('1000008')
    expect(openedCmId).toBe(1000008)

    currentYear = 2026
    const retired = {
      ...mens,
      session_cm_id: 1000020,
      retired_at: '2026-11-30 00:00:00.000Z',
    }
    sessionsQuery.data = { year: 2026, sessions: [retired, { ...mens, session_cm_id: 1000021 }] }
    page.rerender(pageAt('1000008'))
    expect(openedCmId).toBe(1000021)
  })

  it('never calls it unknown while the map loads', () => {
    seasons = 'loading'
    renderPage('mw')
    expect(screen.getByRole('button', { name: /Loading weekends/ })).toBeInTheDocument()
    expect(screen.queryByText(/not found|No data available/)).not.toBeInTheDocument()
  })

  it('offers Try again when the map failed', () => {
    seasons = 'failed'
    renderPage('mw')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText(/not found/)).not.toBeInTheDocument()
  })
})

describe('the Roster tab’s filters in the address (kindred#2532)', () => {
  const address = () =>
    `${screen.getByTestId('location').textContent}${screen.getByTestId('search').textContent}`

  it('keeps them across a tab click and back', async () => {
    renderPage('fc1', 'roster', '?year=2026&filter=power')
    await userEvent.click(screen.getByRole('tab', { name: /^Map/ }))
    expect(address()).toBe('/weekend/fc1/map?year=2026&filter=power')
    await userEvent.click(screen.getByRole('tab', { name: /^Roster/ }))
    expect(address()).toBe('/weekend/fc1/roster?year=2026&filter=power')
  })

  it('drops them when the switcher opens another weekend, and Back restores the weekend’s own', async () => {
    renderPage('fc1', 'roster', '?year=2026&filter=power')
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    await userEvent.click(await screen.findByRole('option', { name: "Women's Weekend" }))
    expect(address()).toBe('/weekend/ww/roster?year=2026')
    await userEvent.click(screen.getByRole('button', { name: 'probe-back' }))
    expect(address()).toBe('/weekend/fc1/roster?year=2026&filter=power')
  })

  /** What the page sees while another season's weekends and roster load. */
  function loadSeason(
    year: number,
    sessions: Array<typeof WOMENS>,
    page: ReturnType<typeof render>
  ) {
    currentYear = year
    const roster = rosterQuery.data
    sessionsQuery.data = undefined
    rosterQuery.data = undefined
    page.rerender(pageAt())
    sessionsQuery.data = { year, sessions }
    rosterQuery.data = roster
    page.rerender(pageAt())
  }

  it('drops them on a season change, when the address and even the session id stay the same (kindred#2138)', () => {
    // CampMinder reuses session ids across years, so the id alone cannot tell
    // the two weekends apart. The season picker rewrites `?year=` in place and
    // keeps the rest of the query, and the table unmounts while the other
    // season loads: only the page can see this change.
    const page = renderPage('fc1', 'roster', '?filter=power')
    expect(address()).toBe('/weekend/fc1/roster?filter=power')
    loadSeason(2025, [FAMILY_CAMP_1, WOMENS], page)
    expect(address()).toBe('/weekend/fc1/roster')
  })

  it('drops them on a season change that moves the address too', () => {
    seasons = TWO_SEASONS
    currentYear = 2025
    sessionsQuery.data = {
      year: 2025,
      sessions: [{ ...WOMENS, session_cm_id: 1000009, name: 'Autumn Gathering' }],
    }
    const page = renderPage('ag', 'roster', '?filter=power')
    expect(address()).toBe('/weekend/ag/roster?filter=power')
    loadSeason(2026, [FAMILY_CAMP_1, WOMENS], page)
    expect(address()).toBe('/weekend/ww/roster')
  })

  it('opens a shared link filtered, even one whose address belongs to another season', () => {
    seasons = TWO_SEASONS
    renderPage('ag', 'roster', '?year=2026&filter=power')
    expect(address()).toBe('/weekend/ww/roster?year=2026&filter=power')
  })
})

describe('the view in the URL', () => {
  it('opens the view the URL names, so a tab can be linked and reloaded', async () => {
    rosterQuery.data = ONE_UNIT
    renderPage('1000001', 'map')
    expect(screen.getByRole('tab', { name: /Map/ })).toHaveAttribute('aria-selected', 'true')
    // The map is lazy-loaded (#1964), so it clears the Suspense boundary one
    // tick after the synchronous render rather than being present immediately.
    expect(await screen.findByTestId('map-canvas')).toBeInTheDocument()
  })

  it('opens Housing when the URL names no view', () => {
    // The tab strip already leads with Housing, as summer leads with Bunks.
    // Landing on the second tab made the lead tab a click away from the thing
    // staff came to do.
    rosterQuery.data = ONE_UNIT
    renderPage()
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('puts the chosen view in the URL', async () => {
    rosterQuery.data = ONE_UNIT
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/1000001/map')
  })

  it('replaces rather than stacks, so Back leaves the weekend', async () => {
    // Three tabs and a habit of clicking through them turns Back into a tour of
    // the tabs you already saw. The weekend is the destination; the tab is not.
    //
    // ASSERTING THE FINAL URL WOULD NOT TEST THIS — it is identical whether the
    // tab pushed or replaced. Only going Back tells them apart, which needs a
    // real entry BEHIND the weekend to come back to.
    rosterQuery.data = ONE_UNIT
    render(
      <MemoryRouter initialEntries={['/weekend/sessions', '/weekend/fc1']} initialIndex={1}>
        <Routes>
          <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    )

    await userEvent.click(screen.getByRole('tab', { name: /Housing/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    await userEvent.click(screen.getByRole('button', { name: 'probe-back' }))

    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/sessions')
  })

  it('falls back to Housing when the URL names a view that does not exist', () => {
    // A stale bookmark, or a typo. Rendering nothing would read as a broken
    // page; the landing view is the honest default. Same constant as the
    // no-segment case — deliberately, so a typo cannot land somewhere a fresh
    // visit never would.
    rosterQuery.data = ONE_UNIT
    renderPage('1000001', 'gantt')
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('still does not answer to `board`, though the default now lands where it pointed', () => {
    // The rename took the URL with it, deliberately and without a redirect.
    //
    // ASSERTING THE RENDERED TAB WOULD NO LONGER TEST THIS. `board` is an
    // unrecognised segment, so it falls to the default — and the default is now
    // Housing, the very tab `board` used to name. A tab assertion would pass
    // whether or not an alias existed, which is a test that pins nothing.
    //
    // What still tells them apart is the URL: an alias would rewrite it to
    // `/housing`, and a fallback leaves the stale segment exactly where the
    // bookmark put it. That a stale link now lands on the right content is a
    // happy side effect of the default, not a route.
    rosterQuery.data = ONE_UNIT
    renderPage('1000001', 'board')
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/1000001/board')
  })
})

describe('tabs', () => {
  it('leads with Housing, as summer leads with Bunks', () => {
    // ORDER IS THE ASSERTION, not just presence. Summer leads with Bunks and
    // puts Campers after it; a weekend reads the same way round, and for the
    // same reason — both name the tab after the thing being assigned rather
    // than after the widget.
    renderPage()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Housing (0)',
      'Roster (0)',
      // Groups sits with the Roster rather than beside the Map: both are about
      // the families, and the Map is about the ground (kindred#1913).
      'Groups (0)',
      'Map (0)',
    ])
  })

  it('shows no number on a tab until its count is known, never 0', () => {
    const loading = { data: undefined, isLoading: true, error: null }
    friendGroups = loading
    jotformWeekendQueue.mockReturnValue(loading)
    renderPage('1000002')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Housing (0)',
      'Roster (0)',
      'Groups',
      'Map (0)',
      'Requests',
    ])
  })

  it('shows no number on a tab whose count could not be read, never 0', () => {
    const failed = { data: undefined, isLoading: false, error: new Error('read timed out') }
    friendGroups = failed
    jotformWeekendQueue.mockReturnValue(failed)
    renderPage('1000002')

    const tabs = screen.getAllByRole('tab').map((tab) => tab.textContent)
    expect(tabs).toContain('Groups')
    expect(tabs).toContain('Requests')
  })

  it('says the roster could not be loaded, and offers Try again', async () => {
    rosterQuery.data = undefined
    rosterQuery.error = new Error('read timed out')
    renderPage()

    expect(
      screen.getByText('Failed to load weekend roster data: read timed out')
    ).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(rosterQuery.refetch).toHaveBeenCalledOnce()
  })

  it('keeps the weekend on screen when only a later refresh fails', () => {
    rosterQuery.error = new Error('read timed out')
    renderPage()

    expect(screen.getByRole('tab', { name: /Housing/ })).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load weekend roster/)).not.toBeInTheDocument()
  })

  it('offers Housing, Roster, Groups and Map, and no Inventory tab', () => {
    renderPage()
    expect(screen.getByRole('tab', { name: /Housing/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Roster/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Groups/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Map/ })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Inventory/ })).not.toBeInTheDocument()
  })

  it('opens Housing on its own tab, at its own URL', async () => {
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: [],
      counts: {},
      units: [
        {
          unit_id: 'u1',
          code: 'ridge-a',
          name: 'Ridge A',
          area_code: 'RIDGE',
          area_name: 'Ridge Side',
          sleeps: 5,
          is_confirmed: true,
          is_container: false,
          is_active: true,
          is_family_available: true,
        },
      ],
    }
    renderPage()

    await userEvent.click(screen.getByRole('tab', { name: /Housing/ }))
    // The URL follows the label. No `board` segment survives the rename.
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/1000001/housing')
    // The board is lazy-loaded (#1964); it clears the Suspense boundary a
    // tick after the click rather than being present synchronously.
    expect(await screen.findByText('Ridge A')).toBeInTheDocument()
    // The mode lives in the header badge alone now, as it does on summer's
    // board — not repeated as a chip over the content.
    expect(screen.queryByText(/CampMinder mirror/i)).not.toBeInTheDocument()
  })

  it('counts the slot cards the board draws, not the building rows', () => {
    // A container carries the beds its halves already report; giving it a
    // card would double-count them, so it never gets one and never counts.
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: [],
      counts: {},
      units: [
        {
          unit_id: 'u1',
          code: 'ridge-a',
          name: 'Ridge A',
          area_code: 'RIDGE',
          area_name: 'Ridge Side',
          is_container: false,
          is_active: true,
        },
        {
          unit_id: 'u2',
          code: 'ridge-block',
          name: 'Ridge Block',
          area_code: 'RIDGE',
          area_name: 'Ridge Side',
          is_container: true,
          is_active: true,
        },
      ],
    }
    renderPage()
    expect(screen.getByRole('tab', { name: 'Housing (1)' })).toBeInTheDocument()
  })

  it('shows the map when the Map tab is selected', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: 'Map (0)' }))
    // The map is lazy-loaded (#1964); it clears the Suspense boundary a tick
    // after the click rather than being present synchronously.
    expect(await screen.findByTestId('map-canvas')).toBeInTheDocument()
  })

  it('counts the marks the map draws, not the units the board draws', async () => {
    // A container gets neither a board slot nor a map mark. An unpositioned
    // room gets a board slot — position is irrelevant to the board — but no
    // mark, so the two counts must differ.
    rosterQuery.data = {
      parties: [],
      units: [
        {
          unit_id: 'u1',
          code: 'cedar-1',
          name: 'Cedar 1',
          area_code: 'CG',
          area_name: 'Cedar Grove',
          is_container: false,
          is_active: true,
          map_x: 0.4,
          map_y: 0.5,
        },
        {
          unit_id: 'u2',
          code: 'lodge',
          name: 'Lodge',
          area_code: 'CG',
          area_name: 'Cedar Grove',
          is_container: true,
          is_active: true,
          map_x: 0.4,
          map_y: 0.5,
        },
        {
          unit_id: 'u3',
          code: 'cedar-3',
          name: 'Cedar 3',
          area_code: 'CG',
          area_name: 'Cedar Grove',
          is_container: false,
          is_active: true,
          map_x: 0,
          map_y: 0,
        },
      ],
      counts: {},
    }
    renderPage()
    expect(screen.getByRole('tab', { name: 'Housing (2)' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Map (1)' })).toBeInTheDocument()
  })
})

describe('cabin-weekend attribution chip (kindred#2648 UI half)', () => {
  // Only proves the page threads its own selectedCmId and canManageLodging
  // into CabinWeekendEntry correctly — the chip's own count/RBAC logic is
  // unit-tested in CabinWeekendEntry.test.tsx.
  it('shows the chip when the queue has a row for the selected weekend', () => {
    attributionQuery.mockReturnValue({
      isLoading: false,
      error: null,
      data: [
        {
          id: 'q1',
          rawValue: 'Ridge I',
          sourceField: 'Family Camp Cabin',
          householdCmId: 2000001,
          personCmId: 0,
          occurrences: 1,
          firstSeen: '',
          lastSeen: '',
          resolvedUnitNames: [],
          candidates: [{ sessionCmId: 1000001, short: 'FC1', dateRange: '', isSuggested: true }],
          isStale: false,
        },
      ],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderPage('1000001')
    expect(screen.getByRole('button', { name: /1 cabin needs a weekend/i })).toBeInTheDocument()
  })

  it('does not show the chip for a row belonging to a different weekend', () => {
    attributionQuery.mockReturnValue({
      isLoading: false,
      error: null,
      data: [
        {
          id: 'q1',
          rawValue: 'Ridge I',
          sourceField: 'Family Camp Cabin',
          householdCmId: 2000001,
          personCmId: 0,
          occurrences: 1,
          firstSeen: '',
          lastSeen: '',
          resolvedUnitNames: [],
          candidates: [{ sessionCmId: 1000002, short: 'WOMENS', dateRange: '', isSuggested: true }],
          isStale: false,
        },
      ],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderPage('1000001')
    expect(screen.queryByRole('button', { name: /need.*a weekend/i })).not.toBeInTheDocument()
  })

  it('hides the chip for a user without bunking.manage', () => {
    isAdmin = false
    permissions = new Set()
    attributionQuery.mockReturnValue({
      isLoading: false,
      error: null,
      data: [
        {
          id: 'q1',
          rawValue: 'Ridge I',
          sourceField: 'Family Camp Cabin',
          householdCmId: 2000001,
          personCmId: 0,
          occurrences: 1,
          firstSeen: '',
          lastSeen: '',
          resolvedUnitNames: [],
          candidates: [{ sessionCmId: 1000001, short: 'FC1', dateRange: '', isSuggested: true }],
          isStale: false,
        },
      ],
      items: [],
      confirm: vi.fn(),
      isConfirming: false,
    })
    renderPage('1000001')
    expect(screen.queryByRole('button', { name: /need.*a weekend/i })).not.toBeInTheDocument()
  })

  describe('opening a family from the attribution chip (kindred#2650)', () => {
    function itemFor(householdCmId: number) {
      return {
        id: 'q1',
        rawValue: 'Ridge I',
        sourceField: 'Family Camp Cabin',
        householdCmId,
        personCmId: 0,
        occurrences: 1,
        firstSeen: '',
        lastSeen: '',
        resolvedUnitNames: [],
        candidates: [{ sessionCmId: 1000001, short: 'FC1', dateRange: '', isSuggested: true }],
        isStale: false,
      }
    }

    const HOUSEHOLD_PARTY = {
      grain: 'household' as const,
      household_cm_id: 2000001,
      display_name: 'Johnson',
      family_name: 'The Johnson Family',
      children: [
        { person_cm_id: 9001, display_name: 'Riley Johnson', last_name: 'Johnson', age: 8 },
      ],
    }

    it("resolves the row's family name from the roster this page already has, opens FamilyDetailsPanel on click, and closes only the panel on Escape", async () => {
      const user = userEvent.setup()
      attributionQuery.mockReturnValue({
        isLoading: false,
        error: null,
        data: [itemFor(2000001)],
        items: [],
        confirm: vi.fn(),
        isConfirming: false,
      })
      rosterQuery.data = {
        year: 2026,
        session_cm_id: 1000001,
        parties: [HOUSEHOLD_PARTY],
        units: [],
        counts: {},
      }
      renderPage('1000001')

      await user.click(screen.getByRole('button', { name: /1 cabin needs a weekend/i }))
      expect(screen.getByText(/The Johnson Family/)).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'The Johnson Family' }))
      expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

      // The FIRST Escape closes the panel — the topmost surface — and
      // leaves the attribution modal (still under it) open. This is the
      // scenario `ui/modalStack.ts` exists for; see
      // `FamilyDetailsPanel.test.tsx`'s own "Escape when opened ON TOP of an
      // existing overlay" suite for the isolated version of this assertion.
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
      expect(
        screen.getByRole('dialog', { name: /which weekend is this cabin for/i })
      ).toBeInTheDocument()
    })

    /**
     * `#root` goes `inert` while `CabinWeekendModal` (a `ui/Modal`) is open
     * (`ui/modalStack.ts#acquireBackgroundInert`, documented in
     * `frontend/CLAUDE.md` as blocking mouse clicks, not merely an a11y
     * label). `FamilyDetailsPanel` is normally a plain descendant of
     * `#root`, so opening it FROM WITHIN an already-open modal — this call
     * site only — would make the entire panel unclickable despite painting
     * on top: `inert` blocks hit-testing regardless of z-index, and jsdom's
     * default `render()` has no `#root` to reproduce that with (see
     * `Modal.test.tsx`'s own "background inert" describe block for the one
     * place that recreates it). This proves the escape hatch instead: the
     * call site portals the panel straight to `document.body`, alongside
     * `ui/Modal` itself, so it is never a descendant of `#root` in the first
     * place.
     */
    it('portals the panel to document.body so it never lands inside #root (kindred#2650 follow-up)', async () => {
      const user = userEvent.setup()
      attributionQuery.mockReturnValue({
        isLoading: false,
        error: null,
        data: [itemFor(2000001)],
        items: [],
        confirm: vi.fn(),
        isConfirming: false,
      })
      rosterQuery.data = {
        year: 2026,
        session_cm_id: 1000001,
        parties: [HOUSEHOLD_PARTY],
        units: [],
        counts: {},
      }
      const { container } = renderPage('1000001')

      await user.click(screen.getByRole('button', { name: /1 cabin needs a weekend/i }))
      await user.click(screen.getByRole('button', { name: 'The Johnson Family' }))

      expect(container.querySelector('[data-panel="family-details"]')).toBeNull()
      expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

      // The other half of `backdropInteractive` — the click-based tests
      // below can't distinguish it (jsdom's `fireEvent.click` bypasses
      // `pointer-events` entirely), so pin the wiring directly instead.
      expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-auto')
    })

    it('closes the panel when the season changes under the same weekend id', async () => {
      // The page's own panel, not a tab's: CampMinder reuses the weekend's id,
      // the family is enrolled in both seasons, and the other season's roster
      // is already cached, so nothing unmounts on the way across.
      const user = userEvent.setup()
      attributionQuery.mockReturnValue({
        isLoading: false,
        error: null,
        data: [itemFor(2000001)],
        items: [],
        confirm: vi.fn(),
        isConfirming: false,
      })
      const roster = (year: number) => ({
        year,
        session_cm_id: 1000001,
        parties: [HOUSEHOLD_PARTY],
        units: [],
        counts: {},
      })
      rosterQuery.data = roster(2026)
      const page = renderPage('1000001')
      await user.click(screen.getByRole('button', { name: /1 cabin needs a weekend/i }))
      await user.click(screen.getByRole('button', { name: 'The Johnson Family' }))
      expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

      // A refetch of the same season keeps it.
      rosterQuery.data = roster(2026)
      page.rerender(pageAt('1000001'))
      expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

      currentYear = 2025
      sessionsQuery.data = { year: 2025, sessions: [FAMILY_CAMP_1] }
      rosterQuery.data = roster(2025)
      page.rerender(pageAt('1000001'))
      expect(screen.queryByTestId('family-details-panel')).not.toBeInTheDocument()
    })

    /**
     * The owner's exact live-review repro, at full fidelity: the real page,
     * the real `CabinWeekendModal`, the real `FamilyDetailsPanel` — nothing
     * stubbed.
     *
     * Clicks `[data-testid="panel-backdrop"]` directly, not some
     * point "outside both": once portaled and `backdropInteractive`, that
     * backdrop IS the element a real click outside both surfaces lands on —
     * it now covers the full viewport and paints above the modal, so it
     * catches the click before the modal's own backdrop ever sees it. See
     * `FamilyDetailsPanel.tsx`'s `backdropInteractive` prop doc for why the
     * default (pass-through, letting a click fall to whatever's underneath)
     * would be wrong at this specific call site.
     */
    it('closes only the panel on a click outside both, leaving the weekend picker open (kindred#2650)', async () => {
      const user = userEvent.setup()
      attributionQuery.mockReturnValue({
        isLoading: false,
        error: null,
        data: [itemFor(2000001)],
        items: [],
        confirm: vi.fn(),
        isConfirming: false,
      })
      rosterQuery.data = {
        year: 2026,
        session_cm_id: 1000001,
        parties: [HOUSEHOLD_PARTY],
        units: [],
        counts: {},
      }
      renderPage('1000001')

      await user.click(screen.getByRole('button', { name: /1 cabin needs a weekend/i }))
      await user.click(screen.getByRole('button', { name: 'The Johnson Family' }))
      expect(screen.getByTestId('family-details-panel')).toBeInTheDocument()

      fireEvent.click(screen.getByTestId('panel-backdrop'))

      expect(screen.getByTestId('family-details-panel')).toHaveClass('animate-slide-out-right')
      expect(
        screen.getByRole('dialog', { name: /which weekend is this cabin for/i })
      ).toBeInTheDocument()
    })

    /**
     * NOT covered by any test, and it can't be: this is a regression guard
     * against the panel being `inert` (see the portal test above), and its
     * failure mode is "a click that VISUALLY lands on the panel's own
     * content is delivered to a DIFFERENT element instead (the modal's
     * backdrop), because `inert` removes the panel from hit-testing
     * entirely." jsdom does not implement hit-testing at all —
     * `fireEvent.click(node)` always dispatches directly to `node`,
     * regardless of `inert` or `pointer-events` — so a jsdom test clicking
     * "on panel content" can only prove the click reached that content,
     * never that a REAL click aimed at the same screen position would have.
     * Confirmed against real Chromium instead (`FamilyDetailsPanel.tsx`'s
     * `backdropInteractive` prop doc has the measured detail): once
     * portaled out of `#root`'s inert subtree, the panel's own content is
     * genuinely hit-testable again, so a click there lands on it, not on
     * the modal underneath.
     */
  })
})

describe('tab-level error isolation', () => {
  // Without a boundary inside each tabpanel, a crash here climbs past both
  // `<Suspense>`s to the route-level `<ErrorBoundary>` in `App.tsx` and
  // blanks the header, scenario picker AND tab strip along with the panel
  // that actually broke — the fix under test is that it does not.
  const originalConsoleError = console.error
  let reportError: ReturnType<typeof stubWindowReportError>
  beforeEach(() => {
    console.error = vi.fn() // React logs the caught error; expected here.
    // The boundary reports it too; unstubbed, jsdom 31 turns that into an
    // unhandled error that fails the run.
    reportError = stubWindowReportError()
    lodgingBoardShouldThrow = true
  })
  afterEach(() => {
    console.error = originalConsoleError
    reportError.restore()
    lodgingBoardShouldThrow = false
  })

  it('keeps the header and tab strip alive, with a retry, when the Housing panel crashes', async () => {
    renderPage() // Housing is DEFAULT_VIEW, so LodgingBoard mounts immediately.

    expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Family Camp 1/ })).toBeInTheDocument()
    expect(screen.getByRole('tablist')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument()
  })

  it('leaves a tab that never broke usable after another tab panel crashes', async () => {
    renderPage()
    await screen.findByText('Something went wrong')

    // Roster never touches LodgingBoard — the route-level boundary would
    // have taken it down anyway; the per-tab one should not.
    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))
    expect(await screen.findByText('No one is enrolled for this weekend.')).toBeInTheDocument()
  })
})

describe('recomputation', () => {
  // Switching tabs re-renders this page with the SAME roster payload. Nothing
  // about the board index or the map model can have changed, so neither should
  // be rebuilt — and the summer board it is modelled on does not rebuild its
  // derivations per render either. The tab-count assertions above are the
  // correctness half of this pair: they fail if memoising returns stale counts.
  it('does not rebuild the board index or the map model when only the tab changes', async () => {
    renderPage()
    countBoardSlotsSpy.mockClear()
    countMapUnitsSpy.mockClear()

    await userEvent.click(screen.getByRole('tab', { name: /Housing/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))

    expect(countBoardSlotsSpy).not.toHaveBeenCalled()
    expect(countMapUnitsSpy).not.toHaveBeenCalled()
  })

  it('does rebuild them when the roster payload actually changes', async () => {
    // The guard above must not be satisfiable by never computing at all.
    const { rerender } = renderPage()
    countBoardSlotsSpy.mockClear()
    countMapUnitsSpy.mockClear()

    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: [],
      units: [
        {
          unit_id: 'u1',
          code: 'cedar-1',
          name: 'Cedar 1',
          area_code: 'CG',
          area_name: 'Cedar Grove',
          is_container: false,
          is_active: true,
          map_x: 0.2,
          map_y: 0.3,
        },
      ],
      counts: {},
    }
    rerender(
      <MemoryRouter initialEntries={['/weekend/1000001']}>
        <Routes>
          <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(countBoardSlotsSpy).toHaveBeenCalled()
    expect(countMapUnitsSpy).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Component state across a tab switch (#2004)
// ---------------------------------------------------------------------------
//
// The three tabs used to render behind a bare `&&`, so switching away
// UNMOUNTED whichever one you had just left — and with it, any state that
// tab's own components held (the map's pan/zoom, the roster's scroll
// position). `SessionView.tsx` solves the same problem with
// `<Activity mode=…>`, which keeps a tab's subtree mounted — hidden, not
// gone — once it has been opened.
describe('tab component state survives switching (#2004)', () => {
  it('keeps a tab mounted, not torn down, once it has been opened', async () => {
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    expect(await screen.findByTestId('map-canvas')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))
    // A bare `&&` would have removed the map from the DOM here. Under
    // `Activity` it stays — hidden, not gone.
    expect(screen.getByTestId('map-canvas')).toBeInTheDocument()
  })

  it('survives a tab switch away and back with the map zoom intact', async () => {
    // Zoom buttons and the `1.0×` readout went with the control bar
    // (kindred#1997) — wheel is the remaining zoom path, same as
    // `LodgingMap.test.tsx`'s own tests drive it.
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    const canvas = await screen.findByTestId('map-canvas')
    const transform = () => screen.getByTestId('map-backdrop').style.transform
    const atRest = transform()

    fireEvent.wheel(canvas, { deltaY: -600 })
    const zoomed = transform()
    expect(zoomed).not.toBe(atRest)

    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))

    // A remount would reset to the identity viewport. Seeing the SAME zoomed
    // transform still on screen proves the SAME LodgingMap instance came
    // back, not a fresh one — exactly the acceptance criterion #2004 states:
    // "Map pan/zoom survives a tab switch away and back."
    expect(transform()).toBe(zoomed)
  })

  // The chunk-eagerness guard used to live here as "never mounts a tab that
  // has not been opened" — but with ~15 earlier tests in this file already
  // warming `React.lazy`'s cache, a `map-canvas`-absence check on a WARM
  // render can't distinguish "correctly gated" from "ungated but still
  // mid-flight," and in an ISOLATED `-t` run (cold, but nothing to compare
  // against) it can't either: `map-canvas` is absent either way before the
  // dynamic import settles (kindred#2059 review). Moved to
  // `WeekendRosterPage.codeSplitting.test.tsx`, which already exists to hold
  // exactly this kind of first-ever-render assertion, and strengthened there
  // to count Suspense fallbacks (1 gated, 2 ungated) rather than checking
  // content presence — a count catches the mutant in a fresh render even
  // when neither chunk has resolved yet.

  it('wires each tab to its own always-present tabpanel id, with no collisions', async () => {
    // All three panels exist simultaneously once all three have been
    // opened — the exact shape `Activity` produces, and the one a single
    // dynamic `weekend-panel-${view}` id could not have served without
    // either three elements colliding on one id or two tabs'
    // `aria-controls` dangling.
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    await screen.findByTestId('map-canvas')

    const tabs = screen.getAllByRole('tab')
    const controlledIds = tabs.map((tab) => tab.getAttribute('aria-controls'))

    expect(new Set(controlledIds).size).toBe(controlledIds.length)
    for (const id of controlledIds) {
      expect(id).toBeTruthy()
      const panel = document.getElementById(id ?? '')
      expect(panel).not.toBeNull()
      expect(panel).toHaveAttribute('role', 'tabpanel')
    }
  })

  it('exposes exactly one tabpanel to the accessibility tree, even once all three have been opened', async () => {
    // `Activity` sets `display:none` on the panel's CHILDREN when hidden —
    // not on the `role="tabpanel"` container itself, which stays mounted and
    // visible the moment a tab has ever been opened. Without `hidden` on the
    // container, a screen reader user would find all three panels (two of
    // them empty) instead of the one actually showing, and `aria-controls`
    // from an unselected tab would point at a live, exposed region.
    renderPage()
    await userEvent.click(screen.getByRole('tab', { name: /Roster/ }))
    await userEvent.click(screen.getByRole('tab', { name: /Map/ }))
    await screen.findByTestId('map-canvas')

    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
  })
})

describe('the weekend type is threaded to every surface (kindred#2765)', () => {
  // `sessionType` is computed ONCE from the selected session and handed down;
  // an adult weekend's stats bar and board both follow the adult rule.
  const nineGuests = Array.from({ length: 9 }, (_, i) => ({
    grain: 'person',
    household_cm_id: 0,
    person_cm_id: 400 + i,
    display_name: `Guest ${String(i)}`,
    party_size: 1,
    unit_code: 'ridge-a',
    unit_name: 'Ridge A',
    unit_codes: ['ridge-a'],
  }))
  const sharedCabin = { ...ONE_UNIT.units[0], shareability: 'shareable', sleeps: 15 }

  it('draws the adult stats bar and judges a shared cabin against 8 on an adult weekend', async () => {
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000002,
      parties: nineGuests,
      units: [sharedCabin],
      counts: { parties_total: 9, parties_assigned: 9, parties_unassigned: 0 },
    }
    renderPage('1000002')
    expect(screen.getByText(/shared-cabin places/)).toBeInTheDocument()
    expect(await screen.findByText('9/8')).toHaveClass('text-destructive')
  })

  it('keeps the family bar and bed figures on a family weekend', async () => {
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: nineGuests,
      units: [sharedCabin],
      counts: { parties_total: 9, parties_assigned: 9, parties_unassigned: 0 },
    }
    renderPage('1000001')
    expect(screen.queryByText(/shared-cabin places/)).not.toBeInTheDocument()
    expect(await screen.findByText('9/15')).toBeInTheDocument()
  })
})

describe('the figures beside the tabs (owner, 2026-12-26)', () => {
  beforeEach(() => {
    rosterQuery.data = {
      year: 2026,
      session_cm_id: 1000001,
      parties: [
        {
          grain: 'household',
          household_cm_id: 101,
          display_name: 'Birdsong Household',
          sort_name: 'Birdsong',
          party_size: 1,
          unit_code: '',
          unit_name: '',
          unit_codes: [],
          children: [{ person_cm_id: 9001, display_name: 'Pilar Birdsong', age: 6, grade: 0 }],
        },
      ],
      units: [],
      counts: { parties_total: 1, parties_assigned: 0, parties_unassigned: 1 },
    }
  })
  const amber = () => screen.getByRole('button', { name: '1 needs a cabin' })
  const openQueues = () => screen.queryAllByPlaceholderText('Filter by name...')

  it('sit on the tab row, before Print', () => {
    renderPage('1000001', 'housing')
    expect(screen.getByRole('tablist')).toContainElement(amber())
    expect(
      amber().compareDocumentPosition(screen.getByTestId('weekend-print-board')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('stick right under the app header as the page scrolls, on every tab', () => {
    // A viewer, as below: the roster's export button reads a query this file does not provide.
    isAdmin = false
    const removeHeader = standInAppHeader(65)
    try {
      for (const view of ['housing', 'roster', 'groups', 'map']) {
        const { unmount } = renderPage('1000001', view)
        expect(amber().closest('.sticky'), view).toHaveStyle({ top: '65px' })
        unmount()
      }
    } finally {
      removeHeader()
    }
  })

  it('open the list of families to place, and close it again', async () => {
    renderPage('1000001', 'housing')
    await screen.findByRole('button', { name: /1 unplaced parties/ })
    await userEvent.click(amber())
    expect(openQueues()).toHaveLength(1)
    expect(openQueues()[0]).toBeVisible()
    await userEvent.click(amber())
    expect(openQueues()).toHaveLength(0)
  })

  it('go to Housing first from a tab that has no such list', async () => {
    // A viewer: the roster's export button, which managers get, reads a query this file does not provide.
    isAdmin = false
    renderPage('1000001', 'roster')
    await userEvent.click(amber())
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByPlaceholderText('Filter by name...')).toBeVisible()
  })

  // A family's panel, opened from the list, keeps the list up beside it: the press on the switcher then closes neither.
  it('shut the list when the switcher opens another weekend', async () => {
    renderPage('fc1', 'housing')
    await screen.findByRole('button', { name: /1 unplaced parties/ })
    await userEvent.click(amber())
    const list = openQueues()[0]?.closest<HTMLElement>('[data-floating-badge]')
    await userEvent.click(within(list ?? document.body).getByText(/Birdsong/))
    expect(openQueues()).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: /Family Camp 1/ }))
    expect(openQueues()).toHaveLength(1)
    await userEvent.click(await screen.findByRole('option', { name: "Women's Weekend" }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/weekend\/ww\/housing$/)
    expect(openQueues()).toHaveLength(0)
  })

  it("open the map's own list on the Map tab, and only that one", async () => {
    renderPage('1000001', 'map')
    await screen.findByTestId('map-canvas')
    await userEvent.click(amber())
    expect(screen.getByRole('tab', { name: /Map/ })).toHaveAttribute('aria-selected', 'true')
    expect(openQueues()).toHaveLength(1)
    expect(openQueues()[0]).toBeVisible()
  })
})

describe('the grey notes under the figures (owner, 2026-12-26)', () => {
  beforeEach(() => {
    rosterQuery.data = {
      ...ONE_UNIT,
      units: [{ ...ONE_UNIT.units[0], sleeps: null }],
      counts: { unresolved_aliases: 3 },
    }
  })

  it('go to Setup, at the cabin, in the season on screen, with bunking.manage', () => {
    isAdmin = false
    permissions = new Set(['bunking.manage'])
    renderPage('1000001', 'housing', '?year=2026&q=sam')
    expect(screen.getByRole('link', { name: '1 space not measured' })).toHaveAttribute(
      'href',
      '/weekend/setup/units?cabin=ridge-a&year=2026'
    )
    expect(screen.getByRole('link', { name: '3 cabin names need mapping' })).toHaveAttribute(
      'href',
      '/weekend/setup/unresolved?year=2026'
    )
  })

  it('are plain words without it: Setup would turn them away', () => {
    isAdmin = false
    renderPage()
    expect(screen.getByText('1 space not measured, 3 cabin names need mapping')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /not measured|need mapping/ })).toBeNull()
  })
})

describe('the Requests tab (kindred#2828 ruling 2026-09-25)', () => {
  it('ends the tab strip on an adult weekend, counting the filings that need a guest', () => {
    renderPage('1000002')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Housing (0)',
      'Roster (0)',
      'Groups (0)',
      'Map (0)',
      'Requests (2)',
    ])
    expect(jotformWeekendQueue).toHaveBeenLastCalledWith(2026, 1000002, '', true)
  })

  it('never appears on Family Camp, whose share requests come from CampMinder', () => {
    renderPage('1000001')
    expect(screen.queryByRole('tab', { name: /Requests/ })).not.toBeInTheDocument()
    // Nor is the queue read there.
    expect(jotformWeekendQueue).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      true
    )
  })

  it('never appears for a caller without bunking.manage', () => {
    isAdmin = false
    renderPage('1000002')
    expect(screen.queryByRole('tab', { name: /Requests/ })).not.toBeInTheDocument()
  })

  it('shows no number while the queue is loading, never 0', () => {
    jotformWeekendQueue.mockReturnValue({ data: undefined, isLoading: true, error: null })
    renderPage('1000002')
    expect(screen.getByRole('tab', { name: /Requests/ })).toHaveTextContent(/^Requests$/)
  })

  it('opens at its own URL, with the queue read in the viewed scenario', async () => {
    renderPage('1000002', 'requests')
    expect(screen.getByRole('tab', { name: /Requests/ })).toHaveAttribute('aria-selected', 'true')
    // Lazy, like the board and the map: it paints once its chunk resolves.
    expect(await screen.findByTestId('requests-queue')).toHaveTextContent('1000002|')
  })

  it('puts the tab in the URL when chosen', async () => {
    renderPage('1000002')
    await userEvent.click(screen.getByRole('tab', { name: /Requests/ }))
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/1000002/requests')
    expect(await screen.findByTestId('requests-queue')).toBeInTheDocument()
  })

  it('falls back to Housing where the tab is not offered', () => {
    renderPage('1000001', 'requests')
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('requests-queue')).not.toBeInTheDocument()
  })

  it('falls back to Housing for a caller without bunking.manage', () => {
    isAdmin = false
    renderPage('1000002', 'requests')
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('requests-queue')).not.toBeInTheDocument()
  })
})

describe('a hard refresh on the Requests tab (scan of #2839)', () => {
  // Whether the tab is offered depends on the weekend's type, which arrives
  // with the sessions list. Until then `requests` is PENDING, not refused: the
  // page must neither show Housing nor mount it, or a reload of
  // /weekend/X/requests would paint (and fetch) the board first.
  function page() {
    return (
      <MemoryRouter initialEntries={['/weekend/1000002/requests']}>
        <Routes>
          <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    )
  }

  it('waits for the weekend instead of falling back to Housing', async () => {
    sessionsQuery.data = undefined
    sessionsQuery.isLoading = true
    const { rerender } = render(page())
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'false')
    expect(document.getElementById('weekend-panel-housing')?.childElementCount).toBe(0)

    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS] }
    sessionsQuery.isLoading = false
    rerender(page())
    expect(screen.getByRole('tab', { name: /Requests/ })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('requests-queue')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/weekend/1000002/requests')
    // Housing was never opened on the way.
    expect(document.getElementById('weekend-panel-housing')?.childElementCount).toBe(0)
  })

  it('still falls back to Housing once the weekend turns out to be Family Camp', () => {
    sessionsQuery.data = undefined
    sessionsQuery.isLoading = true
    // A fresh element each render: re-passing the same one lets React skip it.
    const familyPage = () => (
      <MemoryRouter initialEntries={['/weekend/1000001/requests']}>
        <Routes>
          <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
        </Routes>
      </MemoryRouter>
    )
    const { rerender } = render(familyPage())
    sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS] }
    sessionsQuery.isLoading = false
    rerender(familyPage())
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByTestId('requests-queue')).not.toBeInTheDocument()
  })

  it('falls back at once for a caller without bunking.manage, loading or not', () => {
    isAdmin = false
    sessionsQuery.data = undefined
    sessionsQuery.isLoading = true
    render(page())
    expect(screen.getByRole('tab', { name: /Housing/ })).toHaveAttribute('aria-selected', 'true')
  })
})
