// Capture proof for family `button` (12a, commit A): the Camper details panel footer and the
// request review toolbar, which sit inside heavy hosts; each fixture is the face only.
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import CamperDetailsPanel from '../../components/CamperDetailsPanel'
import RequestReviewPanel from '../../components/RequestReviewPanel'
import { render, waitFor } from '../../test/testUtils'
import { mockPerson } from '../../test/mockData'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const mockGetFullListPersons = vi.fn()
const mockGetFullListAttendees = vi.fn()
const mockRequests = vi.fn()

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => {
      switch (name) {
        case 'persons':
          return {
            getFullList: mockGetFullListPersons,
            getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
          }
        case 'attendees':
          return { getFullList: mockGetFullListAttendees }
        case 'bunk_requests':
          return {
            getFullList: () => mockRequests(),
            getList: async () => ({ items: await mockRequests(), totalItems: 1 }),
            update: vi.fn().mockResolvedValue({}),
          }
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
vi.mock('../../hooks/camper/useCamperJourney', () => ({
  useCamperJourney: () => ({
    rows: [],
    currentYearParentRows: [],
    counts: { summers: 0, familyWeekends: 0, adultWeekends: 0 },
    isLoading: false,
    error: null,
    teenCabinsByWeekend: new Map(),
    adultCabinsByWeekend: new Map(),
    familyCabinsByWeekend: new Map(),
  }),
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

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))

describe('button capture 12a: heavy Summer hosts', () => {
  it('components/CamperDetailsPanel.tsx:1375,:1390,:1399 full details, CampMinder and close', async () => {
    const emma = mockPerson({ id: 'pb-emma', cm_id: 100, grade: 6, year: 2025, household_id: 0 })
    mockGetFullListPersons.mockResolvedValue([emma])
    mockGetFullListAttendees.mockResolvedValue([
      {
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
          person: emma,
          session: { id: 'sess-1', cm_id: 1001, name: 'Session 1', session_type: 'main' },
        },
      },
    ])
    mockRequests.mockResolvedValue([])
    render(<CamperDetailsPanel camperId="100" onClose={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Full Details')).toBeInTheDocument(), CAPTURE_WAIT)
    const link = screen.getByText('Full Details').closest('a')!
    const campminder = screen.getByText('CampMinder', { selector: 'span' }).closest('a')!
    const close = screen.getByRole('button', { name: 'Close' })
    expectFixture(
      'button',
      'camper-details-panel-1375',
      snip([link, campminder, close].map((el) => el))
    )
  })

  it('components/RequestReviewPanel.tsx:1013,:1037 create and undo', async () => {
    mockRequests.mockResolvedValue([
      {
        id: 'req-approve-1',
        requester_id: 100,
        requestee_id: 101,
        session_id: 1001,
        year: 2025,
        status: 'pending',
        request_type: 'bunk_with',
        confidence_score: 0.9,
      },
    ])
    render(<RequestReviewPanel sessionId={1001} year={2025} />)
    const approve = (await screen.findAllByTitle('Approve', {}, { timeout: 3000 }))[0]!
    fireEvent.click(approve)
    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'Confirm' }, CAPTURE_WAIT))
    await waitFor(() => expect(q('button[aria-label^="Undo"]').length).toBe(1), { timeout: 3000 })
    expectFixture(
      'button',
      'request-review-panel-1013',
      snip([
        ...q('button.bg-forest-700').filter((b) => b.textContent.includes('Create')),
        ...q('button[aria-label^="Undo"]'),
      ])
    )
  }, 15000)
})
