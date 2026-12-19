// Kit capture 11 (charts, legends): Registration > Availability's grid cells and its key.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'
import { CAPTURE_WAIT } from './wait'

process.env['TZ'] = 'UTC'

const mockFetch = vi.fn()
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessionTypesParam: 'main,embedded,ag,quest',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    durationParam: undefined,
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { authStore: { token: 'test-token' } } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))

const side = (
  status: string,
  enrolled: number,
  waitlisted: number,
  byGrade: Record<string, number>
) => ({
  min_grade: 2,
  max_grade: 10,
  enrolled,
  waitlisted,
  capacity: 60,
  status,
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
      girls: side('open', 20, 0, {}),
      boys: side('limited', 52, 0, {}),
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      sort_order: 1,
      girls: side('full', 60, 5, { '4': 3, '5': 2 }),
      boys: side('limited', 48, 1, { '6': 1 }),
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
  teen_sessions: [],
  limited_threshold: 80,
}

const { default: SessionAvailability } =
  await import('../../pages/metrics/registration/SessionAvailability')

describe('legend capture: Registration > Availability', () => {
  it('session-availability', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => response })
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionAvailability />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText('Starter Camp')).toBeInTheDocument(), CAPTURE_WAIT)
    const grid = document.querySelector('[data-tour="reg-availability-heatmap"]')!
    const key = document.querySelector('[data-tour="reg-availability-legend"]')!
    expectFixture(
      'legend',
      'session-availability',
      `${normalisedHtml(grid)}\n${normalisedOuterHtml(key)}`
    )
  })
})
