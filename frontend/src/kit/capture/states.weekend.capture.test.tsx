// Capture proof for family `state` (07a, commit A): the weekend tab's lazy-chunk fallback. One
// render only: React.lazy caches the resolved chunk, so a second mount would never show it.
// Mock header follows pages/WeekendRosterPage.codeSplitting.test.tsx.
import { render, screen } from '@testing-library/react'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import WeekendRosterPage from '../../pages/WeekendRosterPage'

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
}))

// The Groups tab (kindred#1913) is a real React Query hook, and these page
// tests deliberately render without a QueryClientProvider — every other data
// hook here is mocked for the same reason. The tab strip reads only the count.
// The printed sheet repeats every unit name; this file is about the board's
// own chunk, and PrintableLodgingBoard.test.tsx covers the sheet.
vi.mock('../../components/weekend/PrintableLodgingBoard', () => ({
  PrintableLodgingBoard: () => null,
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

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// New since kindred#2538: WeekendScenarioPicker now keeps
// ScenarioManagementModal MOUNTED so its close can play an exit fade, and that
// modal calls `useSyncStatusAPI`, which calls `useAuth`. The dialog's query is
// gated on `isOpen`, but the hook itself runs at the permanent mount. The real
// app always has the provider (App.tsx wraps everything in AuthProvider); this
// file's convention, like WeekendRosterPage.test.tsx's, is to stub the
// auth-touching hooks rather than mount one.
vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({ data: undefined }),
}))

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})

// The board mounts `useLodgingPlacement`, which mounts a real `useMutation` —
// and that reaches for a QueryClient through react-query's own internals,
// which the `useQueryClient` stub above does not satisfy. Drag placement has
// its own tests in `components/weekend/LodgingBoard.drag.test.tsx`.
// kindred#2759 follow-up: the board reads the Jotform queue for its write-in
// picker (adult weekend, bunking.manage). An auth-touching query hook, stubbed
// here like the others; the picker has its own tests in writeInJotform.test.tsx.
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformQueue: () => ({ data: undefined, isLoading: false, error: null }),
  // The adult weekend's Requests tab count (kindred#2828 ruling 2026-09-25).
  useJotformWeekendQueue: () => ({ data: undefined, isLoading: false, error: null }),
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

// Same reasoning, for the cabin-weekend chip (kindred#2648 UI half): a real
// `useQuery`/`useMutation` inside `useSessionAttributionQueue` reaches for a
// QueryClient the `useQueryClient` stub does not satisfy. Its own suite is
// `components/weekend/CabinWeekendEntry.test.tsx`.
vi.mock('../../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: () => ({
    isLoading: false,
    error: null,
    data: [],
    items: [],
    confirm: vi.fn(),
    isConfirming: false,
  }),
}))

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

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

const FAMILY_CAMP_1 = {
  session_id: 'sess_1',
  session_cm_id: 1000001,
  name: 'Family Camp 1: Memorial Day Weekend',
  session_type: 'family',
  start_date: '2026-05-22 07:00:00.000Z',
  end_date: '2026-05-25 07:00:00.000Z',
}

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

function renderPage(view: string) {
  return render(
    <MemoryRouter initialEntries={[`/weekend/1000001/${view}`]}>
      <Routes>
        <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  sessionsQuery.data = { year: 2026, sessions: [FAMILY_CAMP_1] }
  sessionsQuery.isLoading = false
  sessionsQuery.error = null
  rosterQuery.data = ONE_UNIT
  rosterQuery.isLoading = false
  rosterQuery.error = null
})

describe('state capture: weekend roster tab fallback', () => {
  it('WeekendRosterPage housing tab fallback', async () => {
    renderPage('housing')
    const el = screen.getAllByTestId('lodging-view-loading')[0] as Element
    expectFixture('state', 'weekend-roster-page-tab-fallback', normalisedOuterHtml(el))
    // Let the real chunk settle so the test ends cleanly.
    expect(await screen.findByText('Ridge A', undefined, { timeout: 10000 })).toBeInTheDocument()
  }, 15000)
})
