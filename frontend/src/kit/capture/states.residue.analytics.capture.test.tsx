// Capture proof for family `state` (07b fix wave, commit A2): the bunk retention page's empty line,
// missed by the first re-inventory. Written on the unmigrated code. Mocks follow
// pages/metrics/retention/BunkRetentionPage.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { YEAR_CONTEXT } from '../../test/captureStateHarness'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useMetrics', () => ({
  useRetentionMetrics: () => ({ data: {}, isLoading: false, error: null }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true }),
}))
vi.mock('../../hooks/useBunkStaff', () => ({ useBunkStaff: () => ({ data: undefined }) }))
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))

const { default: BunkRetentionPage } =
  await import('../../pages/metrics/retention/BunkRetentionPage')

describe('state capture (07b residue): analytics lines', () => {
  it('BunkRetentionPage no bunk data is unchanged', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/analytics/retention/bunks']}>
          <CurrentYearContext value={YEAR_CONTEXT}>
            <Routes>
              <Route path="/analytics/retention/bunks" element={<BunkRetentionPage />} />
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expectFixture(
      'state',
      'bunk-retention-page-no-bunk-data',
      stateOuterHtml(screen.getByText('No bunk retention data available'))
    )
  })
})
