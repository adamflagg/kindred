/** A board read that fails is an error React Query can retry, never "no campers" or "0 requests". */
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBunkRequestsCount, useSessionBunks, useSessionCampers } from './useSessionData'

const MAIN = { id: 'main', cm_id: 1000101, name: 'Session 2', session_type: 'main', year: 2026 }
const AG = { id: 'ag', cm_id: 1000102, name: 'All-Gender 2', session_type: 'ag', year: 2026 }

// Which session's reads fail.
const down = vi.hoisted(() => ({ filterPart: '' }))
const sessionListReads = vi.hoisted(() => vi.fn())

function answer<T>(filter: string, value: T): Promise<T> {
  return down.filterPart !== '' && filter.includes(down.filterPart)
    ? Promise.reject(new Error('read timed out'))
    : Promise.resolve(value)
}

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter }: { filter: string }) => {
        if (name === 'camp_sessions') sessionListReads()
        return answer(filter, name === 'camp_sessions' ? [MAIN, AG] : [])
      },
      getList: (_page: number, _size: number, { filter }: { filter: string }) =>
        answer(filter, { items: [], totalItems: 4 }),
    }),
  },
}))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const board = {
  selectedSession: String(MAIN.cm_id),
  sessionCmId: MAIN.cm_id,
  agSessions: [AG],
  subSessions: [],
  currentYear: 2026,
  scenarioId: undefined,
}

beforeEach(() => {
  down.filterPart = ''
  sessionListReads.mockClear()
})

describe('board reads that fail', () => {
  it.each<[string, () => { isFetched: boolean; error: Error | null; data: unknown }, string]>([
    ["campers, when the season's sessions fail", () => useSessionCampers(board), 'year = 2026'],
    ['campers', () => useSessionCampers(board), 'session = "main"'],
    ["campers, in the session's all-gender part", () => useSessionCampers(board), 'session = "ag"'],
    ["cabins, in the session's all-gender part", () => useSessionBunks(board), 'session = "ag"'],
    ['the request count', () => useBunkRequestsCount(board), 'session_id = 1000101'],
    [
      "the request count, in the session's all-gender part",
      () => useBunkRequestsCount(board),
      'session_id = 1000102',
    ],
  ])('%s', async (_name, useRead, filterPart) => {
    down.filterPart = filterPart
    const { result } = renderHook(useRead, { wrapper })

    await waitFor(() => {
      expect(result.current.isFetched).toBe(true)
    })
    expect(result.current.error?.message).toBe('read timed out')
    expect(result.current.data).toBeUndefined()
  })

  it("retries the season's sessions with the campers read, not three more times inside each try", async () => {
    down.filterPart = 'year = 2026'
    const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 0 } } })
    const { result } = renderHook(() => useSessionCampers(board), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expect(sessionListReads).toHaveBeenCalledTimes(4)
  })

  it('adds the all-gender requests to the count when both reads answer', async () => {
    const { result } = renderHook(() => useBunkRequestsCount(board), { wrapper })
    await waitFor(() => {
      expect(result.current.data).toBe(8)
    })
  })

  // The session's own record lands a render after its all-gender ones, so "Requests (N)" counted the
  // main session alone and never counted again.
  it('counts the all-gender requests when the session arrives after its all-gender part', async () => {
    const { result, rerender } = renderHook(
      ({ sessionCmId }: { sessionCmId: number | undefined }) =>
        useBunkRequestsCount({ ...board, sessionCmId }),
      { wrapper, initialProps: { sessionCmId: undefined as number | undefined } }
    )
    await Promise.resolve()
    rerender({ sessionCmId: MAIN.cm_id })
    await waitFor(() => {
      expect(result.current.data).toBe(8)
    })
  })
})
