// Capture proof for family `csv` (12a, commit A): the Scenario Comparison page's moved-campers export.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import ScenarioComparisonPage from '../../pages/ScenarioComparisonPage'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const person = { id: 'p1', cm_id: 1000101, first_name: 'Emma', last_name: 'Johnson', gender: 'F' }
const bunk = (id: string, name: string) => ({ id, name, gender: 'F', cm_id: id === 'b1' ? 1 : 2 })
const assignment = (bunkId: string, name: string) => ({
  id: `as-${bunkId}`,
  person: 'p1',
  bunk: bunkId,
  expand: { person, bunk: bunk(bunkId, name) },
})

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    filter: (f: string) => f,
    collection: (name: string) => ({
      getFullList: () => {
        switch (name) {
          case 'camp_sessions':
            return Promise.resolve([
              {
                id: 'sess1',
                cm_id: 1000001,
                name: 'Session 2',
                session_type: 'main',
                start_date: '2026-06-01',
                end_date: '2026-06-14',
                year: 2026,
              },
            ])
          case 'saved_scenarios':
            return Promise.resolve([
              { id: 'scn1', name: 'Plan A', created: '2026-04-01', expand: { session: {} } },
            ])
          case 'bunk_assignments':
            return Promise.resolve([assignment('b1', 'G-1')])
          case 'bunk_assignments_draft':
            return Promise.resolve([assignment('b2', 'G-2')])
          case 'attendees':
            return Promise.resolve([{ person_id: 1000101 }])
          default:
            return Promise.resolve([])
        }
      },
    }),
    authStore: { isValid: true, model: { id: 'u' }, onChange: vi.fn() },
  },
}))
vi.mock('../../services/solver', () => ({
  solverService: {
    validateBunking: () =>
      Promise.resolve({
        issues: [],
        statistics: new Proxy(
          { field_stats: {} },
          { get: (t, k) => (k in t ? t[k as 'field_stats'] : 0) }
        ),
      }),
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1' }, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }),
  }),
}))

describe('csv capture 12a: scenario comparison', () => {
  it('pages/ScenarioComparisonPage.tsx:1058 export moved', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/summer/session/1000001/compare']}>
          <Routes>
            <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(
      () => expect(screen.getAllByText('Select a scenario...').length).toBeGreaterThan(0),
      CAPTURE_WAIT
    )
    fireEvent.click(screen.getAllByText('Select a scenario...')[0]!)
    fireEvent.click(await screen.findByRole('option', { name: 'Plan A' }, CAPTURE_WAIT))
    const exportButton = await screen.findByTitle(
      'Export all campers to CSV',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('csv', 'scenario-comparison-page-1058', snip([exportButton]))
  })
})
