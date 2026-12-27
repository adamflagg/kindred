/**
 * The board's session hooks share ONE read of the year's sessions.
 *
 * Before: useSessionHierarchy read the year's camp_sessions twice (two keys, same query), and
 * useSessionBunks / useSessionCampers each ran a getList(1, 1) per session to find its record.
 * Now the year list is read once and every hook finds its session in it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router'
import { useSessionHierarchy } from './useSessionHierarchy'
import { useSessionBunks, useSessionCampers } from './useSessionData'

const sessions = [
  { id: 'ps1', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2025 },
  { id: 'ps2', cm_id: 1002, name: 'All-Gender 2', session_type: 'ag', parent_id: 1001, year: 2025 },
]

const calls = vi.hoisted(() => ({
  sessionGetList: vi.fn(),
  sessionGetFullList: vi.fn(),
  other: vi.fn(),
}))

// Every season's names are their own read (utils/sessionForSeason.ts); this file counts the year's.
vi.mock('../useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getList: (...args: unknown[]) => {
        if (name !== 'camp_sessions') return Promise.resolve({ items: [] })
        calls.sessionGetList(...args)
        const filter = (args[2] as { filter: string }).filter
        const cmId = Number(/cm_id = (\d+)/.exec(filter)?.[1])
        return Promise.resolve({ items: sessions.filter((s) => s.cm_id === cmId) })
      },
      getFullList: (...args: unknown[]) => {
        if (name === 'camp_sessions') {
          calls.sessionGetFullList(...args)
          return Promise.resolve(sessions)
        }
        calls.other(name)
        return Promise.resolve([])
      },
    })),
    authStore: { isValid: true, onChange: () => () => undefined },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchCampersForSession: vi.fn(() => Promise.resolve([])),
}))

// The app's own cache defaults (utils/queryClient.ts): a 30 minute staleTime is what lets the
// bunks and campers queries reuse the list the hierarchy read instead of re-reading it.
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60 * 1000 } },
  })
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter>{children}</BrowserRouter>
    </QueryClientProvider>
  )
}

describe('board session reads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reads the year list once and does no per-session getList lookups', async () => {
    const { result } = renderHook(
      () => {
        const hierarchy = useSessionHierarchy({
          sessionId: '1001',
          tabPath: 'bunks',
          enableRedirects: false,
        })
        const agSessions = hierarchy.agSessions
        const bunks = useSessionBunks({
          selectedSession: '1001',
          sessionCmId: 1001,
          agSessions,
          currentYear: 2025,
        })
        const campers = useSessionCampers({
          selectedSession: '1001',
          agSessions,
          currentYear: 2025,
          scenarioId: undefined,
        })
        return { hierarchy, bunks, campers }
      },
      { wrapper }
    )

    await waitFor(() => {
      expect(result.current.bunks.isSuccess).toBe(true)
      expect(result.current.campers.isSuccess).toBe(true)
      expect(result.current.hierarchy.session?.cm_id).toBe(1001)
    })

    expect(calls.sessionGetFullList).toHaveBeenCalledTimes(1)
    expect(calls.sessionGetList).not.toHaveBeenCalled()
  })

  it('fails the campers read when the year list fails, never "no campers" kept as an answer', async () => {
    calls.sessionGetFullList.mockImplementationOnce(() => {
      throw Object.assign(new Error('the server failed'), { status: 500 })
    })
    const { result } = renderHook(
      () =>
        useSessionCampers({
          selectedSession: '1001',
          agSessions: [],
          currentYear: 2025,
          scenarioId: undefined,
        }),
      { wrapper }
    )

    await waitFor(() => {
      expect(result.current.isFetched).toBe(true)
    })
    expect(result.current.error).toMatchObject({ message: 'the server failed', status: 500 })
    expect(result.current.data).toBeUndefined()
  })
})
