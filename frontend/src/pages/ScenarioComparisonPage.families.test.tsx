/** Compare's "Families to call" is Check Bunking's list: each plan's own checks, and the one Pre-Check report for both. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import { queryKeys } from '../utils/queryKeys'

const solver = vi.hoisted(() => ({ validateBunking: vi.fn(), preValidateRequests: vi.fn() }))
const data: Record<string, unknown[]> = {}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({ getFullList: async () => data[name] ?? [] }),
    filter: (raw: string) => raw,
  },
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../services/solver', () => ({ solverService: solver }))

import ScenarioComparisonPage from './ScenarioComparisonPage'

const broken = {
  requester_cm_id: '1001',
  target_cm_id: '1002',
  requester_name: 'Pilar Birdsong',
  target_name: 'Quiana Voss',
  bunk_cm_id: '77',
  bunk_name: 'G-1',
  session_cm_id: '1000002',
  requester_grade: 5,
}
const REPORT = {
  impossibility_report: {
    total_impossible: 1,
    affected_campers: 1,
    by_reason: {},
    flat: [
      {
        source_field: 'share_bunk_with',
        reason_code: 'target_not_in_solver',
        requester: { cm_id: 1003, name: 'Greta Nakagawa', grade: 5, gender: 'F' },
        requestee: null,
        detail: {},
      },
    ],
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  data['camp_sessions'] = [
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
  ]
  data['saved_scenarios'] = [{ id: 'sc1', name: 'Draft A' }]
  // CampMinder's cabins break a "not bunk with"; the draft keeps it.
  solver.validateBunking.mockImplementation(
    async (_session: string, _year: number, scenario?: string) => ({
      statistics: {
        field_stats: {},
        negative_request_violations: scenario ? 0 : 1,
        negative_request_violations_detail: scenario ? [] : [broken],
      },
    })
  )
  solver.preValidateRequests.mockResolvedValue(REPORT)
})

async function compare() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/summer/session/1000002/compare']}>
        <Routes>
          <Route path="/summer/session/:sessionId/compare" element={<ScenarioComparisonPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const pick = (await screen.findByText('Select a scenario...')).closest('button')!
  expect(solver.preValidateRequests).not.toHaveBeenCalled()
  fireEvent.click(pick)
  fireEvent.click(await screen.findByRole('option', { name: 'Draft A' }))
  return client
}
const families = async () => screen.findByTestId('compare-families-to-call')

it('adds the requests no plan can meet to both sides, from one read', async () => {
  const client = await compare()
  await waitFor(async () => {
    expect(await families()).toHaveTextContent(/^Families to call21$/)
  })
  expect(solver.preValidateRequests).toHaveBeenCalledTimes(1)
  // Check Bunking's own cache entry, so an edited request asks for both again.
  expect(client.getQueryData(queryKeys.preCheck(1000002, 2025))).toEqual(REPORT)
})

it('keeps the scores when that read fails, and counts once Try again reads it', async () => {
  solver.preValidateRequests.mockRejectedValueOnce(new Error('read timed out'))
  await compare()
  expect(await screen.findByText(/The families to call could not be counted/)).toBeInTheDocument()
  expect(await families()).toHaveTextContent(/^Families to call——$/)
  expect(screen.getByTestId('compare-one-request')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(async () => {
    expect(await families()).toHaveTextContent(/^Families to call21$/)
  })
})
