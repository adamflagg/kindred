/** Compare's moved-campers CSV carries each camper's age at the session's start, not the stored snapshot. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ csv: '' }))
const assignment = (bunkId: string, bunkName: string, person: object = {}) => ({
  expand: {
    person: {
      id: 'p1',
      cm_id: 1001,
      first_name: 'Pilar',
      last_name: 'Birdsong',
      preferred_name: '',
      age: 13.02,
      birthdate: '2013-10-01',
      grade: 5,
      gender: 'F',
      ...person,
    },
    bunk: { id: bunkId, name: bunkName },
  },
})
const shiloh = { id: 'p2', cm_id: 1002, first_name: 'Shiloh', age: 0, birthdate: '' }
const data: Record<string, unknown[]> = {
  camp_sessions: [
    {
      id: 's2',
      cm_id: 1000002,
      name: 'Session 2',
      session_type: 'main',
      start_date: '2025-06-20',
      end_date: '2025-07-10',
      year: 2025,
      parent_id: 0,
    },
  ],
  saved_scenarios: [{ id: 'sc1', name: 'Draft A' }],
  bunk_assignments: [assignment('b1', 'G-1'), assignment('b1', 'G-1', shiloh)],
  bunk_assignments_draft: [assignment('b2', 'G-2'), assignment('b2', 'G-2', shiloh)],
}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({ getFullList: () => Promise.resolve(data[name] ?? []) }),
    filter: (raw: string) => raw,
  },
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../services/solver', () => ({
  solverService: { validateBunking: () => new Promise(() => undefined) },
}))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

import ScenarioComparisonPage from './ScenarioComparisonPage'

it('writes the age at the session start, and none for a camper with no birthdate', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/summer/session/1000002/compare']}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  fireEvent.click((await screen.findByText('Select a scenario...')).closest('button')!)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Export All' }))
  expect(state.csv.split('\n')[1]).toBe('1001,Pilar,Birdsong,G-2,G-1,Session 2,11.08,5')
  expect(state.csv.split('\n')[2]).toBe('1002,Shiloh,Birdsong,G-2,G-1,Session 2,,5')
})
