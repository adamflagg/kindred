// Capture proof for family `state` (07a, commit A): the housing refresh's running readout.
// Mock shape follows components/weekend/RefreshHousingButton.test.tsx.
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { RefreshHousingButton } from '../../components/weekend/RefreshHousingButton'
import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'
import { queryKeys } from '../../utils/queryKeys'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const NOW = new Date('2026-04-22T09:10:00.000Z')

const current = vi.hoisted((): { status: SyncStatusResponse | undefined } => ({
  status: undefined,
}))
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (opts?: { enabled?: boolean }) =>
    useQuery({
      queryKey: queryKeys.syncStatus(),
      queryFn: () => Promise.resolve(current.status),
      enabled: opts?.enabled ?? true,
    }),
}))
vi.mock('../../services/sync', () => ({
  syncService: { refreshFamilyCamp: () => new Promise(() => {}) },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('state capture: housing refresh', () => {
  it('RefreshHousingButton running', () => {
    current.status = {
      attendees: { status: 'running', start_time: '2026-04-22T09:09:00.000Z' },
      persons: { status: 'success', end_time: '2026-04-22T09:00:20.000Z' },
      _configured_year: 2026,
    } as unknown as SyncStatusResponse
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(queryKeys.syncStatus(), current.status)
    render(
      <QueryClientProvider client={client}>
        <RefreshHousingButton
          session={{
            session_cm_id: 900,
            name: 'Family Camp 5: Extended Program Weekend',
            housing_synced_at: '2026-04-22T09:13:00.000Z',
          }}
        />
      </QueryClientProvider>
    )
    const el = screen.getByText(/Refreshing housing/)
    expectFixture(
      'state',
      'refresh-housing-button-running',
      normalisedOuterHtml(el.parentElement as Element)
    )
  })
})
