/** The names every page finds a session's match by. */
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'

const getFullList = vi.fn((_options: { filter: string }) => Promise.resolve([]))
vi.mock('../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))
vi.mock('./useApiWithAuth', () => ({ useApiWithAuth: () => ({ isAuthLoading: false }) }))
vi.mock('./useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined, error: null, refetch: vi.fn() }),
}))

import { useSeasonIndex } from './useSeasonIndex'

it('leaves a cancelled session out, so its address answers as one that does not exist', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  renderHook(() => useSeasonIndex(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await waitFor(() => expect(getFullList).toHaveBeenCalled())
  expect(getFullList.mock.calls[0]![0].filter).toBe('retired_at = "" && cancelled_at = ""')
})
