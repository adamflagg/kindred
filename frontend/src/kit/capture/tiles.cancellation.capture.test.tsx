// Kit capture 02a (tiles, chart frames): CancellationAnalysis's timing tiles and flat chart frames,
// under the page test's hook mocks. Fixtures generated on the unmigrated code (commit A).
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import CancellationAnalysis from '../../pages/metrics/registration/CancellationAnalysis'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const mockData = {
  year: 2026,
  total_cancelled: 172,
  was_enrolled: 90,
  was_waitlisted: 40,
  was_applied: 0,
  other_prior_status: 0,
  has_other_sessions: 81,
  no_other_sessions: 91,
  total_re_enrolled: 7,
  session_swap_count: 81,
  true_departure_count: 91,
  avg_days_to_cancellation: 97.5,
  median_days_to_cancellation: 102,
  time_to_cancellation_buckets: [
    { label: '0-30 days', count: 40, percentage: 40 },
    { label: '31-60 days', count: 60, percentage: 60 },
  ],
  by_registration_month: [
    { month: 'Jan', count: 30, percentage: 30 },
    { month: 'Feb', count: 70, percentage: 70 },
  ],
  by_session: [],
  by_grade: [],
  by_gender: [],
}

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(() => ({
    primary: { data: mockData, isLoading: false, error: null },
    comparison: null,
  })),
}))

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
}))

vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), DrilldownModal: () => null })),
}))

vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(() => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: null,
    isComparing: false,
    durationParam: undefined,
    filterOptions: {},
  })),
}))

describe('cancellation analysis capture', () => {
  it('cancel-timing', () => {
    const { container } = render(<CancellationAnalysis />)
    const grid = container.querySelector('[data-tour="reg-cancel-timing"]')
    if (!grid) throw new Error('timing tiles not found')
    expectFixture('tile', 'cancel-timing', normalisedOuterHtml(grid))
  })

  it('cancel-distribution', () => {
    const { container } = render(<CancellationAnalysis />)
    const frame = Array.from(container.querySelectorAll('h3')).find(
      (h) => h.textContent === 'Time to Cancellation Distribution'
    )
    const grid = frame?.parentElement?.parentElement
    if (!grid) throw new Error('distribution grid not found')
    expectFixture('chart-frame', 'cancel-distribution', normalisedOuterHtml(grid))
  })

  it('card surfaces: cancellation analysis session details', () => {
    Object.assign(mockData, {
      by_session: [
        {
          session_cm_id: 1,
          session_name: 'Session 1',
          total_cancelled: 15,
          was_enrolled: 10,
          was_waitlisted: 4,
          was_applied: 1,
          other_prior_status: 0,
          has_other_sessions: 12,
          no_other_sessions: 3,
        },
      ],
    })
    render(<CancellationAnalysis />)
    const card = screen.getByText('Session Details').closest('.card-lodge')
    if (!card) throw new Error('session details card not found')
    expectFixture('card', 'cancellation-analysis-659', normalisedOuterHtml(card))
  })
})
