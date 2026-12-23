// Kit capture 02b (cards): RegistrationOverview's session-details card, under the page test's hook
// mocks. Fixtures generated on the unmigrated code (commit A).
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import RegistrationOverview from '../../pages/metrics/registration/RegistrationOverview'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../hooks/useOverviewPairs', () => ({ useOverviewPairs: () => ({ data: undefined }) }))

const mockData = {
  year: 2026,
  total_enrolled: 134,
  total_waitlisted: 9,
  total_cancelled: 12,
  by_gender: [],
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 30,
    returning_count: 104,
    new_percentage: 22.4,
    returning_percentage: 77.6,
  },
}

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(() => ({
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

describe('card surfaces: registration overview', () => {
  it('card-registration-overview-session-table', () => {
    const { container } = render(<RegistrationOverview />)
    const card = container.querySelector('[data-tour="reg-overview-session-table"]')
    if (!card) throw new Error('session table card not found')
    expectFixture('card', 'registration-overview-924', normalisedOuterHtml(card))
  })
})
