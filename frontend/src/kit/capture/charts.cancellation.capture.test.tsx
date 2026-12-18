// Kit capture 11 (charts, legends): Registration > Cancellations bars and its stacked prior-status chart.
// Fixtures generated on the unmigrated code (commit A).
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import CancellationAnalysis from '../../pages/metrics/registration/CancellationAnalysis'
import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

const data = {
  year: 2026,
  total_cancelled: 100,
  was_enrolled: 60,
  was_waitlisted: 20,
  was_applied: 10,
  other_prior_status: 5,
  has_other_sessions: 30,
  no_other_sessions: 70,
  total_re_enrolled: 7,
  session_swap_count: 30,
  true_departure_count: 70,
  avg_days_to_cancellation: 97.5,
  median_days_to_cancellation: 102,
  time_to_cancellation_buckets: [
    { label: '0-7 days', count: 12, percentage: 12 },
    { label: '8-30 days', count: 40, percentage: 40 },
    { label: '31+ days', count: 48, percentage: 48 },
  ],
  by_registration_month: [
    { month: 'Nov', count: 25, percentage: 25 },
    { month: 'Dec', count: 55, percentage: 55 },
    { month: 'Jan', count: 20, percentage: 20 },
  ],
  by_session: [
    {
      session_cm_id: 1,
      session_name: 'Session 1',
      total_cancelled: 50,
      was_enrolled: 30,
      was_waitlisted: 10,
      was_applied: 5,
      other_prior_status: 2,
      has_other_sessions: 15,
      no_other_sessions: 35,
    },
    {
      session_cm_id: 2,
      session_name: 'Session 2',
      total_cancelled: 50,
      was_enrolled: 30,
      was_waitlisted: 10,
      was_applied: 5,
      other_prior_status: 3,
      has_other_sessions: 15,
      no_other_sessions: 35,
    },
  ],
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
    primary: { data, isLoading: false, error: null },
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

describe('chart capture: Registration > Cancellations', () => {
  it('cancellation-analysis-bars', () => {
    render(<CancellationAnalysis />)
    const grid = screen.getByText('Time to Cancellation Distribution').parentElement!.parentElement!
    expectFixture('chart', 'cancellation-analysis-bars', normalisedOuterHtml(grid))
  })

  it('cancellation-prior-status', () => {
    render(<CancellationAnalysis />)
    const chart = screen.getByText('Cancellations by Session').closest('.card-lodge')!
    expectFixture('chart', 'cancellation-prior-status', normalisedOuterHtml(chart))
  })
})
