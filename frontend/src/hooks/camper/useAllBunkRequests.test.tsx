/** A failed read of a camper's requests is an error, never "no requests". */
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAllBunkRequests } from './useAllBunkRequests'

const down = vi.hoisted(() => ({ collection: '' }))

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        name === down.collection
          ? Promise.reject(new Error('read timed out'))
          : Promise.resolve(
              name === 'persons'
                ? [{ cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia' }]
                : [{ id: 'r1', requestee_id: 1000002 }]
            ),
    }),
  },
}))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  down.collection = ''
})

describe('useAllBunkRequests', () => {
  it('names the camper each request asks for', async () => {
    const { result } = renderHook(() => useAllBunkRequests(1000001, 2026), { wrapper })
    await waitFor(() => {
      expect(result.current.allBunkRequests[0]?.requestedPersonName).toBe('Liam Garcia')
    })
  })

  it.each(['bunk_requests', 'persons'])('reports a failed %s read', async (collection) => {
    down.collection = collection
    const { result } = renderHook(() => useAllBunkRequests(1000001, 2026), { wrapper })
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })
    expect(result.current.error?.message).toBe('read timed out')
  })
})
