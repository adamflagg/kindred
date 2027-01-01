/** Overview with Compare on where camp cancelled a session in one of the two years (owner, Jan 1, 2027). */
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RegistrationOverview from './RegistrationOverview'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useDrilldown } from '../../../hooks/useDrilldown'
import type { ApiSeasonsNotCompared } from '../../../types/api-types'
import type { RegistrationMetrics } from '../../../types/metrics'

vi.mock('../../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../../hooks/useOverviewPairs', () => ({
  useOverviewPairs: () => ({ data: undefined }),
}))
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2025 }) }))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: 2024,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
  }),
}))

const metrics = (year: number, total_enrolled: number) =>
  ({
    year,
    total_enrolled,
    total_waitlisted: 6,
    total_cancelled: 8,
    by_gender: [],
    by_grade: [],
    by_session: [],
    by_years_at_camp: [],
    new_vs_returning: {
      new_count: 300,
      returning_count: 700,
      new_percentage: 30,
      returning_percentage: 70,
    },
    prior_basis: 'final',
  }) as unknown as RegistrationMetrics

const TASTE = { cm_id: 1000401, name: 'Taste of Camp', session_type: 'embedded', campers: null }

const show = (enrolled: number, notCompared: ApiSeasonsNotCompared) => {
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: { data: metrics(2025, enrolled), isLoading: false, error: null },
    comparison: { data: metrics(2024, 950), isLoading: false, error: null },
    isComparing: true,
    notCompared,
    whole: metrics(2025, 1100),
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  return render(<RegistrationOverview />)
}

describe('Overview beside a year with a cancelled session', () => {
  beforeEach(() => vi.mocked(useDrilldown).mockClear())

  it('says both years leave it out and what this year has with it, and its lists do the same', () => {
    const { container } = show(1000, { this_year: [TASTE] })
    expect(container).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2024, so both years leave it out here. With it, 2025 has 1,100 campers.'
    )
    expect(vi.mocked(useDrilldown).mock.calls[0]?.[0]).toMatchObject({ year: 2025, beside: 2024 })
  })

  it('compares with nothing when every session of that year was cancelled', () => {
    const { container } = show(1100, { cancelled_seasons: [2024], nothing_left: true })
    expect(
      screen.getByText('2024 is not compared: all its sessions were cancelled.')
    ).toBeInTheDocument()
    expect(container).not.toHaveTextContent('vs 2024')
    expect(vi.mocked(useDrilldown).mock.calls[0]?.[0]?.beside).toBeUndefined()
  })
})
