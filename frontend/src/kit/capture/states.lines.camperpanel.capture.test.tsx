// Capture proof for family `state` (07b, commit A): the camper details panel's failed and
// empty lines. Mock header follows components/CamperDetailsPanel.test.tsx.
import { beforeEach, describe, it, vi } from 'vitest'
import { render, screen } from '../../test/testUtils'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import CamperDetailsPanel from '../../components/CamperDetailsPanel'
import { mockPerson } from '../../test/mockData'
import type { CamperSatisfaction, PerRequestStatus } from '../../types/satisfaction'
import type { HistoricalRecord, JourneyCounts } from '../../hooks/camper/types'
import { CAPTURE_WAIT } from './wait'

// Configurable per-collection mock factories
const mockGetFullListPersons = vi.fn()
const mockGetFullListAttendees = vi.fn()
const mockGetFullListBunkAssignments = vi.fn()
const mockGetFullListBunkRequests = vi.fn()
const mockGetListOriginalBunkRequests = vi.fn()
const mockGetListPersons = vi.fn()

// Mock the pocketbase module with per-collection dispatch
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => {
      switch (name) {
        case 'persons':
          return {
            getFullList: mockGetFullListPersons,
            getList: mockGetListPersons,
          }
        case 'attendees':
          return { getFullList: mockGetFullListAttendees }
        case 'bunk_assignments':
          return { getFullList: mockGetFullListBunkAssignments }
        case 'bunk_requests':
          return { getFullList: mockGetFullListBunkRequests }
        case 'original_bunk_requests':
          return { getList: mockGetListOriginalBunkRequests }
        default:
          return {
            getFullList: vi.fn().mockResolvedValue([]),
            getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
          }
      }
    }),
    authStore: {
      isValid: true,
      token: 'mock-token',
      model: { id: 'admin' },
    },
  },
}))

// Mock useYear hook
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2025,
}))

// The Camp Journey rows and the quick-stats count line come from the one
// shared journey feed (useCamperJourney). Its own
// household/auth/housing plumbing is tested in useCamperJourney.test.tsx;
// here it is a plain source of rows and counts.
const mockUseCamperJourney = vi.fn()
vi.mock('../../hooks/camper/useCamperJourney', () => ({
  useCamperJourney: (...args: unknown[]) => mockUseCamperJourney(...args),
}))

function journeyWith(
  rows: HistoricalRecord[],
  counts: JourneyCounts = { summers: 0, familyWeekends: 0, adultWeekends: 0 }
) {
  // Q9 (owner, 2026-09-22 late): the real hook always returns a Map here
  // (never undefined) — tests that need a populated one override the field.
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

// Mock AuthContext — AllCamperRequestsModal calls useAuth() at module load,
// even when isOpen=false, so tests need an AuthContext-shaped stub.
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

// Configurable mock for getSatisfiedRequestInfo — overridden in alert tests.
// Default returns empty CamperSatisfaction so existing tests are unaffected.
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

// Mock useBunkRequestContext — CamperDetailsPanel uses getSatisfiedRequestInfo
// from BunkRequestProvider to derive the unsatisfied-requests alert in parity
// with CamperCard. Default to "no requests / nothing satisfied" so existing
// tests don't have to think about request data.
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
  }
})

// Mutable mock for LockGroupContext so tests can toggle isActionBarVisible
const mockLockGroupContext: { isActionBarVisible: boolean } & Record<string, unknown> = {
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
  isLoading: false,
}
// Mock LockGroupContext — CamperDetailsPanel uses it for alert derivation
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => mockLockGroupContext,
}))

// ---------------------------------------------------------------------------
// Shared fixture data (fictional names per CLAUDE.md)
// ---------------------------------------------------------------------------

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

describe('state capture: camper details panel lines', () => {
  const noop = () => {}

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetFullListPersons.mockResolvedValue([])
    mockGetFullListAttendees.mockResolvedValue([])
    mockGetFullListBunkAssignments.mockResolvedValue([])
    mockGetFullListBunkRequests.mockResolvedValue([])
    mockGetListPersons.mockResolvedValue({ items: [], totalItems: 0 })
    mockGetListOriginalBunkRequests.mockResolvedValue({ items: [], totalItems: 0 })
    mockUseCamperJourney.mockReturnValue(journeyWith([]))
  })

  it('CamperDetailsPanel parent input failed', async () => {
    setupDeclinedRequestMocks()
    mockGetListOriginalBunkRequests.mockRejectedValue(new Error('Boom'))
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    const el = await screen.findByTestId('original-bunk-data-error', undefined, CAPTURE_WAIT)
    expectFixture('state', 'camper-details-panel-parent-input-failed', normalisedOuterHtml(el))
  })

  it('CamperDetailsPanel journey failed with no rows', async () => {
    setupDeclinedRequestMocks()
    mockUseCamperJourney.mockReturnValue({ ...journeyWith([]), error: new Error('Boom') })
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    const el = await screen.findByText("Couldn't load past years", undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-details-panel-journey-failed',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })

  // Scan follow-up (#3582): the test above still lands on the rows branch (the enrolment read
  // adds this year's row). With no enrolment there are no rows, so the error line stands alone.
  // Fixture generated on the unmigrated base tree, asserted at head.
  it('CamperDetailsPanel journey failed with no rows at all', async () => {
    setupDeclinedRequestMocks()
    mockGetFullListAttendees.mockResolvedValue([])
    mockUseCamperJourney.mockReturnValue({ ...journeyWith([]), error: new Error('Boom') })
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    const el = await screen.findByText("Couldn't load past years", undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-details-panel-journey-failed-no-rows',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })

  it('CamperDetailsPanel journey failed under rows', async () => {
    setupDeclinedRequestMocks()
    const rows = [
      {
        year: 2024,
        sessionName: 'Session 2',
        sessionType: 'main',
      } as unknown as HistoricalRecord,
    ]
    mockUseCamperJourney.mockReturnValue({
      ...journeyWith(rows),
      counts: { summers: 1, familyWeekends: 0, adultWeekends: 0 },
      error: new Error('Boom'),
    })
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    const el = await screen.findByText("Couldn't load past years", undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-details-panel-journey-failed-under-rows',
      normalisedOuterHtml(el)
    )
  })

  it('CamperDetailsPanel embedded not found', async () => {
    render(<CamperDetailsPanel camperId="100" onClose={noop} embedded />)
    const el = await screen.findByText('Camper not found', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'camper-details-panel-embedded-not-found',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })

  it('CamperDetailsPanel not found', async () => {
    render(<CamperDetailsPanel camperId="100" onClose={noop} />)
    const el = await screen.findByText('Camper not found', undefined, CAPTURE_WAIT)
    expectFixture('state', 'camper-details-panel-not-found', normalisedOuterHtml(el))
  })
})
