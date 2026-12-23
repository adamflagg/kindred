// Kit capture 11 (charts, legends): Registration > Overview's stacked session-length chart (series colours).
// Fixtures generated on the unmigrated code (commit A).
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import RegistrationOverview from '../../pages/metrics/registration/RegistrationOverview'
import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

vi.mock('../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../hooks/useOverviewPairs', () => ({ useOverviewPairs: () => ({ data: undefined }) }))

process.env['TZ'] = 'UTC'

const data = {
  year: 2026,
  total_enrolled: 100,
  total_waitlisted: 5,
  total_cancelled: 10,
  by_gender: [],
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 30,
    returning_count: 70,
    new_percentage: 30,
    returning_percentage: 70,
  },
  by_session_length_by_session: [
    {
      length_category: '2 weeks',
      total: 60,
      sessions: [
        { session_cm_id: 1, session_name: 'Session 1', count: 30 },
        { session_cm_id: 2, session_name: 'Session 2', count: 30 },
      ],
    },
    {
      length_category: '3 weeks',
      total: 40,
      sessions: [{ session_cm_id: 3, session_name: 'Session 3', count: 40 }],
    },
  ],
}

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(() => ({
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

describe('chart capture: Registration > Overview', () => {
  it('registration-session-length', () => {
    render(<RegistrationOverview />)
    const chart = screen.getByText('Enrollment by Session Length').closest('.card-lodge')!
    expectFixture('chart', 'registration-session-length', normalisedOuterHtml(chart))
  })
})
