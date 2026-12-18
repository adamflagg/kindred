// Kit capture 11 (charts, legends): the housing refresh progress bar in its running state.
// Fixtures generated on the unmigrated code (commit A).
import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { RefreshHousingButton } from '../../components/weekend/RefreshHousingButton'
import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'
import { queryKeys } from '../../utils/queryKeys'
import { normalisedHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

let currentStatus: SyncStatusResponse
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (opts?: { enabled?: boolean }) =>
    useQuery({
      queryKey: queryKeys.syncStatus(),
      queryFn: () => Promise.resolve(currentStatus),
      enabled: opts?.enabled ?? true,
    }),
}))
vi.mock('../../services/sync', () => ({ syncService: { refreshFamilyCamp: vi.fn() } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const NOW = new Date('2026-04-22T09:20:00Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('chart capture: housing refresh progress', () => {
  it('refresh-housing-progress', () => {
    const status = {
      attendees: { status: 'success', end_time: '2026-04-22T09:00:00.000Z' },
      person_custom_values_family_camp: {
        status: 'running',
        start_time: new Date(NOW.getTime() - 60_000).toISOString(),
      },
      lodging_assignments: { status: 'success', end_time: '2026-04-22T09:13:08.000Z' },
      _configured_year: 2026,
    } as unknown as SyncStatusResponse
    currentStatus = status
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: 60_000, retry: false, refetchOnWindowFocus: false } },
    })
    client.setQueryData(queryKeys.syncStatus(), status)
    const { container } = render(
      <QueryClientProvider client={client}>
        <RefreshHousingButton
          session={{
            session_cm_id: 900,
            name: 'Family Camp 5',
            housing_synced_at: '2026-04-22T09:13:00.000Z',
          }}
        />
      </QueryClientProvider>
    )
    expectFixture('chart', 'refresh-housing-progress', normalisedHtml(container))
  })
})
