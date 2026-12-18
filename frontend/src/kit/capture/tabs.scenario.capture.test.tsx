// Commit A for plan 01, ScenarioComparisonPage: the view-mode tabs on the header band and the two filter button
// groups, pinned on the unmigrated code. The page is driven through its real data hooks over a mocked PocketBase.
// The filter rows hold a Filter icon, a label and (for changes) an Export button that belong to plans 06 and 12,
// so the fixtures hold only the filter buttons themselves.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import ScenarioComparisonPage from '../../pages/ScenarioComparisonPage'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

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
  bunk_assignments: [assignment(emma, 'b1', 'G-1'), assignment(liam, 'b2', 'B-1')],
  bunk_assignments_draft: [assignment(emma, 'b2', 'B-1'), assignment(liam, 'b2', 'B-1')],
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

function buttonsOf(row: Element): string {
  const host = document.createElement('div')
  for (const b of Array.from(row.querySelectorAll('button')).filter(
    (button) => !button.hasAttribute('title') || button.title === button.textContent
  ))
    host.appendChild(b.cloneNode(true))
  return normalisedHtml(host)
}

describe('plan 01 capture: ScenarioComparisonPage', () => {
  it('page-tabs and switch: view-mode tabs, change filters, area filters', async () => {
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
      (await screen.findByText('Select a scenario...', undefined, CAPTURE_WAIT)).closest('button')!
    )
    fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }, CAPTURE_WAIT))

    const changesTab = await screen.findByTitle('Changes Table', undefined, CAPTURE_WAIT)
    expect(changesTab.parentElement).not.toBeNull()
    expectFixture('page-tabs', 'scenario-view-mode', normalisedOuterHtml(changesTab.parentElement!))

    const show = await screen.findByText('Show:', undefined, CAPTURE_WAIT)
    expect(show.parentElement).not.toBeNull()
    expectFixture('switch', 'scenario-changes', buttonsOf(show.parentElement!))

    fireEvent.click(screen.getByTitle('Split View'))
    const area = await screen.findByText('Area:', undefined, CAPTURE_WAIT)
    expect(area.parentElement).not.toBeNull()
    expectFixture('switch', 'scenario-area', buttonsOf(area.parentElement!))
  })
})
