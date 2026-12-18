// Commit A for plan 08 (overlays), summer group: request review dialogs, solver progress, social graph,
// friend-group popover, camper card menus, optimize menu, lock-groups tip, camper panel drawer states,
// solver run drawer and columns panel, pinned on the unmigrated call sites. Mocks follow each call site's
// own test; the camper panel's follow components/CamperDetailsPanel.test.tsx.
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import BunkSocialGraphModal from '../../components/BunkSocialGraphModal'
import CamperCard from '../../components/CamperCard'
import CamperDetailsPanel from '../../components/CamperDetailsPanel'
import LockGroupsHub from '../../components/LockGroupsHub'
import OptimizeBunksButton from '../../components/OptimizeBunksButton'
import RequestReviewPanel from '../../components/RequestReviewPanel'
import SolverProgressModal, { type SolverProgressState } from '../../components/SolverProgressModal'
import { FriendGroupPopover, type CamperAssignment } from '../../pages/ScenarioComparisonPage'
import { DrillDownDrawer } from '../../pages/summer/SolverDebugPage/DrillDownDrawer'
import { SolverFiltersBar } from '../../pages/summer/SolverDebugPage/SolverFiltersBar'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import { mockCamper, mockPerson } from '../../test/mockData'
import { render } from '../../test/testUtils'
import type { HistoricalRecord, JourneyCounts } from '../../hooks/camper/types'
import type { SolverRun } from '../../hooks/useSolverRuns'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import type { CamperSatisfaction, PerRequestStatus } from '../../types/satisfaction'
import type { LockGroupSummary } from '../../utils/scenarioComparisonUtils'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { canonical } from './overlaysCanonical'
import { CAPTURE_WAIT } from './wait'

// Configurable per-collection mock factories
const mockGetFullListPersons = vi.fn()
const mockGetFullListAttendees = vi.fn()
const mockGetFullListBunkAssignments = vi.fn()
const mockGetFullListBunkRequests = vi.fn()
const mockGetListOriginalBunkRequests = vi.fn()
const mockGetListPersons = vi.fn()
const mockGetListBunkRequests = vi.fn()

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => {
      switch (name) {
        case 'persons':
          return { getFullList: mockGetFullListPersons, getList: mockGetListPersons }
        case 'attendees':
          return { getFullList: mockGetFullListAttendees }
        case 'bunk_assignments':
          return { getFullList: mockGetFullListBunkAssignments }
        case 'bunk_requests':
          return {
            getFullList: mockGetFullListBunkRequests,
            getList: mockGetListBunkRequests,
            update: vi.fn().mockResolvedValue({}),
          }
        case 'original_bunk_requests':
          return { getList: mockGetListOriginalBunkRequests }
        default:
          return {
            getFullList: vi.fn().mockResolvedValue([]),
            getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
            update: vi.fn().mockResolvedValue({}),
          }
      }
    }),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

const mockUseCamperJourney = vi.fn()
vi.mock('../../hooks/camper/useCamperJourney', () => ({
  useCamperJourney: (...args: unknown[]) => mockUseCamperJourney(...args),
}))

function journeyWith(
  rows: HistoricalRecord[],
  counts: JourneyCounts = { summers: 0, familyWeekends: 0, adultWeekends: 0 }
) {
  return {
    rows,
    currentYearParentRows: [] as HistoricalRecord[],
    counts,
    isLoading: false,
    error: null,
    teenCabinsByWeekend: new Map(),
    adultCabinsByWeekend: new Map(),
    familyCabinsByWeekend: new Map(),
  }
}

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    pb: {},
    user: { id: 'admin', email: 'test@example.com' },
    isLoading: false,
    isAuthenticated: true,
    isBypassMode: false,
    login: vi.fn(),
    logout: vi.fn(),
    error: null,
    checkAuth: vi.fn().mockResolvedValue(true),
  }),
}))

const mockGetSatisfiedRequestInfo = vi.fn((personCmId: number): CamperSatisfaction => ({
  person_cm_id: personCmId,
  per_request: [] as PerRequestStatus[],
  counted_totals: {
    material_parent: { satisfied: 0, total: 0 },
    staff: { satisfied: 0, total: 0 },
  },
  immaterial: { satisfied: 0, total: 0 },
  flags: {
    parent_min_one_violation: false,
    staff_unsatisfied_alert: false,
    has_any_counted_request: false,
  },
}))
vi.mock('../../hooks', async () => {
  const actual = await vi.importActual<typeof import('../../hooks')>('../../hooks')
  return {
    ...actual,
    useBunkRequestContext: () => ({
      allRequests: [],
      hasRequests: () => false,
      getRequestsForCamper: () => [],
      getSatisfiedRequestInfo: (personCmId: number) => mockGetSatisfiedRequestInfo(personCmId),
      isLoading: false,
      error: null,
    }),
    useCamperHistoryContext: () => ({ getLastYearHistory: () => null }),
  }
})

const mockLockGroupContext: Record<string, unknown> = {
  isActionBarVisible: false,
  isDraftMode: false,
  groups: [],
  pendingCampers: [],
  addPendingCamper: vi.fn(),
  removePendingCamper: vi.fn(),
  getPendingAnimationDelay: () => 0,
  addCamperToGroup: vi.fn(),
  getCamperLockGroup: () => null,
  getCamperLockState: () => 'none' as const,
  getCamperLockGroupColor: () => undefined,
  getGroupMembers: () => [],
  createLockGroup: vi.fn(),
  deleteLockGroup: vi.fn(),
  setSelectedGroupId: vi.fn(),
  setIsLockPanelOpen: vi.fn(),
  isLoading: false,
}
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => mockLockGroupContext,
}))

vi.mock('@dnd-kit/sortable', () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}))

// RequestReviewPanel: a conflict is always on offer, so editing a request's type opens the dialog.
vi.mock('../../hooks/useOptimisticValidation', () => ({
  useOptimisticValidation: () => ({
    validateChange: vi.fn(),
    conflicts: [
      {
        conflictingRequest: {
          id: 'conflict-1',
          request_type: 'bunk_with',
          source_field: 'share_bunk_with',
        },
      },
    ],
    clearConflicts: vi.fn(),
  }),
}))

// BunkSocialGraphModal: no graph is ever built, so cytoscape and the services stay inert.
vi.mock('cytoscape', () => ({ default: Object.assign(vi.fn(), { use: vi.fn() }) }))
vi.mock('cytoscape-fcose', () => ({ default: vi.fn() }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() => new Promise(() => {})),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useScenario', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useScenario')>()),
  useScenario: () => ({ currentScenario: null }),
}))
vi.mock('../../services/socialGraph', () => ({
  socialGraphService: { getBunkSocialGraph: vi.fn(() => new Promise(() => {})) },
}))
vi.mock('../../services/GraphCacheService', () => ({
  graphCacheService: { getBunkGraph: vi.fn(() => new Promise(() => {})) },
}))

/** A minimal persons record for Emma Johnson, cm_id=100 */
const EMMA = mockPerson({ id: 'pb-emma', cm_id: 100, grade: 6, year: 2025, household_id: 0 })

/** Liam Garcia is the bunk-request target (different session, so declined) */
const LIAM = mockPerson({
  id: 'pb-liam',
  cm_id: 201,
  first_name: 'Liam',
  last_name: 'Garcia',
  gender: 'M',
  grade: 6,
  year: 2025,
  household_id: 0,
})

/**
 * Emma's resolved-with-decline-disposition bunk-with request targeting Liam
 * Garcia (different session).
 *
 * Production query at CamperDetailsPanel.tsx:422 filters `status = "resolved"`
 * — declined-disposition rows reach the panel by being `status='resolved'` with
 * a `disposition_reason` set, not by `status='declined'`. Fixture matches the
 * shape that can actually surface in prod (#1341).
 */
const DECLINED_REQUEST: Record<string, unknown> = {
  id: 'req-declined-1',
  requester_id: 100,
  requestee_id: 201,
  request_type: 'bunk_with',
  status: 'resolved',
  requested_person_name: 'Liam Garcia',
  disposition_reason: 'session_mismatch',
  year: 2025,
  session_id: 1001,
  is_reciprocal: false,
  confidence_score: 0.92,
  source_field: 'share_bunk_with',
  created: '2025-01-01T00:00:00Z',
  updated: '2025-01-01T00:00:00Z',
  collectionId: 'bunk_requests',
  collectionName: 'bunk_requests',
  metadata: {},
}

/**
 * A minimal attendee record for Emma. `expand.person` is what the camper
 * record's enrollment read (`useCamperEnrollment`, `expand: 'person,session'`)
 * gets back, and the Camp Journey section runs that read since kindred#2812.
 */
const EMMA_ATTENDEE: Record<string, unknown> = {
  id: 'att-emma',
  person: 'pb-emma',
  person_id: 100,
  session: 'sess-1',
  status: 'enrolled',
  status_id: 2,
  year: 2025,
  collectionId: 'attendees',
  collectionName: 'attendees',
  created: '2025-01-01T00:00:00Z',
  updated: '2025-01-01T00:00:00Z',
  expand: {
    person: EMMA,
    session: {
      id: 'sess-1',
      cm_id: 1001,
      name: 'Session 1',
      session_type: 'main',
    },
  },
}

/**
 * Set up per-collection mocks for a camper (Emma) with one declined request.
 * Persons is called twice: first for the main camper, then for the requestees.
 */
function setupDeclinedRequestMocks() {
  // First call: look up the main camper by cm_id (filter includes person cm_id)
  // Second call: look up requestees by cm_id (filter includes requestee cm_id list)
  mockGetFullListPersons.mockImplementation((opts: { filter?: string }) => {
    const filter = opts.filter ?? ''
    if (filter.includes(`cm_id = ${LIAM.cm_id}`)) {
      return Promise.resolve([LIAM])
    }
    return Promise.resolve([EMMA])
  })
  mockGetFullListAttendees.mockResolvedValue([EMMA_ATTENDEE])
  mockGetFullListBunkAssignments.mockResolvedValue([])
  mockGetFullListBunkRequests.mockResolvedValue([DECLINED_REQUEST])
  mockGetListPersons.mockResolvedValue({ items: [], totalItems: 0 })
  mockGetListOriginalBunkRequests.mockResolvedValue({ items: [], totalItems: 0 })
}

const RUN: SolverRun = {
  id: 'a',
  run_id: 'run_abc',
  status: 'success',
  created: '2026-05-08T10:14:00Z',
  stats: {
    status: 'OPTIMAL',
    walltime_seconds: 23.1,
    num_branches: 3210,
    num_conflicts: 147,
    model_num_variables: 14801,
    model_num_constraints: 46719,
    constraint_type_breakdown: { bool_and: 12403, bool_or: 96, linear: 33890 },
    solution_info: 'feasibility_jump_search worker 3',
    objective_value: 12847,
  },
  details: {
    git_sha: '8c9d2e7',
    source_label: '2 · CM',
    sweep_label: 'post-cleanup',
    config_snapshot: { 'constraint.grade_spread.max': '2' },
  },
}

const COMPLETED: SolverProgressState = {
  isOpen: true,
  phase: 'completed',
  elapsedSeconds: 60,
  timeLimit: 60,
  stats: {
    satisfied_request_count: 200,
    total_requests: 220,
    duration_seconds: 60,
    new_assignments: 100,
  },
}

function request(id: string, requester: number, requestee: number): BunkRequestsResponse {
  return {
    id,
    requester_id: requester,
    requestee_id: requestee,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.8,
  } as BunkRequestsResponse
}

function mockRequests(records: BunkRequestsResponse[]) {
  mockGetFullListBunkRequests.mockImplementation(() =>
    Promise.resolve(records.map((r) => ({ ...r })))
  )
  mockGetListBunkRequests.mockImplementation(() =>
    Promise.resolve({ items: records.map((r) => ({ ...r })), totalItems: records.length })
  )
}

function framed(el: Element): string {
  return normalisedHtml(canonical(el))
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  mockLockGroupContext['groups'] = []
  mockGetFullListPersons.mockResolvedValue([])
  mockGetFullListAttendees.mockResolvedValue([])
  mockGetFullListBunkAssignments.mockResolvedValue([])
  mockGetFullListBunkRequests.mockResolvedValue([])
  mockGetListPersons.mockResolvedValue({ items: [], totalItems: 0 })
  mockGetListBunkRequests.mockResolvedValue({ items: [], totalItems: 0 })
  mockGetListOriginalBunkRequests.mockResolvedValue({ items: [], totalItems: 0 })
  mockUseCamperJourney.mockReturnValue(journeyWith([]))
})

describe('plan 08 capture: summer dialogs', () => {
  it('dialog/request-conflict', async () => {
    window.localStorage.setItem(
      'kindred-requests-filters-1001',
      JSON.stringify({
        filters: { requestTypes: [], statuses: ['pending'], searchQuery: '' },
        sort: { sortBy: 'requester', sortOrder: 'asc' },
      })
    )
    mockRequests([request('rec-1', 510, 511)])
    render(<RequestReviewPanel sessionId={1001} year={2025} />)
    await waitFor(() => expect(screen.getAllByText('Pending').length).toBeGreaterThanOrEqual(1), {
      timeout: 3000,
    })
    // The row's own type editor (the filter bar has buttons of the same names).
    const typeButton = Array.from(document.querySelectorAll('button')).find(
      (b) => b.className.includes('justify-between') && b.textContent === 'Bunk With'
    )!
    fireEvent.click(typeButton)
    const option = Array.from(document.querySelectorAll('button')).find(
      (b) => b.className.includes('px-3 py-2') && b.textContent === 'Age Preference'
    )!
    fireEvent.click(option)
    const heading = await screen.findByText('Conflict Detected', undefined, CAPTURE_WAIT)
    const frame = heading.closest('.fixed.inset-0.z-\\[100\\]')!
    expectFixture('dialog', 'request-conflict', framed(frame))
  })

  it('dialog/request-bulk', async () => {
    window.localStorage.setItem(
      'kindred-requests-filters-1001',
      JSON.stringify({
        filters: { requestTypes: [], statuses: ['pending'], searchQuery: '' },
        sort: { sortBy: 'requester', sortOrder: 'asc' },
      })
    )
    mockRequests([request('rec-1', 510, 511), request('rec-2', 520, 521)])
    render(<RequestReviewPanel sessionId={1001} year={2025} />)
    await waitFor(() => expect(screen.getAllByText('Pending').length).toBeGreaterThanOrEqual(2), {
      timeout: 3000,
    })
    for (const cb of screen.getAllByRole('checkbox')) {
      if ((cb as HTMLInputElement).checked) continue
      fireEvent.click(cb)
      const bar = screen.queryByRole('toolbar', { name: /bulk actions/i })
      if (bar && within(bar).queryByText(/^2 selected$/)) break
    }
    const bar = await screen.findByRole('toolbar', { name: /bulk actions/i }, CAPTURE_WAIT)
    await userEvent.click(within(bar).getByRole('button', { name: /reject/i }))
    const dialog = await screen.findByRole('dialog', undefined, CAPTURE_WAIT)
    expectFixture('dialog', 'request-bulk', framed(dialog.parentElement!))
  })

  it('dialog/solver-progress', () => {
    render(<SolverProgressModal state={COMPLETED} onClose={() => {}} />)
    const frame = document.body.querySelector('.fixed.inset-0.z-\\[9999\\]')!
    expectFixture('dialog', 'solver-progress', framed(frame))
  })

  for (const [name, isOpen] of [
    ['social-graph-open', true],
    ['social-graph-closed', false],
  ] as const) {
    it(`dialog/${name}`, () => {
      const { container } = render(
        <BunkSocialGraphModal
          bunkCmId={1}
          bunkName="G-3"
          sessionCmId={1000001}
          year={2026}
          isOpen={isOpen}
          onClose={vi.fn()}
        />
      )
      expectFixture('dialog', name, framed(container.firstElementChild!))
    })
  }
})

describe('plan 08 capture: summer popovers', () => {
  it('popover/friend-group', () => {
    const base: CamperAssignment = {
      personId: 'p1',
      personCmId: 1001,
      name: 'Liam Garcia',
      firstName: 'Liam',
      lastName: 'Garcia',
      age: 11,
      grade: 5,
      gender: 'male',
      bunkId: 'b1',
      bunkName: 'Bunk A',
      bunkPlanId: 'plan1',
    }
    const camperById = new Map<number, CamperAssignment>([
      [1001, base],
      [1002, { ...base, personCmId: 1002, name: 'Olivia Chen' }],
    ])
    const group: LockGroupSummary = {
      id: 'g1',
      name: 'Pine Pals',
      color: '#ff0000',
      memberCmIds: [1001, 1002],
    }
    render(
      <FriendGroupPopover
        group={group}
        camperById={camperById}
        anchorRect={{ top: 100, left: 200, bottom: 120 }}
      />
    )
    expectFixture('popover', 'friend-group', framed(screen.getByTestId('friend-group-popover')))
  })

  async function openContextMenu() {
    mockLockGroupContext['groups'] = [{ id: 'g1', name: 'Pals', color: '#ff0000' }]
    rtlRender(
      <CamperCard
        camper={mockCamper({
          person_cm_id: 9001,
          name: 'Riley Sam',
          first_name: 'Riley',
          last_name: 'Sam',
          assigned_bunk_cm_id: 5001,
        })}
        isDraftMode
        onUnassign={vi.fn()}
      />
    )
    const card = document.querySelector('[data-camper-card], button') as HTMLElement
    fireEvent.contextMenu(card)
    await screen.findByText('View Details', undefined, CAPTURE_WAIT)
  }

  it('popover/context-menu', async () => {
    await openContextMenu()
    expectFixture('popover', 'context-menu', framed(document.querySelector('[data-context-menu]')!))
  })

  it('popover/context-submenu', async () => {
    await openContextMenu()
    fireEvent.mouseEnter(screen.getByText('Add to Group').closest('div.relative')!)
    await screen.findByText('Pals', undefined, CAPTURE_WAIT)
    expectFixture(
      'popover',
      'context-submenu',
      framed(document.querySelector('[data-context-menu]')!)
    )
  })

  it('popover/optimize-menu', () => {
    rtlRender(
      <OptimizeBunksButton
        isSolving={false}
        isApplyingResults={false}
        onRunSolver={vi.fn()}
        respectLocks={false}
        onRespectLocksChange={vi.fn()}
        lockedCount={0}
        unlockedCount={0}
      />
    )
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expectFixture('popover', 'optimize-menu', framed(document.querySelector('[role="listbox"]')!))
  })

  it('popover/hub-tip', () => {
    rtlRender(
      <LockGroupsHub
        groups={[]}
        membersByGroup={{}}
        pendingCampers={[]}
        selectedArea="all"
        campers={[]}
        onOpenPanel={vi.fn()}
        isDraftMode
      />
    )
    fireEvent.mouseEnter(screen.getByRole('button'))
    expectFixture('popover', 'hub-tip', framed(document.querySelector('.bottom-full')!))
  })

  it('popover/solver-columns', () => {
    rtlRender(
      <SolverFiltersBar
        filters={{}}
        onFiltersChange={vi.fn()}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        onColumnsChange={vi.fn()}
        sessions={[
          { cm_id: 1000001, name: 'Session 1', year: 2026 },
          { cm_id: 1000002, name: 'Session 2', year: 2026 },
        ]}
        onExport={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /columns/i }))
    expectFixture(
      'popover',
      'solver-columns',
      framed(document.querySelector('.absolute.right-0.z-20')!)
    )
  })
})

describe('plan 08 capture: summer drawers', () => {
  const noop = () => {}

  it('drawer/camper-loading', () => {
    render(<CamperDetailsPanel camperId="12345" onClose={noop} />)
    const shell = document.querySelector('[data-panel="camper-details"]')!
    expectFixture('drawer', 'camper-loading', framed(shell.parentElement!))
  })

  it('drawer/camper-not-found', async () => {
    render(<CamperDetailsPanel camperId="nonexistent" onClose={noop} />)
    await screen.findByText('Camper not found', undefined, CAPTURE_WAIT)
    const shell = document.querySelector('[data-panel="camper-details"]')!
    expectFixture('drawer', 'camper-not-found', framed(shell.parentElement!))
  })

  it('drawer/camper-content', async () => {
    setupDeclinedRequestMocks()
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    await screen.findByText('Bunking Preferences', undefined, CAPTURE_WAIT)
    await waitFor(() => {
      expect(screen.queryByText('Loading...')).toBeNull()
    }, CAPTURE_WAIT)
    const shell = document.querySelector('[data-panel="camper-details"]')!
    expectFixture('drawer', 'camper-content', framed(shell.parentElement!))
  })

  it('drawer/solver-run', () => {
    // The run time renders in local time ("3:14 AM" is 10:14Z in Pacific). Pin the zone so the fixture
    // holds on a UTC runner; the vmForks pool honours the assignment (src/test/processEnvTz.test.ts).
    const originalTz = process.env['TZ']
    process.env['TZ'] = 'America/Los_Angeles'
    try {
      const { container } = rtlRender(<DrillDownDrawer run={RUN} onClose={vi.fn()} />)
      expectFixture('drawer', 'solver-run', framed(container))
    } finally {
      if (originalTz === undefined) delete process.env['TZ']
      else process.env['TZ'] = originalTz
    }
  })
})
