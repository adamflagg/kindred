// Commit A for plan 10 (page chrome): the sticky back band of ScenarioComparisonPage, pinned on the
// unmigrated page with every read empty.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: () => Promise.resolve([]),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))

const { default: ScenarioComparisonPage } = await import('../../pages/ScenarioComparisonPage')

describe('plan 10 capture: scenario comparison head', () => {
  it('scenario-compare-head', () => {
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/summer/session/session-2/compare']}>
          <Routes>
            <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const el = view.container.querySelector('header')
    if (!el) throw new Error('no anchor')
    expectFixture('page-head', 'scenario-compare-head', normalisedOuterHtml(el))
  })
})
