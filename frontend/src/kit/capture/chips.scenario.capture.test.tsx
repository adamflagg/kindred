// Capture proof for family `chip` (03a, commit A): the scenario comparison change chips. Data follows
// tabs.scenario.capture.test.tsx, with a moved, a newly assigned and a newly unassigned camper.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import ScenarioComparisonPage from '../../pages/ScenarioComparisonPage'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const person = (id: string, cmId: number, first: string, last: string) => ({
  id,
  cm_id: cmId,
  first_name: first,
  last_name: last,
  preferred_name: '',
  age: 11,
  grade: 5,
  gender: 'F',
})
const assignment = (p: ReturnType<typeof person>, bunkId: string, bunkName: string) => ({
  bunk_plan: 'plan1',
  expand: { person: p, bunk: { id: bunkId, name: bunkName } },
})
const emma = person('p1', 1001, 'Emma', 'Johnson')
const liam = person('p2', 1002, 'Liam', 'Garcia')
const olivia = person('p3', 1003, 'Olivia', 'Chen')
const noah = person('p4', 1004, 'Noah', 'Garcia')

const data: Record<string, unknown[]> = {
  camp_sessions: [
    {
      id: 'sess1',
      cm_id: 1000,
      name: 'Session 1',
      session_type: 'main',
      start_date: '2026-06-15',
      end_date: '2026-07-10',
      year: 2026,
      parent_id: 0,
    },
  ],
  saved_scenarios: [{ id: 'sc1', name: 'Draft A', expand: {} }],
  bunk_assignments: [
    assignment(emma, 'b1', 'G-1'),
    assignment(liam, 'b2', 'B-1'),
    assignment(noah, 'b2', 'B-1'),
  ],
  bunk_assignments_draft: [
    assignment(emma, 'b2', 'B-1'),
    assignment(liam, 'b2', 'B-1'),
    assignment(olivia, 'b1', 'G-1'),
  ],
  attendees: [],
}

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: vi.fn().mockResolvedValue(data[name] ?? []),
    }),
    filter: (raw: string) => raw,
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, isLoading: false, isAuthenticated: true }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../services/solver', () => ({
  solverService: { validateBunking: () => new Promise(() => undefined) },
}))

// The scenario listbox fades out after a pick; the page is read once it is gone, and its transition attributes race.
const TRANSITION_ATTRIBUTES = ['data-closed', 'data-enter', 'data-leave', 'data-transition']

describe('chip capture 03a: ScenarioComparisonPage', () => {
  it('pages/ScenarioComparisonPage.tsx:1157 moved, assigned and unassigned; changed bunk', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/summer/session/1000/compare']}>
          <Routes>
            <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    fireEvent.click(
      (await screen.findByText('Select a scenario...', {}, { timeout: 5000 })).closest('button')!
    )
    fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }, { timeout: 5000 }))
    await screen.findByTitle('Changes Table', {}, { timeout: 5000 })
    await screen.findAllByText('Moved', {}, { timeout: 5000 })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull(), { timeout: 5000 })
    expectFixture(
      'chip',
      'scenario-comparison-page-changes',
      normalisedHtml(document.body, { dropAttributes: TRANSITION_ATTRIBUTES })
    )
    fireEvent.click(screen.getByTitle('Split View'))
    await screen.findAllByText('Changed', {}, { timeout: 5000 })
    expectFixture(
      'chip',
      'scenario-comparison-page-split',
      normalisedHtml(document.body, { dropAttributes: TRANSITION_ATTRIBUTES })
    )
  })
})
