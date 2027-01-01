// Capture proof for family `chip` (03b, commit A): the Adult / Family chip in the weekend roster head.
// Mocks follow chrome.weekend-roster.capture.test.tsx (heavy tab bodies stubbed to nothing).
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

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

// Every address here is this season's own, so no other season is read.
vi.mock('../../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => ({
    data: { year: 2026, sessions: [FAMILY_CAMP_1, WOMENS] },
    isLoading: false,
    error: null,
  }),
  useWeekendRoster: () => ({
    data: { year: 2026, session_cm_id: 1000001, parties: [], units: [], counts: {} },
    isLoading: false,
    error: null,
  }),
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
  useHouseholdJourney: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../components/weekend/PrintableLodgingBoard', () => ({
  PrintableLodgingBoard: () => null,
}))
vi.mock('../../components/weekend/LodgingBoard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/weekend/LodgingBoard')>()),
  LodgingBoard: () => null,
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
vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({ data: undefined }),
}))
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>()
  return { ...actual, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }
})
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformQueue: () => ({ data: undefined, isLoading: false, error: null }),
  useJotformWeekendQueue: () => ({
    data: { year: 2026, unmatched: [{ submission_id: '66a' }, { submission_id: '66b' }] },
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../components/admin/lodging/JotformQueue', () => ({ JotformQueue: () => null }))
vi.mock('../../hooks/useLodgingPlacement', () => ({
  useLodgingPlacement: () => ({ move: vi.fn(() => Promise.resolve()), isMoving: false }),
}))
vi.mock('../../hooks/useUnitAvailability', () => ({
  useUnitAvailability: () => ({
    setAvailability: vi.fn(() => Promise.resolve()),
    pendingUnitId: '',
  }),
}))
vi.mock('../../hooks/usePushPreview', () => ({
  usePushPreview: () => ({ data: undefined, isPending: false, error: null }),
}))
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
vi.mock('../../hooks/useUnitMerge', () => ({
  useUnitMerge: () => ({ setCombined: vi.fn(() => Promise.resolve()), pendingUnitId: null }),
}))
vi.mock('../../hooks/useSubjectNotes', () => ({
  useSubjectNotes: () => ({ data: { notes: [] } }),
  useSaveSubjectNote: () => ({ mutateAsync: vi.fn() }),
  usePromoteSubjectNote: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('../../hooks/useScenario', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useScenario')>()),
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
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))

const { default: WeekendRosterPage } = await import('../../pages/WeekendRosterPage')

function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/weekend/:sessionRef/:view?" element={<WeekendRosterPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('chip capture 03b: weekend roster page', () => {
  it('pages/WeekendRosterPage.tsx:476 family', () => {
    renderAt('/weekend/1000001/roster')
    expectFixture('chip', 'weekend-roster-page-family', normalisedHtml(screen.getByRole('banner')))
  })

  it('pages/WeekendRosterPage.tsx:476 adult', () => {
    renderAt('/weekend/1000002/roster')
    expectFixture('chip', 'weekend-roster-page-adult', normalisedHtml(screen.getByRole('banner')))
  })
})
