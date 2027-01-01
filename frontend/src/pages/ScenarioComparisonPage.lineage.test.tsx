/** Compare follows a session's lineage for an address from another season, and names one with none. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { everyReadIn } from '../test/everyReadIn'
import { lineageMap } from '../test/lineageFixtures'
import { seasonIndex } from '../utils/sessionForSeason'

const HERE = { id: 's1', year: 2027, cm_id: 1001, name: 'Session 1', session_type: 'main' }
const LAST = { id: 's0', year: 2026, cm_id: 1009, name: 'Session A', session_type: 'main' }

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) =>
        Promise.resolve(
          name === 'camp_sessions'
            ? [HERE, LAST].filter((s) => filter.includes(`year = ${String(s.year)}`))
            : name === 'saved_scenarios'
              ? [{ id: `draft-${String(state.year)}`, name: `Draft ${String(state.year)}` }]
              : []
        ),
    }),
    filter: (text: string) => text,
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
const state = vi.hoisted((): { year: number; index: unknown } => ({ year: 2027, index: null }))
vi.mock('../hooks/useCurrentYear', () => ({
  useYear: () => state.year,
  useCurrentYear: () => ({
    currentYear: state.year,
    setCurrentYear: vi.fn(),
    availableYears: [2027],
  }),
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
  useSeasonIndex: () => ({ index: state.index, error: null, retry: vi.fn() }),
}))

import ScenarioComparisonPage from './ScenarioComparisonPage'

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function open(path: string) {
  const client = new QueryClient()
  const ui = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { ...render(ui()), ui, client }
}

beforeEach(() => {
  state.year = 2027
  state.index = index
})

describe('ScenarioComparisonPage across seasons', () => {
  it('drops the scenarios picked in the season it left', async () => {
    state.year = 2026
    const { rerender, ui, client } = open('/summer/session/session-a/compare')
    // The picker is there, and opens, before the drafts it offers are in.
    await everyReadIn(client)
    fireEvent.click(screen.getByText('Select a scenario...').closest('button') as Element)
    fireEvent.click(screen.getByRole('option', { name: 'Draft 2026' }))
    await waitFor(() => {
      expect(screen.queryByText('Select a scenario...')).toBeNull()
    })
    state.year = 2027
    rerender(ui())
    expect(await screen.findByText('Select a scenario...')).toBeInTheDocument()
  })

  it('says it is loading while the lineage map is', async () => {
    state.index = 'loading'
    open('/summer/session/session-a/compare')
    expect(await screen.findByText('Loading sessions...')).toBeInTheDocument()
  })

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
