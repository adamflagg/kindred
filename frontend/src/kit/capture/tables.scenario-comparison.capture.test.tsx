// Commit A for plan 04 (tables): the scenario comparison page's Changes table, with a moved, a newly
// assigned and a newly unassigned camper.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'
import { CAPTURE_WAIT } from './wait'

const person = (id: string, cmId: number, first: string, last: string, grade: number) => ({
  id,
  cm_id: cmId,
  first_name: first,
  preferred_name: '',
  last_name: last,
  age: 11,
  grade,
  gender: 'F',
})
const bunk = (id: string, name: string) => ({ id, name })

const EMMA = person('p1', 1001, 'Emma', 'Johnson', 5)
const LIAM = person('p2', 1002, 'Liam', 'Garcia', 6)
const OLIVIA = person('p3', 1003, 'Olivia', 'Chen', 5)
const KEEP = person('p4', 1004, 'Riley', 'Sam', 4)

const assignment = (id: string, p: ReturnType<typeof person>, b: ReturnType<typeof bunk>) => ({
  id,
  bunk_plan: 'plan1',
  expand: { person: p, bunk: b, bunk_plan: { id: 'plan1' } },
})

const PRODUCTION = [
  assignment('a1', EMMA, bunk('b1', 'B-1')),
  assignment('a2', LIAM, bunk('b2', 'B-2')),
  assignment('a4', KEEP, bunk('b1', 'B-1')),
]
const DRAFT = [
  assignment('d1', EMMA, bunk('b2', 'B-2')),
  assignment('d3', OLIVIA, bunk('b1', 'B-1')),
  assignment('d4', KEEP, bunk('b1', 'B-1')),
]

const ROWS: Record<string, unknown[]> = {
  camp_sessions: [
    {
      id: 'sess1',
      cm_id: 1000101,
      name: 'Session 2',
      session_type: 'main',
      start_date: '2026-07-01',
      end_date: '2026-07-20',
      year: 2026,
      parent_id: null,
    },
  ],
  saved_scenarios: [{ id: 's1', name: 'Draft A', session: 'sess1', year: 2026 }],
  bunk_assignments: PRODUCTION,
  bunk_assignments_draft: DRAFT,
  attendees: [],
  locked_groups: [],
}

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    filter: (s: string) => s,
    collection: (name: string) => ({
      getFullList: () => Promise.resolve(ROWS[name] ?? []),
    }),
    authStore: { token: 'test-token' },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false, isAuthenticated: true }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026 }),
}))
vi.mock('../../services/solver', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/solver')>()
  return {
    ...actual,
    solverService: {
      ...actual.solverService,
      validateBunking: vi.fn().mockResolvedValue({ statistics: {}, issues: [] }),
    },
  }
})

const { default: ScenarioComparisonPage } = await import('../../pages/ScenarioComparisonPage')

describe('ScenarioComparisonPage', () => {
  it('scenario-comparison-page', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/summer/1000101/compare']}>
          <Routes>
            <Route path="/summer/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await waitFor(() => screen.getByText('Select a scenario...'), CAPTURE_WAIT)
    await user.click(screen.getByText('Select a scenario...'))
    await user.click(await screen.findByText('Draft A', undefined, CAPTURE_WAIT))
    await waitFor(() => screen.getByText('Unassigned'), CAPTURE_WAIT)
    expectFixture('table', 'scenario-comparison-page', tablesOf(container, 'table', 1))
  })
})
