// Commit A for plan 10 (page chrome): the Analytics page title, print frame and sticky nav, pinned on
// the unmigrated MetricsLayout. Mocks follow pages/metrics/MetricsLayout.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { AuthContext } from '../../contexts/AuthContext'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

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
vi.mock('../../hooks/useAnalyticsFreshness', () => ({
  useAnalyticsFreshness: () => ({ kind: 'none' }),
}))

const { default: MetricsLayout } = await import('../../pages/metrics/MetricsLayout')

function renderLayout(): HTMLElement {
  const year: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025, 2024],
    isTransitioning: false,
    isYearReady: true,
  }
  const auth = createMockAuthContext({ user: createMockUser({ is_admin: true }) })
  return render(
    createElement(
      AuthContext.Provider,
      { value: auth },
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/analytics/registration/overview']}>
          <CurrentYearContext value={year}>
            <Routes>
              <Route path="/analytics/*" element={<MetricsLayout />}>
                <Route path="registration/*" element={<p>Page body</p>} />
              </Route>
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
  ).container
}

function anchor(el: Element | null | undefined): string {
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-15T23:12:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: Analytics chrome', () => {
  it('metrics-title, metrics-print-frame, sticky-metrics', () => {
    const c = renderLayout()
    expectFixture(
      'page-head',
      'metrics-title',
      anchor(c.querySelector('[data-testid="metrics-scope-line"]')?.parentElement)
    )
    expectFixture(
      'page-head',
      'metrics-print-frame',
      anchor(c.querySelector('[data-print-analytics]'))
    )
    expectFixture(
      'nav',
      'sticky-metrics',
      anchor(c.querySelector('[data-print-analytics] [data-app-chrome]'))
    )
  })
})
