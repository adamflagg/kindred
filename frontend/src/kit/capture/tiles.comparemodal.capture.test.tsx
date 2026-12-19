// Kit capture 02a (tiles): ScenarioCompareModal's verdict count tiles, under the modal test's mocks.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { ScenarioCompareModal } from '../../components/weekend/ScenarioCompareModal'
import type { ScenarioCompare } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({
    data: { lodging_assignments: { status: 'success', end_time: new Date().toISOString() } },
  }),
}))

vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendRoster: () => ({ data: undefined }),
}))

const COMPARE: ScenarioCompare = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  session_name: 'Family Weekend One',
  counts: { match: 2, both_unassigned: 1, conflict: 3, add: 4, remove: 5 },
  parties: [],
  write_ins: [],
}

describe('scenario compare modal capture', () => {
  it('compare-counts', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(COMPARE),
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    const tile = await screen.findByTestId('compare-tile-match', undefined, CAPTURE_WAIT)
    const grid = tile.parentElement
    if (!grid) throw new Error('count tiles not found')
    expectFixture('tile', 'compare-counts', normalisedOuterHtml(grid))
  })
})
