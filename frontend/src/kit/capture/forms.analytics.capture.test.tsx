// Kit capture 09a (checkbox): Analytics surfaces. Harnesses follow each component's own test
// (TrendsOverview.retention, MetricsTypeTabs, GeoLayerToggles, VelocityControls).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { GeoLayerToggles } from '../../components/metrics/geo/GeoLayerToggles'
import MetricsTypeTabs from '../../components/metrics/MetricsTypeTabs'
import { VelocityControls } from '../../components/velocity/VelocityControls'
import { MetricsSessionProvider } from '../../contexts/MetricsSessionContext'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({
    data: [
      { cm_id: 1001, name: 'Session 1', session_type: 'main', start_date: '2026-06-15' },
      { cm_id: 1002, name: 'Session 2', session_type: 'main', start_date: '2026-07-01' },
    ],
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: () => ({ hasRows: true, isLoading: false }),
}))
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('checkbox capture: analytics', () => {
  it('MetricsTypeTabs.default', () => {
    const yearContext: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026, 2025, 2024],
      isTransitioning: false,
      isYearReady: true,
    }
    const { container } = render(
      <QueryClientProvider client={client()}>
        <MemoryRouter initialEntries={['/analytics/retention']}>
          <CurrentYearContext value={yearContext}>
            <MetricsSessionProvider>
              <MetricsTypeTabs />
            </MetricsSessionProvider>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture('checkbox', 'metrics-type-tabs-default', boxSites(container))
  })

  it('GeoLayerToggles.default', () => {
    const { container } = render(
      <GeoLayerToggles
        activeLayers={new Set(['city', 'school', 'synagogue', 'region'])}
        onToggleLayer={vi.fn()}
        counts={{ city: 42, school: 38, synagogue: 15, region: 9 }}
        showRegions
        onToggleRegions={vi.fn()}
      />
    )
    expectFixture('checkbox', 'geo-layer-toggles-default', boxSites(container))
  })

  it('VelocityControls.priorYears', () => {
    const { container } = render(
      <VelocityControls
        priorYearOptions={[2025, 2024, 2023]}
        selectedPriorYears={[2025]}
        splitByGender={false}
        onTogglePriorYear={vi.fn()}
        onToggleGender={vi.fn()}
      />
    )
    expectFixture('checkbox', 'velocity-controls-prior-years', boxSites(container))
  })
})
