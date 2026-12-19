// Commit A for plan 10 (page chrome): the forest heads of the camper details panel (embedded and
// slide-in), the household year-members modal and the lodging unit editor, pinned on the unmigrated
// components. The panel harness is copied from other.summer-camper.capture.test.tsx; the modal and
// the units panel follow their own tests. Names are fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { HistoricalRecord } from '../../hooks/camper/types'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { mockPerson } from '../../test/mockData'
import { render as renderWithProviders } from '../../test/testUtils'
import type { HouseholdJourneyRow } from '../../types/lodging'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockGetFullListPersons = vi.fn()
const mockGetFullListAttendees = vi.fn()
const mockGetFullListBunkAssignments = vi.fn()
const mockGetFullListBunkRequests = vi.fn()
const mockGetListOriginalBunkRequests = vi.fn()
const mockGetListPersons = vi.fn()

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
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../../hooks/useCurrentYear', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useCurrentYear')>()),
  useYear: () => 2025,
}))

const mockUseCamperJourney = vi.fn()
vi.mock('../../hooks/camper/useCamperJourney', () => ({
  useCamperJourney: (...args: unknown[]) => mockUseCamperJourney(...args),
}))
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
vi.mock('../../hooks', async () => {
  const actual = await vi.importActual<typeof import('../../hooks')>('../../hooks')
  return {
    ...actual,
    useBunkRequestContext: () => ({
      allRequests: [],
      hasRequests: () => false,
      getRequestsForCamper: () => [],
      getSatisfiedRequestInfo: (personCmId: number) => ({
        person_cm_id: personCmId,
        per_request: [],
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
      }),
      isLoading: false,
      error: null,
    }),
  }
})
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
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
  }),
}))
// The overlay's own markup is what is pinned; the card inside it is a stub.
vi.mock('../../components/CamperCard', () => ({
  default: ({ camper }: { camper: { name: string } }) => <div>{camper.name}</div>,
}))

const HOUSEHOLD = 777
const EMMA = mockPerson({
  id: 'pb-emma',
  cm_id: 100,
  grade: 6,
  year: 2025,
  household_id: HOUSEHOLD,
})
const NOAH = mockPerson({
  id: 'pb-noah-j',
  cm_id: 3000010,
  first_name: 'Noah',
  preferred_name: '',
  last_name: 'Johnson',
  gender: 'M',
  grade: 7,
  year: 2025,
  household_id: HOUSEHOLD,
})
const MIA = mockPerson({
  id: 'pb-mia',
  cm_id: 3000012,
  first_name: 'Mia',
  preferred_name: '',
  last_name: 'Johnson',
  grade: 0,
  age: 4.05,
  year: 2025,
  household_id: HOUSEHOLD,
})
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
    session: { id: 'sess-1', cm_id: 1001, name: 'Session 1', session_type: 'main' },
  },
}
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
const attendee = (
  personCmId: number,
  session: { id: string; name: string; session_type: string }
) => ({
  id: `att-${String(personCmId)}-${session.id}`,
  person_id: personCmId,
  status: 'enrolled',
  status_id: 2,
  year: 2025,
  expand: { session: { cm_id: 1, start_date: '2025-06-01', ...session } },
})
const obr = (field: string, content: string) => ({
  id: `obr-${field}`,
  field,
  content,
  requester: 'pb-emma',
  year: 2025,
  created: '2025-01-01T00:00:00Z',
  updated: '2025-05-01T00:00:00Z',
  collectionId: 'original_bunk_requests',
  collectionName: 'original_bunk_requests',
  expand: { requester: { first_name: 'Emma', last_name: 'Johnson' } },
})

const JOURNEY_ROWS: HistoricalRecord[] = [
  { year: 2025, sessionName: 'Session 1', sessionType: 'main', bunkName: 'Unassigned' },
  { year: 2024, sessionName: 'Session 3', sessionType: 'main', bunkName: 'G-8B' },
  { year: 2024, sessionName: 'Session 3a', sessionType: 'embedded', bunkName: 'G-4A' },
  {
    year: 2023,
    sessionName: 'Session 2',
    sessionType: 'main',
    bunkName: 'G-6C',
    bunkNameRecorded: 'Cabin Six C',
  },
  { year: 2022, sessionName: 'Session 4', sessionType: 'main', attendeeStatus: 'waitlisted' },
]

function setupPanelMocks() {
  mockGetListPersons.mockResolvedValue({ items: [EMMA], totalItems: 1 })
  mockGetFullListPersons.mockImplementation((opts: { filter?: string } = {}) => {
    const filter = opts.filter ?? ''
    if (filter.includes(`cm_id = ${LIAM.cm_id}`)) return Promise.resolve([LIAM])
    if (filter.includes(`household_id = ${String(HOUSEHOLD)}`)) {
      return Promise.resolve([NOAH, MIA])
    }
    return Promise.resolve([EMMA])
  })
  mockGetFullListAttendees.mockImplementation((opts: { filter?: string } = {}) => {
    const filter = opts.filter ?? ''
    if (filter.includes(`person_id = ${String(NOAH.cm_id)}`)) {
      return Promise.resolve([
        attendee(NOAH.cm_id, { id: 's-4', name: 'Session 4', session_type: 'main' }),
      ])
    }
    if (filter.includes(`person_id = ${String(MIA.cm_id)}`)) {
      return Promise.resolve([
        attendee(MIA.cm_id, { id: 's-fc2', name: 'Family Camp 2', session_type: 'family' }),
      ])
    }
    return Promise.resolve([EMMA_ATTENDEE])
  })
  mockGetFullListBunkAssignments.mockImplementation((opts: { filter?: string } = {}) => {
    if ((opts.filter ?? '').includes('pb-noah-j')) {
      return Promise.resolve([{ expand: { bunk: { name: 'Bunk 12' } } }])
    }
    return Promise.resolve([])
  })
  mockGetFullListBunkRequests.mockResolvedValue([DECLINED_REQUEST])
  mockGetListOriginalBunkRequests.mockResolvedValue({
    items: [
      obr('bunk_request_form', 'Riley Sam, Olivia Chen'),
      obr('staff_not_bunk_with', 'Noah Garcia'),
      obr('internal_notes', 'Prefers a quiet cabin'),
    ],
    totalItems: 3,
  })
  mockUseCamperJourney.mockReturnValue({
    rows: JOURNEY_ROWS.slice(1),
    currentYearParentRows: [] as HistoricalRecord[],
    counts: { summers: 4, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
    teenCabinsByWeekend: new Map(),
    adultCabinsByWeekend: new Map(),
    familyCabinsByWeekend: new Map(),
  })
}

const listLodgingUnits = vi.fn()
const listLodgingAreas = vi.fn()
vi.mock('../../services/lodgingCrud', () => ({
  listLodgingUnits: (...args: unknown[]) => listLodgingUnits(...args),
  listLodgingAreas: (...args: unknown[]) => listLodgingAreas(...args),
  deactivateLodgingUnit: vi.fn(),
  confirmLodgingUnits: vi.fn(),
  createLodgingUnit: vi.fn(),
  updateLodgingUnit: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../components/admin/lodging/LodgingAreasDrawer', () => ({
  LodgingAreasDrawer: () => null,
}))
Element.prototype.scrollIntoView = vi.fn()

const { default: CamperDetailsPanel } = await import('../../components/CamperDetailsPanel')
const { HouseholdYearMembersModal } =
  await import('../../components/weekend/HouseholdYearMembersModal')
const { LodgingUnitsPanel } = await import('../../components/admin/lodging/LodgingUnitsPanel')

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})
beforeEach(() => {
  vi.clearAllMocks()
  setupPanelMocks()
  listLodgingAreas.mockResolvedValue([
    { id: 'area_1', name: 'North Zone', code: 'NORTH', map_x: 0, map_y: 0, sort_order: 1 },
  ])
  listLodgingUnits.mockResolvedValue([
    {
      id: 'u1',
      area: 'area_1',
      name: 'Cabin A',
      code: 'cabin-a',
      parent_unit: '',
      map_x: 0,
      map_y: 0,
      sleeps: 4,
      beds: null,
      bathroom: 'none',
      bathroom_group: '',
      near_bathhouse: false,
      has_power: false,
      has_ac: false,
      has_fridge: false,
      is_accessible: false,
      has_tub: false,
      has_crib: false,
      has_changing_table: false,
      has_shared_fridge: false,
      inventory_class: 'family_pool',
      is_confirmed: false,
      is_active: true,
      is_container: false,
      notes: '',
    },
  ])
})

function headOf(el: Element | null | undefined): string {
  const head = el?.closest('div.bg-gradient-to-br, div.bg-gradient-to-r')
  if (!head) throw new Error('no anchor')
  return normalisedOuterHtml(head)
}

describe('plan 10 capture: drawer and modal heads', () => {
  it('panel-head-embedded', async () => {
    const view = renderWithProviders(
      <CamperDetailsPanel camperId="100" onClose={vi.fn()} embedded={true} />
    )
    await screen.findByText('Siblings', undefined, CAPTURE_WAIT)
    expectFixture(
      'page-head',
      'panel-head-embedded',
      headOf(document.querySelector('div.h-12.w-12.rounded-xl'))
    )
    view.unmount()
  })

  it('panel-head-slide-in', async () => {
    const view = renderWithProviders(<CamperDetailsPanel camperId="100" onClose={vi.fn()} />)
    await screen.findByText('Siblings', undefined, CAPTURE_WAIT)
    expectFixture(
      'page-head',
      'panel-head-slide-in',
      headOf(document.querySelector('div.h-16.w-16.rounded-2xl'))
    )
    view.unmount()
  })

  it('year-members-modal-head', () => {
    const row = {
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
    } as unknown as HouseholdJourneyRow
    const view = render(
      <MemoryRouter>
        <HouseholdYearMembersModal
          isOpen
          onClose={vi.fn()}
          row={row}
          familyLabel="The Johnson Family"
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-head',
      'year-members-modal-head',
      headOf(screen.getByRole('heading', { level: 2 }))
    )
    view.unmount()
  })

  it('lodging-unit-editor-head', async () => {
    const year: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026],
      isTransitioning: false,
      isYearReady: true,
    }
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <CurrentYearContext.Provider value={year}>
          <LodgingUnitsPanel />
        </CurrentYearContext.Provider>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText('Cabin A')).toBeInTheDocument(), CAPTURE_WAIT)
    await userEvent.click(screen.getByRole('button', { name: 'New unit' }))
    expectFixture(
      'page-head',
      'lodging-unit-editor-head',
      headOf(await screen.findByRole('heading', { name: 'Add a unit' }, CAPTURE_WAIT))
    )
    view.unmount()
  })
})
