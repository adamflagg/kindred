// Capture proof for family `state` (07a, commit A): metrics pages' loading composites.
import { screen } from '@testing-library/react'
import { createElement } from 'react'
import { describe, it, vi } from 'vitest'

import {
  MetricsSessionContext,
  type MetricsSessionContextType,
} from '../../hooks/useMetricsSession'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { pendingClient, renderCapture } from '../../test/captureStateHarness'

vi.mock('../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() => new Promise(() => {})),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const seasonRows = vi.hoisted(() => ({ hasRows: undefined as boolean | undefined }))
vi.mock('../../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: () => ({
    hasRows: seasonRows.hasRows,
    isLoading: seasonRows.hasRows === undefined,
    error: null,
    refetch: () => {},
  }),
}))
vi.mock('../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: undefined, isLoading: true, error: null }),
}))

import { DrillDownModal } from '../../components/metrics/DrillDownModal'
import MetricsLayout from '../../pages/metrics/MetricsLayout'
import ForecastPage from '../../pages/metrics/registration/ForecastPage'
import RegistrationOverview from '../../pages/metrics/registration/RegistrationOverview'
import RetentionOverview from '../../pages/metrics/retention/RetentionOverview'
import CancellationVelocityPage from '../../pages/metrics/trends/CancellationVelocityPage'
import TrendsOverview from '../../pages/metrics/trends/TrendsOverview'
import VelocityPage from '../../pages/metrics/trends/VelocityPage'
import { CAPTURE_WAIT } from './wait'

const noop = () => {}
const METRICS: MetricsSessionContextType = {
  selectedSessionCmId: null,
  selectedSession: undefined,
  sessions: [],
  isLoading: false,
  setSelectedSessionCmId: noop,
  clearSession: noop,
  viewMode: 'sessions',
  setViewMode: noop,
  activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
  sessionTypesParam: 'main,embedded,ag,quest',
  campSessions: [],
  questSessions: [],
  teenSessions: [],
  hasScit: false,
  hasTli: false,
  selectedTeenType: null,
  setSelectedTeenType: noop,
  selectedDuration: null,
  setSelectedDuration: noop,
  durationParam: undefined,
  filterOptions: { sessionTypes: 'main,embedded,ag,quest' },
  durationGroups: new Map(),
  expandedRetention: false,
  setExpandedRetention: noop,
  compareYear: null,
  setCompareYear: noop,
  isComparing: false,
  sessionsRun: undefined,
  sessionsRunLoading: false,
  sessionsRunError: null,
  retrySessionsRun: noop,
  includeTeenPipeline: false,
  setIncludeTeenPipeline: noop,
  scopeHasTeens: false,
}

const PAGES: Array<[string, string, () => React.ReactElement, string]> = [
  ['retention-overview-loading', 'Loading retention data...', () => <RetentionOverview />, '/'],
  ['trends-overview-loading', 'Loading historical trends...', () => <TrendsOverview />, '/'],
  [
    'registration-overview-loading',
    'Loading registration data...',
    () => <RegistrationOverview />,
    '/',
  ],
  ['velocity-page-loading', 'Loading velocity data...', () => <VelocityPage />, '/'],
  [
    'cancellation-velocity-page-loading',
    'Loading cancellation data...',
    () => <CancellationVelocityPage />,
    '/',
  ],
  ['forecast-page-loading', 'Loading forecast data...', () => <ForecastPage />, '/'],
]

describe('state capture: metrics pages', () => {
  for (const [name, words, page, route] of PAGES) {
    it(`${name}`, async () => {
      renderCapture(createElement(MetricsSessionContext.Provider, { value: METRICS }, page()), {
        client: pendingClient(),
        route,
      })
      const span = await screen.findByText(words, undefined, CAPTURE_WAIT)
      expectFixture('state', name, normalisedOuterHtml(span.parentElement as Element))
    })
  }

  it('metrics-layout-season-rows-loading', async () => {
    renderCapture(
      createElement(MetricsSessionContext.Provider, { value: METRICS }, <MetricsLayout />),
      { client: pendingClient() }
    )
    const el = await screen.findByTestId('season-rows-loading', undefined, CAPTURE_WAIT)
    expectFixture('state', 'metrics-layout-season-rows-loading', normalisedOuterHtml(el))
  })

  it('drill-down-modal-loading-campers', async () => {
    renderCapture(
      <DrillDownModal
        year={2026}
        filter={{ type: 'status', value: 'enrolled', label: 'Enrolled Campers' }}
        onClose={() => {}}
      />,
      { client: pendingClient() }
    )
    const span = await screen.findByText('Loading campers...', undefined, CAPTURE_WAIT)
    expectFixture(
      'state',
      'drill-down-modal-loading-campers',
      normalisedOuterHtml(span.parentElement as Element)
    )
  })
})
