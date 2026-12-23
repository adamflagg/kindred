// Kit capture 02b (cards): ScenarioComparisonPage's card surfaces (changes table, validation, bunk
// comparison card). Same data-layer mocks as the tiles capture. Fixtures generated on the unmigrated
// code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import ScenarioComparisonPage, { CamperPill } from '../../pages/ScenarioComparisonPage'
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
  ],
  bunk_assignments_draft: [
    assignment('d1', 1, 'Ava', 'Martinez', 'G-2'),
    assignment('d2', 2, 'Emma', 'Chen', 'G-1'),
    assignment('d3', 4, 'Samuel', 'Garcia', 'G-2'),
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
      '3'
    )
  }, CAPTURE_WAIT)
  return view
}

describe('card surfaces: scenario comparison', () => {
  it('card-scenario-comparison-changes-table', async () => {
    await renderWithDraft()
    const card = screen.getByText('Camper').closest('.card-lodge')
    if (!card) throw new Error('changes table card not found')
    expectFixture('card', 'scenario-comparison-page-1124', normalisedOuterHtml(card))
  })

  it('card-scenario-comparison-validation', async () => {
    await renderWithDraft()
    const card = await screen
      .findByText('Validation Details', undefined, CAPTURE_WAIT)
      .then((el) => el.closest('.card-lodge'))
    if (!card) throw new Error('validation card not found')
    expectFixture('card', 'scenario-comparison-page-1230', normalisedOuterHtml(card))
  })

  it('card-scenario-comparison-bunk-card', async () => {
    await renderWithDraft()
    fireEvent.click(screen.getByRole('button', { name: /Split View/ }))
    const card = (await screen.findAllByText('G-1', undefined, CAPTURE_WAIT))
      .map((el) => el.closest('.card-lodge'))
      .find((el) => el !== null)
    if (!card) throw new Error('bunk comparison card not found')
    expectFixture('card', 'scenario-comparison-page-1385', normalisedOuterHtml(card))
  })
  describe('camper pill', () => {
    const ava = {
      personId: 'p1',
      personCmId: 1,
      name: 'Ava Martinez',
      firstName: 'Ava',
      lastName: 'Martinez',
      age: 11,
      grade: 5,
      gender: 'female',
      bunkId: 'b1',
      bunkName: 'G-1',
      bunkPlanId: 'plan1',
    }
    const group = { id: 'g1', name: 'Pals', color: '#aa3366', memberCmIds: [1] }
    const byId = new Map([[1, ava]])
    const cases = [
      ['unchanged', undefined, undefined],
      ['moved-in', 'G-2', undefined],
      ['moved-out', undefined, 'G-3'],
    ] as const
    for (const [status, origin, destination] of cases) {
      it(`card-camper-pill-${status}`, () => {
        render(
          <CamperPill
            camper={ava}
            status={status}
            origin={origin}
            destination={destination}
            group={group}
            camperById={byId}
          />
        )
        expectFixture(
          'card',
          `scenario-comparison-page-1526-${status}`,
          normalisedOuterHtml(screen.getByTestId('camper-pill'))
        )
      })
    }
  })
})
