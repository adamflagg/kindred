// Commit A for plan 01, MetricsTypeTabs: the Analytics section tabs, pinned on the unmigrated code. Mocks follow
// components/metrics/MetricsTypeTabs.test.tsx. The right-hand controls (a layout slot and plans 05 and 09's
// pickers and checkboxes) are cut from the clone: only the nav and its tab row belong to this plan.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import MetricsTypeTabs from '../../components/metrics/MetricsTypeTabs'
import { MetricsSessionProvider } from '../../contexts/MetricsSessionContext'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({
    data: [
      { cm_id: 1001, name: 'Session 1', session_type: 'main', start_date: '2026-06-15' },
      { cm_id: 1002, name: 'Session 2', session_type: 'main', start_date: '2026-07-01' },
    ],
    isLoading: false,
  })),
}))
vi.mock('../../hooks/useSeasonHasRows', () => ({
  useSeasonHasRows: () => ({ hasRows: true, isLoading: false }),
}))

describe('plan 01 capture: MetricsTypeTabs', () => {
  it('page-tabs: the section tabs at the retention route', () => {
    const yearContext: CurrentYearContextType = {
      currentYear: 2026,
      setCurrentYear: vi.fn(),
      availableYears: [2026, 2025, 2024],
      isTransitioning: false,
      isYearReady: true,
    }
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/analytics/retention']}>
          <CurrentYearContext value={yearContext}>
            <MetricsSessionProvider>
              <MetricsTypeTabs />
            </MetricsSessionProvider>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const nav = view.container.querySelector('nav')!.cloneNode(true) as Element
    const controls = nav.querySelector('[data-tour="metrics-session-selector"]')
    expect(controls).not.toBeNull()
    controls!.remove()
    expect(nav.querySelector('[data-tour="metrics-section-tabs"]')).not.toBeNull()
    expectFixture('page-tabs', 'metrics-type-tabs', normalisedOuterHtml(nav))
  })
})
