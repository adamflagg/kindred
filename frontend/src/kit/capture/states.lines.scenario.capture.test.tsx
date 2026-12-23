// Kit capture 07b (state): the two "Empty" lines of ScenarioComparisonPage's BunkComparisonCard, one per
// side. Same harness as cards.scenario.capture.test.tsx, with one bunk emptied on each side.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import ScenarioComparisonPage from '../../pages/ScenarioComparisonPage'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

function assignment(id: string, cmId: number, first: string, last: string, bunk: string) {
  return {
    id,
    bunk_plan: 'plan1',
    expand: {
      person: {
        id: `p${String(cmId)}`,
        cm_id: cmId,
        first_name: first,
        preferred_name: '',
        last_name: last,
        age: 11,
        grade: 5,
        gender: 'F',
      },
      bunk: { id: bunk, name: bunk },
    },
  }
}

const COLLECTIONS: Record<string, unknown[]> = {
  camp_sessions: [
    {
      id: 'sess1',
      cm_id: 1001,
      name: 'Session 1',
      session_type: 'main',
      start_date: '2026-06-20',
      end_date: '2026-07-10',
      year: 2026,
      parent_id: 0,
      retired_at: '',
    },
  ],
  saved_scenarios: [{ id: 's1', name: 'Draft A', expand: {} }],
  bunk_assignments: [
    assignment('a1', 1, 'Ava', 'Martinez', 'G-1'),
    assignment('a2', 2, 'Emma', 'Chen', 'G-1'),
    assignment('a3', 3, 'Riley', 'Johnson', 'G-2'),
    assignment('a5', 5, 'Noah', 'Okafor', 'G-4'),
  ],
  bunk_assignments_draft: [
    assignment('d1', 1, 'Ava', 'Martinez', 'G-2'),
    assignment('d2', 2, 'Emma', 'Chen', 'G-1'),
    assignment('d3', 4, 'Samuel', 'Garcia', 'G-2'),
    assignment('d6', 6, 'Mia', 'Nguyen', 'G-3'),
  ],
  attendees: [],
  locked_groups: [],
  locked_group_members: [],
}

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () => Promise.resolve(COLLECTIONS[name] ?? []),
    }),
    filter: (raw: string) => raw,
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../services/solver', () => ({
  solverService: {
    validateBunking: () =>
      Promise.resolve({
        statistics: {
          mp_campers_total: 10,
          mp_campers_with_at_least_one_satisfied: 9,
          mp_campers_with_all_satisfied: 6,
          staff_requests: 2,
          satisfied_staff_requests: 1,
          staff_request_satisfaction_rate: 0.5,
          negative_request_violations: 0,
          isolation_risks: 1,
        },
        issues: [],
      }),
  },
}))

async function renderWithDraft() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/summer/session/1001/compare']}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const trigger = (
    await screen.findByText('Select a scenario...', undefined, CAPTURE_WAIT)
  ).closest('button')
  if (!trigger) throw new Error('right scenario button not found')
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }, CAPTURE_WAIT))
  await waitFor(() => {
    expect(screen.getByText('Total Campers').closest('p')?.nextElementSibling?.textContent).toBe(
      '4'
    )
  }, CAPTURE_WAIT)
  return view
}

async function bunkCard(bunk: string) {
  await renderWithDraft()
  fireEvent.click(screen.getByRole('button', { name: /Split View/ }))
  const heading = await screen.findByRole('heading', { name: bunk }, CAPTURE_WAIT)
  const card = heading.closest('.card-lodge')
  if (!card) throw new Error(`bunk comparison card for ${bunk} not found`)
  return card
}

describe('state lines: scenario comparison bunk card Empty', () => {
  it('draft side empty', async () => {
    const card = await bunkCard('G-4')
    expect(card.textContent).toContain('Empty')
    expectFixture('state', 'scenario-comparison-page-right-empty', normalisedOuterHtml(card))
  })

  it('production side empty', async () => {
    const card = await bunkCard('G-3')
    expect(card.textContent).toContain('Empty')
    expectFixture('state', 'scenario-comparison-page-left-empty', normalisedOuterHtml(card))
  })
})

describe('state: scenario comparison page empty states', () => {
  it('ScenarioComparisonPage not ready', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/summer/session/1001/compare']}>
          <Routes>
            <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const title = await screen.findByText(
      'Select Two Scenarios to Compare',
      undefined,
      CAPTURE_WAIT
    )
    const box = title.closest('.card-lodge')
    if (!box) throw new Error('empty box not found')
    expectFixture('state', 'scenario-comparison-page-not-ready', normalisedOuterHtml(box))
  })

  it('ScenarioComparisonPage no changes', async () => {
    const draft = COLLECTIONS['bunk_assignments_draft']
    COLLECTIONS['bunk_assignments_draft'] = COLLECTIONS['bunk_assignments'] ?? []
    try {
      await renderWithDraft()
      const el = await screen.findByText('No changes to display', undefined, CAPTURE_WAIT)
      expectFixture('state', 'scenario-comparison-page-no-changes', normalisedOuterHtml(el))
    } finally {
      COLLECTIONS['bunk_assignments_draft'] = draft ?? []
    }
  })
})
