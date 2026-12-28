// Kit capture 02b (cards): StaffCabinAnalysisPage's table card, under the page test's hook mocks.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { useStaffRetentionData } from '../../hooks/useStaffRetentionData'
import type { StaffRetentionRow } from '../../hooks/useStaffRetentionData'
import StaffCabinAnalysisPage from '../../pages/metrics/retention/StaffCabinAnalysisPage'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useStaffRetentionData', () => ({
  useStaffRetentionData: vi.fn(),
}))

vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: () => ({ data: [], isLoading: false }),
}))

const yearContext: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026, 2025],
  isTransitioning: false,
  isYearReady: true,
}

const row: StaffRetentionRow = {
  personId: '1',
  name: 'Alex Rivera',
  sessionData: new Map(),
  overallRetention: 0.5,
  totalBaseCount: 0,
  totalReturnedCount: 0,
}

describe('card surfaces: staff cabin analysis', () => {
  it('card-staff-cabin-analysis-table', () => {
    vi.mocked(useStaffRetentionData).mockReturnValue({
      staffRows: [row],
      sessions: ['Session 2'],
      bunkStaff: new Map(),
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    })
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/analytics/retention/staff']}>
          <CurrentYearContext value={yearContext}>
            <Routes>
              <Route path="/analytics/retention/staff" element={<StaffCabinAnalysisPage />} />
            </Routes>
          </CurrentYearContext>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const card = container.querySelector('[data-tour="retention-staff-table"]')
    if (!card) throw new Error('staff table card not found')
    expectFixture('card', 'staff-cabin-analysis-page-178', normalisedOuterHtml(card))
  })
})
