// Capture proof for family `state` (07b fix wave, commit A2): the two dashed Camperships notes that
// replace a page development may not open (plan 02's state boxes on a card surface, handed to 07).
// Written on the unmigrated code. Mocks follow pages/camperships/AidMoneyPage.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => ['financial_aid.summary', 'financial_aid.grantors'].includes(p),
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))
vi.mock('../../hooks/camperships/useAidAsOf', () => ({ useAidAsOf: () => ({ kind: 'live' }) }))
vi.mock('../../pages/PermissionDeniedPage', () => ({ default: () => <div>Permission denied</div> }))
vi.mock('../../components/camperships/money/ToPlaceTab', () => ({ ToPlaceTab: () => null }))
vi.mock('../../components/camperships/money/LedgerTab', () => ({ LedgerTab: () => null }))
vi.mock('../../components/camperships/money/FundersTab', () => ({ FundersTab: () => null }))
vi.mock('../../components/camperships/shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: () => null,
}))
vi.mock('../../components/camperships/grants/RegisterTab', () => ({ RegisterTab: () => null }))

import AidMoneyPage from '../../pages/camperships/AidMoneyPage'
import RequestsNotForDevelopment from '../../pages/camperships/RequestsNotForDevelopment'

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
    Promise.resolve(new Response('{}', { status: 404 }))
  )
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('state capture (07b residue): Camperships held notes', () => {
  it('RequestsNotForDevelopment note is unchanged', () => {
    render(
      <MemoryRouter>
        <RequestsNotForDevelopment />
      </MemoryRouter>
    )
    const el = screen.getByText("Requests isn't part of the development view.").parentElement
    expectFixture('state', 'requests-not-for-development-note', stateOuterHtml(el!))
  })

  it('AidMoneyPage refused tab note is unchanged', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/aid/money/ledger']}>
          <Routes>
            <Route path="/aid/money/:tab?" element={<AidMoneyPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const el = screen.getByText(/isn.t one of its tabs/)
    expectFixture('state', 'aid-money-page-refused-tab', stateOuterHtml(el))
  })
})
