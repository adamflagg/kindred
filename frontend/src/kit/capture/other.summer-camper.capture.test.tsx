// Commit A for plan 13 (summer camper group): avatar tiles, the details-panel section headers,
// the journey grid and the drag overlay, pinned on the unmigrated code. Mocks follow
// components/CamperDetailsPanel.test.tsx; data is fictional.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import CamperCard from '../../components/CamperCard'
import FirstPickBadge from '../../components/camper/FirstPickBadge'
import CamperDetailsPanel from '../../components/CamperDetailsPanel'
import { CampJourneyTimeline } from '../../components/camper/CampJourneyTimeline'
import { HeroHeader } from '../../components/camper/HeroHeader'
import { SiblingsPanel } from '../../components/camper/SiblingsPanel'
import GroupDragOverlay from '../../components/GroupDragOverlay'
import type { HistoricalRecord } from '../../hooks/camper/types'
import { mockPerson } from '../../test/mockData'
import { render as renderWithProviders } from '../../test/testUtils'
import type { Camper } from '../../types/app-types'
import type { SiblingWithEnrollment } from '../../hooks/camper/types'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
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
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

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

const camperF = {
  id: '3000001:s1',
  name: 'Emma Johnson',
  first_name: 'Emma',
  last_name: 'Johnson',
  person_cm_id: 3000001,
  gender: 'F',
  grade: 0,
  age: 43.01,
  years_at_camp: 0,
} as unknown as Camper

function member(id: number, first: string, last: string): Camper {
  return {
    id: `${String(id)}:s1`,
    name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    person_cm_id: id,
    gender: 'F',
  } as unknown as Camper
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})
beforeEach(() => {
  vi.clearAllMocks()
  setupPanelMocks()
})

describe('plan 13 capture: summer camper', () => {
  it('avatar: hero header tile', () => {
    const view = render(
      <MemoryRouter>
        <HeroHeader
          camper={camperF}
          currentYear={2026}
          location={null}
          sessionShortName="WW"
          pronouns="she/her"
          journeyCounts={{ summers: 0, familyWeekends: 0, adultWeekends: 5 }}
        />
      </MemoryRouter>
    )
    expectFixture('avatar', 'hero-header', normalisedHtml(view.container))
  })

  it('avatar: sibling tiles on the record page', () => {
    const sibling = (id: string, cm: number, first: string, gender: string) =>
      ({
        id,
        cm_id: cm,
        first_name: first,
        last_name: 'Johnson',
        gender,
        grade: 0,
        age: 46.02,
        attendeeStatus: 'enrolled',
        session: { id: 's', cm_id: 1, name: "Men's Weekend", session_type: 'adult' },
        additionalSessions: [],
      }) as unknown as SiblingWithEnrollment
    const view = render(
      <MemoryRouter>
        <SiblingsPanel
          siblings={[sibling('p2', 3000002, 'David', 'M'), sibling('p3', 3000003, 'Emma', 'F')]}
          isLoading={false}
          error={null}
        />
      </MemoryRouter>
    )
    expectFixture('avatar', 'siblings-panel', normalisedHtml(view.container))
  })

  it('avatar/disclosure/timeline: the full details panel', async () => {
    const view = renderWithProviders(<CamperDetailsPanel camperId="100" onClose={vi.fn()} />)
    await screen.findByText('Siblings', undefined, CAPTURE_WAIT)
    await screen.findByTestId('journey-rows', undefined, CAPTURE_WAIT)
    await screen.findByText('Staff Notes', undefined, CAPTURE_WAIT)
    await screen.findByText(/Noah Johnson/, undefined, CAPTURE_WAIT)
    await screen.findByText(/Bunk Request Form/, undefined, CAPTURE_WAIT)

    const hero = document.querySelector('div.h-16.w-16.rounded-2xl')
    expect(hero).not.toBeNull()
    expectFixture('avatar', 'details-panel-hero', normalisedOuterHtml(hero!))

    const siblingsSection = screen.getByText('Siblings').closest('section')!
    const siblingsList = siblingsSection.querySelector(':scope > div.mt-2')
    expect(siblingsList).not.toBeNull()
    expectFixture('avatar', 'details-panel-siblings', normalisedOuterHtml(siblingsList!))

    const titles = [
      'Bunking Preferences',
      'Camp Journey',
      'Bunk Request Form',
      'Do NOT Share Bunk With',
      'Staff Notes',
      'Siblings',
    ]
    const buttons = titles.map((t) => screen.getByText(t).closest('button')!)
    const expanded = buttons.map((b) => normalisedOuterHtml(b))
    // Collapse the forest and pink sections too, so the unrotated caret is pinned.
    for (const t of ['Bunking Preferences', 'Camp Journey', 'Siblings']) {
      fireEvent.click(screen.getByText(t).closest('button')!)
    }
    const collapsed = ['Bunking Preferences', 'Camp Journey', 'Siblings'].map((t) =>
      normalisedOuterHtml(screen.getByText(t).closest('button')!)
    )
    expectFixture('disclosure', 'details-panel-accent', [...expanded, ...collapsed].join('\n'))
    // Reopen the journey so its section is in the DOM for the timeline fixture.
    fireEvent.click(screen.getByText('Camp Journey').closest('button')!)
    const journey = screen.getByText('Camp Journey').closest('section')!
    expectFixture('timeline', 'details-panel-journey', normalisedOuterHtml(journey))
    view.unmount()
  })

  it('avatar: the embedded panel head tile', async () => {
    const view = renderWithProviders(
      <CamperDetailsPanel camperId="100" onClose={vi.fn()} embedded={true} />
    )
    await screen.findByText('Siblings', undefined, CAPTURE_WAIT)
    const head = document.querySelector('div.h-12.w-12.rounded-xl')
    expect(head).not.toBeNull()
    expectFixture('avatar', 'details-panel-head', normalisedOuterHtml(head!))
    view.unmount()
  })

  it('avatar: the group drag overlay mini avatars and the +N', () => {
    const members = [
      member(1000001, 'Liam', 'Garcia'),
      member(1000002, 'Olivia', 'Chen'),
      member(1000003, 'Emma', 'Johnson'),
      member(1000004, 'Noah', 'Johnson'),
      member(1000005, 'Mia', 'Johnson'),
    ]
    const view = render(
      <GroupDragOverlay activeCamper={members[0]!} groupMembers={members} groupColor="#336699" />
    )
    expect(CamperCard).toBeDefined()
    expectFixture('avatar', 'group-drag-overlay', normalisedHtml(view.container))
  })

  it('timeline: the camp journey full, compact and provenance', () => {
    const counts = { summers: 4, familyWeekends: 0, adultWeekends: 0 }
    const full = render(
      <CampJourneyTimeline history={JOURNEY_ROWS} counts={counts} currentYear={2025} />
    )
    expectFixture('timeline', 'camp-journey-full', normalisedHtml(full.container))
    full.unmount()
    const compact = render(
      <CampJourneyTimeline
        history={JOURNEY_ROWS}
        counts={counts}
        currentYear={2025}
        variant="compact"
      />
    )
    expectFixture('timeline', 'camp-journey-compact', normalisedHtml(compact.container))
    compact.unmount()
    const prov = render(
      <CampJourneyTimeline history={JOURNEY_ROWS} counts={counts} currentYear={2025} />
    )
    const trigger = prov.getByTestId('camp-journey-cabin-provenance')
    expectFixture('timeline', 'camp-journey-provenance', normalisedOuterHtml(trigger))
  })

  it('avatar: the first-pick glyph is a bare span with no box', () => {
    const view = render(<FirstPickBadge isFirstRequested />)
    expectFixture('avatar', 'first-pick-badge', normalisedHtml(view.container))
  })
})
