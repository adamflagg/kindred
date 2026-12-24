// Commit A for plan 01, WeekendRosterPage: the View tabs on the Housing and Roster views, pinned on the
// unmigrated code. Mocks are pages/WeekendRosterPage.test.tsx's.
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import WeekendRosterPage from '../../pages/WeekendRosterPage'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const sessionsQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }
const rosterQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }

// Every address here is this season's own, so no other season is read.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => sessionsQuery,
  useWeekendRoster: () => rosterQuery,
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
vi.mock('../../components/weekend/PrintableLodgingBoard', () => ({
  PrintableLodgingBoard: () => <div data-testid="printable-lodging-board" />,
}))

vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({ data: { groups: [] }, isLoading: false, error: null }),
  useFriendGroupMutations: () => ({
    createGroup: vi.fn(),
    updateGroup: vi.fn(),
    updateGroupAsync: vi.fn().mockResolvedValue({}),
    deleteGroup: vi.fn(),
    isPending: false,
  }),
}))

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
  useYear: () => 2026,
}))

// Scenario creation (POST /api/scenarios, kindred#2021) reaches
// `useApiWithAuth` and `useQueryClient` through `useCreateScenario` — kept
// stubbed here even though `useScenario` below is fully mocked, since a
// real AuthProvider is otherwise required for `useApiWithAuth` to resolve.
// Without them every test in the file dies on "useAuth must be used within
// an AuthProvider".
vi.mock('../../hooks/useApiWithAuth', () => ({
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
vi.mock('../../hooks/useSyncStatusAPI', () => ({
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
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformQueue: () => ({ data: undefined, isLoading: false, error: null }),
  useJotformWeekendQueue: (...args: unknown[]) => jotformWeekendQueue(...args) as unknown,
}))
vi.mock('../../components/admin/lodging/JotformQueue', () => ({
  JotformQueue: (props: { year: number; sessionCmId: number; scenario: string }) => (
    <div data-testid="requests-queue">{`${String(props.sessionCmId)}|${props.scenario}`}</div>
  ),
}))

vi.mock('../../hooks/useLodgingPlacement', () => ({
  useLodgingPlacement: () => ({ move: vi.fn(() => Promise.resolve()), isMoving: false }),
}))
vi.mock('../../hooks/useSpaceSwap', () => ({
  useSpaceSwap: () => ({ swap: vi.fn(() => Promise.resolve()) }),
}))

// Same reason, same board: the reserve/release control mounts a real
// `useMutation` too. Its gate is pinned in
// `components/weekend/LodgingBoard.availability.test.tsx`.
vi.mock('../../hooks/useUnitAvailability', () => ({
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
vi.mock('../../hooks/usePushPreview', () => ({
  usePushPreview: () => ({ data: undefined, isPending: false, error: null }),
}))

// Same reasoning as usePushPreview above: a real useQuery/useMutation here
// reaches for react-query internals this file's own top-level
// `@tanstack/react-query` mock does not satisfy. The chip's own behaviour
// (count derivation, RBAC gate) is pinned in
// `components/weekend/CabinWeekendEntry.test.tsx`; this file only proves the
// page threads its own `selectedCmId`/`canManageLodging` into it correctly.
const attributionQuery = vi.fn()
vi.mock('../../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: () => attributionQuery(),
}))

vi.mock('../../hooks/useUnitMerge', () => ({
  useUnitMerge: () => ({
    setCombined: vi.fn(() => Promise.resolve()),
    pendingUnitId: null,
  }),
}))

// Board notes mount a scope around the board. Its data layer has its own
// suite (hooks/useSubjectNotes.test.tsx); these page tests render without a
// QueryClientProvider, so it is stubbed like every other hook here.
const subjectNotesSpy = vi.fn()
vi.mock('../../hooks/useSubjectNotes', () => ({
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
vi.mock('../../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useScenario')>()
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

vi.mock('../../hooks/usePermissions', () => ({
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

vi.mock('../../components/weekend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/weekend')>()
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

function renderPage(ref: string, view: string) {
  return render(
    <MemoryRouter initialEntries={[`/weekend/${ref}/${view}`]}>
      <Routes>
        <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  isAdmin = true
  permissions = new Set()
  sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS] }
  sessionsQuery.isLoading = false
  sessionsQuery.error = null
  rosterQuery.data = { year: 2026, session_cm_id: 1000001, parties: [], units: [], counts: {} }
  rosterQuery.isLoading = false
  rosterQuery.error = null
  jotformWeekendQueue.mockReset().mockReturnValue({
    data: { year: 2026, unmatched: [{ submission_id: '66a' }, { submission_id: '66b' }] },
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

describe('plan 01 capture: WeekendRosterPage', () => {
  it.each(['housing', 'roster'])('page-tabs: the View tabs on the %s view', (view) => {
    const rendered = renderPage('1000001', view)
    const nav = rendered.container.querySelector('nav[aria-label="View"]')
    expect(nav).not.toBeNull()
    // The Print button is plan 12's button, not a tab: cut it from the clone.
    const clone = nav!.cloneNode(true) as Element
    clone.querySelector('[data-testid="weekend-print-board"]')?.remove()
    expect(clone.querySelectorAll('[role="tab"]').length).toBeGreaterThan(1)
    expectFixture('page-tabs', `weekend-roster-${view}`, normalisedOuterHtml(clone))
  })
})

describe('card surfaces: WeekendRosterPage', () => {
  it('card-weekend-roster-header', () => {
    const rendered = renderPage('1000001', 'housing')
    const card = rendered.container.querySelector('header > div.card-lodge')
    if (!card) throw new Error('header card not found')
    expectFixture('card', 'weekend-roster-page-405', normalisedOuterHtml(card))
  })

  it('card-lodging-board', async () => {
    const rendered = renderPage('1000001', 'housing')
    const card = await waitFor(() => {
      const found = rendered.container.querySelector('div.card-lodge.overflow-hidden')
      if (!found) throw new Error('board card not yet drawn')
      return found
    }, CAPTURE_WAIT)
    expectFixture('card', 'lodging-board-790', normalisedOuterHtml(card))
  })

  it('card-lodging-map', async () => {
    const rendered = renderPage('1000001', 'map')
    const card = await waitFor(() => {
      const found = rendered.container.querySelector('div.card-lodge.overflow-hidden')
      if (!found) throw new Error('map card not yet drawn')
      return found
    }, CAPTURE_WAIT)
    expectFixture('card', 'lodging-map-670', normalisedOuterHtml(card))
  })
})
