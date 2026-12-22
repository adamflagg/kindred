/** The way back from Compare keeps the season its link named (`?year=`). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => Promise.resolve([]) }) },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))

import ScenarioComparisonPage from './ScenarioComparisonPage'

describe('ScenarioComparisonPage back link', () => {
  it('returns to the board in the linked season', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/summer/session/2/compare?year=2025']}>
          <Routes>
            <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toContain(
      '/summer/session/2/bunks?year=2025'
    )
  })
})
