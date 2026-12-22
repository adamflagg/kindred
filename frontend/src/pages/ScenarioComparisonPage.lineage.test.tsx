/** Compare follows a session's lineage for an address from another season, and names one with none. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { lineageMap } from '../test/lineageFixtures'
import { seasonIndex } from '../utils/sessionForSeason'

const HERE = { id: 's1', year: 2027, cm_id: 1001, name: 'Session 1', session_type: 'main' }

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => Promise.resolve(name === 'camp_sessions' ? [HERE] : []),
    }),
    filter: (text: string) => text,
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useCurrentYear: () => ({ currentYear: 2027, setCurrentYear: vi.fn(), availableYears: [2027] }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
const index = seasonIndex(
  lineageMap([
    { year: 2026, cm_id: 1009, key: 'ONE' },
    { year: 2027, cm_id: 1001, key: 'ONE' },
    { year: 2026, cm_id: 1008 },
  ]),
  [
    { year: 2026, cm_id: 1009, name: 'Session A', session_type: 'main' },
    { year: 2026, cm_id: 1008, name: 'Session B', session_type: 'main' },
  ]
)
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index, error: null, retry: vi.fn() }),
}))

import ScenarioComparisonPage from './ScenarioComparisonPage'

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('ScenarioComparisonPage across seasons', () => {
  it("goes to the season's own address", async () => {
    open('/summer/session/session-a/compare?year=2027')
    await waitFor(() => {
      expect(screen.getByTestId('where')).toHaveTextContent('/summer/session/1/compare?year=2027')
    })
  })

  it('names a session with nothing this season', async () => {
    open('/summer/session/session-b/compare')
    expect(await screen.findByText('Session B has no 2027 session')).toBeInTheDocument()
  })
})
