// Capture proof for family `state` (07b, commit A): metrics lines that replace a region.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { describe, it, vi } from 'vitest'

import {
  MetricsSessionContext,
  type MetricsSessionContextType,
} from '../../hooks/useMetricsSession'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { makeClient, renderCapture } from '../../test/captureStateHarness'

/** What the next metrics fetch answers; keyed by a url fragment. */
const answers = vi.hoisted((): { url: string; body: unknown } => ({ url: '', body: null }))
vi.mock('../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn((url: string) =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(url.includes(answers.url) ? answers.body : []),
      })
    ),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
const NOTHING = vi.hoisted(() => ({
  data: undefined,
  isLoading: false,
  error: null,
  refetch: () => {},
  isPlaceholderData: false,
}))
vi.mock('../../hooks/useVelocity', () => ({ useVelocity: () => NOTHING }))
vi.mock('../../hooks/useForecast', () => ({
  useForecast: () => ({ ...NOTHING, data: { sessions: [] } }),
  useForecastPrograms: () => NOTHING,
}))
vi.mock('../../hooks/useMetrics', async (orig) => ({
  ...(await orig<typeof import('../../hooks/useMetrics')>()),
  useHistoricalTrends: () => NOTHING,
}))
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: () => ({ hasRows: true, isLoading: false, error: null, refetch: () => {} }),
}))

import { CardState } from '../../pages/metrics/today/todayParts'
import ForecastPage from '../../pages/metrics/registration/ForecastPage'
import RegistrationOverview from '../../pages/metrics/registration/RegistrationOverview'
import SessionAvailability from '../../pages/metrics/registration/SessionAvailability'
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

const PAGES: Array<[string, string, string, unknown, () => React.ReactElement]> = [
  [
    'retention-overview-empty',
    'No retention data available',
    '/retention',
    null,
    () => <RetentionOverview />,
  ],
  [
    'registration-overview-empty',
    'No data available',
    '/metrics/registration',
    null,
    () => <RegistrationOverview />,
  ],
  [
    'velocity-page-empty',
    'No velocity data available. Nobody has applied yet, or this season has no registration date.',
    '/velocity',
    { combined: { weekly: [] } },
    () => <VelocityPage />,
  ],
  [
    'cancellation-velocity-page-empty',
    'No cancellations to show for 2026 yet.',
    '/cancellation',
    { combined: { weekly: [] } },
    () => <CancellationVelocityPage />,
  ],
  [
    'trends-overview-empty',
    'No historical data available for previous years.',
    '/trends',
    { years: [] },
    () => <TrendsOverview />,
  ],
  [
    'forecast-page-empty',
    'No forecast data available for the selected filters',
    '/forecast',
    { sessions: [] },
    () => <ForecastPage />,
  ],
  [
    'session-availability-empty',
    'No availability data for the selected filters',
    '/session-availability',
    { sessions: [], ag_sessions: [], teen_sessions: [] },
    () => <SessionAvailability />,
  ],
]

describe('state capture: metrics lines', () => {
  for (const [name, words, url, body, page] of PAGES) {
    it(name, async () => {
      answers.url = url
      answers.body = body
      renderCapture(createElement(MetricsSessionContext.Provider, { value: METRICS }, page()), {
        client: makeClient(),
      })
      const el = await screen.findByText(words, undefined, CAPTURE_WAIT)
      expectFixture('state', name, normalisedOuterHtml(el))
    })
  }

  it('CardState empty', () => {
    const { container } = render(
      <CardState
        label="velocity"
        query={{ data: undefined, isLoading: false, error: null }}
        onRetry={noop}
        busyWhat="velocity"
      >
        {() => <div>x</div>}
      </CardState>
    )
    expectFixture(
      'state',
      'today-parts-card-state-empty',
      normalisedOuterHtml(container.firstElementChild as Element)
    )
  })
})
