// Capture proof for family `state` (07b, commit A): analytics panels and the solver debug page.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

const emptyGeo = { year: 2026, by_city: [], by_school: [], by_synagogue: [] }
vi.mock('../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: () => ({
    primary: {
      data: emptyGeo,
      isLoading: false,
      error: null,
      isPlaceholderData: false,
      refetch: vi.fn(),
    },
    comparison: { data: undefined, isPlaceholderData: false },
  }),
}))
vi.mock('../../hooks/useGeoOverrideCoords', () => ({
  useGeoOverrideCoords: () => ({ data: undefined }),
}))
vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: () => ({ setFilter: vi.fn(), DrilldownModal: () => null }),
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: null,
    isComparing: false,
    durationParam: undefined,
    filterOptions: {},
  }),
}))
vi.mock('../../components/metrics/geo', async (orig) => ({
  ...(await orig<typeof import('../../components/metrics/geo')>()),
  GeoMap: () => null,
  GeoSummaryCards: () => null,
  GeoDetailList: () => null,
  GeoLayerToggles: () => null,
}))

interface Runs {
  isLoading: boolean
  isError: boolean
  isSuccess: boolean
  error: Error | null
  data: unknown
}
const solver = vi.hoisted(
  (): {
    runs: Runs
    sessions: { data: unknown[]; isError: boolean }
    scenarios: { data: unknown[]; isError: boolean }
  } => ({
    runs: { isLoading: false, isError: false, isSuccess: false, error: null, data: undefined },
    sessions: { data: [], isError: false },
    scenarios: { data: [], isError: false },
  })
)
vi.mock('../../hooks/useSolverRuns', async (orig) => ({
  ...(await orig<typeof import('../../hooks/useSolverRuns')>()),
  useSolverRuns: () => ({
    ...solver.runs,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))
vi.mock('../../hooks/useSessionList', () => ({ useSessionList: () => solver.sessions }))
vi.mock('../../hooks/useScenarioList', () => ({ useScenarioList: () => solver.scenarios }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () => new Promise(() => {}),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

import { GeoComparisonDetailList } from '../../components/metrics/geo/GeoComparisonDetailList'
import { SeasonEmptyState } from '../../components/metrics/SeasonEmptyState'
import { SessionBreakdownTable } from '../../components/velocity/SessionBreakdownTable'
import { WeeklyDeltaTable } from '../../components/velocity/WeeklyDeltaTable'
import GeoAnalysis from '../../pages/metrics/registration/GeoAnalysis'
import SolverDebugPage from '../../pages/summer/SolverDebugPage'

beforeEach(() => {
  solver.runs = {
    isLoading: false,
    isError: false,
    isSuccess: true,
    error: null,
    data: { pages: [{ items: [], totalItems: 0 }] },
  }
  solver.sessions = { data: [], isError: false }
  solver.scenarios = { data: [], isError: false }
})

describe('state capture: analytics panels', () => {
  it('SeasonEmptyState never synced', () => {
    const { container } = render(
      <SeasonEmptyState year={2027} prior={2026} neverSynced onViewPrior={() => {}} />
    )
    expectFixture(
      'state',
      'season-empty-state-never-synced',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
  it('SeasonEmptyState with priority line', () => {
    const { container } = render(
      <SeasonEmptyState
        year={2027}
        prior={2026}
        neverSynced={false}
        priorityDate="2027-01-15"
        today={new Date(2027, 0, 1)}
        onViewPrior={() => {}}
      />
    )
    expectFixture(
      'state',
      'season-empty-state-priority-line',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
  it('WeeklyDeltaTable none', () => {
    render(<WeeklyDeltaTable weeks={[]} priorWeekMap={null} columns={[]} />)
    expectFixture(
      'state',
      'weekly-delta-table-none',
      normalisedOuterHtml(screen.getByText('No weekly data available').parentElement as Element)
    )
  })
  it('SessionBreakdownTable none', () => {
    render(<SessionBreakdownTable sortedBySession={[]} priorSessionMap={new Map()} columns={[]} />)
    expectFixture(
      'state',
      'session-breakdown-table-none',
      normalisedOuterHtml(screen.getByText('No session data available').parentElement as Element)
    )
  })
  it('GeoComparisonDetailList none', () => {
    render(
      <GeoComparisonDetailList
        category="city"
        primaryData={[]}
        compareData={[]}
        primaryYear={2026}
        compareYear={2025}
      />
    )
    expectFixture(
      'state',
      'geo-comparison-detail-list-none',
      normalisedOuterHtml(screen.getByText('No data to compare'))
    )
  })
  it('GeoAnalysis none', () => {
    renderCapture(<GeoAnalysis />)
    expectFixture(
      'state',
      'geo-analysis-none',
      normalisedOuterHtml(screen.getByText('No Geographic Data').parentElement as Element)
    )
  })
})

describe('state capture: solver debug page', () => {
  it('SolverDebugPage options failed', () => {
    solver.sessions = { data: [], isError: true }
    renderCapture(<SolverDebugPage />)
    expectFixture(
      'state',
      'solver-debug-page-options-failed',
      normalisedOuterHtml(screen.getByRole('alert'))
    )
  })
  it('SolverDebugPage runs failed', () => {
    solver.runs = {
      isLoading: false,
      isError: true,
      isSuccess: false,
      error: new Error('Boom'),
      data: undefined,
    }
    renderCapture(<SolverDebugPage />)
    expectFixture(
      'state',
      'solver-debug-page-runs-failed',
      normalisedOuterHtml(screen.getByText(/Failed to load solver runs/).parentElement as Element)
    )
  })
  it('SolverDebugPage no runs', () => {
    renderCapture(<SolverDebugPage />)
    expectFixture(
      'state',
      'solver-debug-page-no-runs',
      normalisedOuterHtml(screen.getByText(/No solver runs yet/))
    )
  })
})
