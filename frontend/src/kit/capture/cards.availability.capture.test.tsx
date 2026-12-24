// Kit capture 02b (cards): SessionAvailability's heat-map card, under the page test's mocks. Fixtures
// generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetch = vi.fn()

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))

vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessionTypesParam: 'main,embedded,ag,quest',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    durationParam: undefined,
  }),
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-token' } },
}))

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))

const waiting = (byGrade: Record<string, number> = {}, waitlisted = 0) => ({
  waitlisted,
  waitlisted_by_grade: byGrade,
  waitlisted_persons: [],
})

const response = {
  sessions: [
    {
      session_cm_id: 1001,
      session_name: 'Starter Camp',
      session_type: 'main',
      sort_order: 0,
      min_grade: 2,
      max_grade: 6,
      enrolled: 38,
      cabins_enrolled: 0,
      max: 72,
      status: 'open',
      ...waiting(),
      girls: { enrolled: 20, ...waiting() },
      boys: { enrolled: 18, ...waiting() },
    },
  ],
  ag_sessions: [],
  teen_sessions: [],
  limited_threshold: 80,
}

const { default: SessionAvailability } =
  await import('../../pages/metrics/registration/SessionAvailability')

describe('card surfaces: session availability', () => {
  it('card-session-availability-heatmap', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => response })
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <MemoryRouter>
          <SessionAvailability />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByText('Session Availability', undefined, CAPTURE_WAIT)
    const card = container.querySelector('[data-tour="reg-availability-heatmap"]')
    if (!card) throw new Error('heat-map card not found')
    expectFixture('card', 'session-availability-703', normalisedOuterHtml(card))
  })
})
