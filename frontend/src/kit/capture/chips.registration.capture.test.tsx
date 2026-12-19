// Capture proof for family `chip` (03b, commit A): Analytics registration + Today chips.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import type { ApiRecentSignups, ApiTodaySessions } from '../../types/api-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetch = vi.fn()
globalThis.fetch = mockFetch

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))

const mockUseMetricsSession = vi.fn()
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-token' } },
}))

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))

const { default: SessionAvailability } =
  await import('../../pages/metrics/registration/SessionAvailability')
const { RecentSignupsCard } = await import('../../pages/metrics/today/RecentSignupsCard')
const { SessionFillTable } = await import('../../pages/metrics/today/SessionFillCard')

const AVAILABILITY = {
  sessions: [
    {
      session_cm_id: 1001,
      session_name: 'Starter Camp',
      session_type: 'main',
      sort_order: 0,
      girls: {
        min_grade: 2,
        max_grade: 6,
        enrolled: 20,
        waitlisted: 0,
        capacity: 36,
        status: 'open',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        min_grade: 2,
        max_grade: 6,
        enrolled: 18,
        waitlisted: 0,
        capacity: 36,
        status: 'open',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      sort_order: 1,
      girls: {
        min_grade: 2,
        max_grade: 10,
        enrolled: 50,
        waitlisted: 3,
        capacity: 60,
        status: 'full',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        min_grade: 2,
        max_grade: 10,
        enrolled: 48,
        waitlisted: 0,
        capacity: 60,
        status: 'limited',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
    },
  ],
  ag_sessions: [
    {
      session_cm_id: 2001,
      session_name: 'AG Session 2',
      parent_session_name: 'Session 2',
      min_grade: 4,
      max_grade: 10,
      enrolled: 10,
      waitlisted: 0,
      capacity: 24,
      status: 'open',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    },
  ],
  teen_sessions: [
    {
      session_cm_id: 3001,
      session_name: 'Teen Leaders',
      session_type: 'tli',
      min_grade: 11,
      max_grade: 12,
      enrolled: 8,
      waitlisted: 1,
      capacity: 12,
      status: 'limited',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    },
  ],
  limited_threshold: 80,
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  vi.clearAllMocks()
  mockUseMetricsSession.mockReturnValue({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'all' as const,
    setViewMode: vi.fn(),
    sessionTypesParam: 'main,embedded,ag,quest',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    durationParam: undefined,
    campSessions: [],
    questSessions: [],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

const FILL: ApiTodaySessions = {
  year: 2026,
  prior_year: 2025,
  limited_threshold: 90,
  prior_basis: 'same_point',
  rows: [
    {
      session_cm_id: 1,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled: 46,
      waitlisted: 2,
      beds: 48,
      goal: 50,
      prior: 36,
      parts: [
        { label: 'Girls', enrolled: 24, waitlisted: 1, beds: 24, prior: null },
        { label: 'Boys', enrolled: 22, waitlisted: 1, beds: 24, prior: null },
      ],
    },
    {
      session_cm_id: 2,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 20,
      waitlisted: 0,
      beds: 48,
      goal: 50,
      prior: 18,
      parts: [
        { label: 'Girls', enrolled: 10, waitlisted: 0, beds: 24, prior: null },
        { label: 'Boys', enrolled: 10, waitlisted: 0, beds: 24, prior: null },
      ],
    },
  ],
}

const RECENT: ApiRecentSignups = {
  year: 2026,
  since: '2026-06-09',
  today: '2026-06-15',
  enrollments: 3,
  waitlist_joins: 0,
  lines: [
    {
      person_id: 1000001,
      first_name: 'Emma',
      last_name: 'Johnson',
      day: '2026-06-15',
      sessions: ['Session 1'],
      is_new: true,
      is_second: false,
    },
    {
      person_id: 1000002,
      first_name: 'Liam',
      last_name: 'Garcia',
      day: '2026-06-14',
      sessions: ['Session 2'],
      is_new: false,
      is_second: true,
    },
    {
      person_id: 1000003,
      first_name: 'Olivia',
      last_name: 'Smith',
      day: '2026-06-13',
      sessions: ['Session 2'],
      is_new: false,
      is_second: false,
    },
  ],
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('chip capture 03b: registration and Today', () => {
  it('pages/metrics/registration/SessionAvailability.tsx:228 waitlist pills and legend', async () => {
    const data = {
      ...AVAILABILITY,
      ag_sessions: AVAILABILITY.ag_sessions.map((s) => ({
        ...s,
        waitlisted: 2,
        waitlisted_by_grade: { 5: 2 },
      })),
    }
    mockFetch.mockResolvedValue({ ok: true, json: async () => data })
    const { container } = renderWithProviders(<SessionAvailability />)
    await waitFor(() => screen.getByText('Starter Camp'), CAPTURE_WAIT)
    expectFixture('chip', 'session-availability-waitlist-pills', normalisedHtml(container))
  })

  it('pages/metrics/today/RecentSignupsCard.tsx:110 new and 2nd', () => {
    const { container } = render(
      <MemoryRouter>
        <RecentSignupsCard data={RECENT} note={1} onViewAll={() => {}} />
      </MemoryRouter>
    )
    expectFixture('chip', 'recent-signups-card-new-second', normalisedHtml(container))
  })

  it('pages/metrics/today/SessionFillCard.tsx:221 full and n left', () => {
    const { container } = render(
      <MemoryRouter>
        <SessionFillTable
          data={FILL}
          oneSession={null}
          basis="plan"
          pending={false}
          notes={{ same: 1, sessions: 2, fill: 3 }}
        />
      </MemoryRouter>
    )
    expectFixture('chip', 'session-fill-card-open-places', normalisedHtml(container))
  })
})
