/** The page side of utils/sessionForSeason.ts: what it remembers, when it waits, and what it asks for. */
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SUMMER_ADDRESSES } from '../utils/sessionForSeason'
import { useSessionForSeason } from './useSessionForSeason'

const backend = vi.hoisted(() => ({ lineages: vi.fn(), sessions: vi.fn() }))

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: backend.lineages, isAuthLoading: false }),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: backend.sessions }) },
}))

const SESSIONS = [
  { year: 2025, cm_id: 1003, name: 'Session 2b', session_type: 'main', parent_id: 0 },
  { year: 2025, cm_id: 1002, name: 'Session 2', session_type: 'main', parent_id: 0 },
  { year: 2026, cm_id: 1002, name: 'Session 2', session_type: 'main', parent_id: 0 },
  { year: 2026, cm_id: 1005, name: 'Session 3a', session_type: 'embedded', parent_id: 1004 },
  { year: 2026, cm_id: 1004, name: 'Session 3', session_type: 'main', parent_id: 0 },
  { year: 2027, cm_id: 1003, name: 'Taste of Camp', session_type: 'main', parent_id: 0 },
  { year: 2027, cm_id: 1004, name: 'Session 3', session_type: 'main', parent_id: 0 },
  { year: 2027, cm_id: 1006, name: 'Session 4', session_type: 'main', parent_id: 0 },
  { year: 2026, cm_id: 1006, name: 'Session 4', session_type: 'main', parent_id: 0 },
]
const ENTRIES = SESSIONS.map((s) => ({
  year: s.year,
  cm_id: s.cm_id,
  key: `ID:${String(s.cm_id)}|main`,
  role: 'member',
  position: s.year,
}))
const answer = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
const listOf = (year: number) => SESSIONS.filter((s) => s.year === year)

function open(segment: string, year: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderHook(
    (props: { segment: string; year: number; listed?: boolean }) =>
      useSessionForSeason({
        segment: props.segment,
        year: props.year,
        sessions: props.listed === false ? undefined : listOf(props.year),
        book: SUMMER_ADDRESSES,
      }),
    {
      wrapper,
      initialProps: { segment, year } as { segment: string; year: number; listed?: boolean },
    }
  )
}

beforeEach(() => {
  backend.lineages.mockReset().mockImplementation(() => answer({ entries: ENTRIES }))
  backend.sessions.mockReset().mockResolvedValue(SESSIONS)
})

describe('useSessionForSeason', () => {
  it('opens the lineage of an address from another season, and asks for the season’s own address', async () => {
    const { result } = open('2b', 2027)
    expect(result.current.missing).toEqual({ status: 'loading' })
    await waitFor(() => {
      expect(result.current.session?.name).toBe('Taste of Camp')
    })
    expect(result.current.rewriteTo).toBe('taste')
    expect(result.current.missing).toBeNull()
  })

  it('remembers the session it showed across a season without one', async () => {
    const { result, rerender } = open('2b', 2025)
    await waitFor(() => {
      expect(result.current.session?.name).toBe('Session 2b')
    })
    rerender({ segment: '2b', year: 2026, listed: false })
    expect(result.current.missing).toEqual({ status: 'loading' })
    rerender({ segment: '2b', year: 2026 })
    await waitFor(() => {
      expect(result.current.missing).toMatchObject({
        status: 'none',
        from: { name: 'Session 2b', year: 2025 },
      })
    })
    expect(result.current.session).toBeUndefined()
    expect(result.current.rewriteTo).toBeNull()
    rerender({ segment: '2b', year: 2027 })
    expect(result.current.session?.name).toBe('Taste of Camp')
  })

  /** Follows the page's own rewrites, as the callers do. */
  async function openPart() {
    const { result, rerender } = open('3a', 2026)
    await waitFor(() => {
      expect(result.current.session?.name).toBe('Session 3a')
    })
    rerender({ segment: '3a', year: 2027 })
    await waitFor(() => {
      expect(result.current.session?.name).toBe('Session 3')
    })
    expect(result.current.rewriteTo).toBe('3')
    rerender({ segment: '3', year: 2027 })
    expect(result.current.session?.name).toBe('Session 3')
    expect(result.current.rewriteTo).toBeNull()
    return { result, rerender }
  }

  it('goes back to the part the user chose, not the parent it opened meanwhile', async () => {
    const { result, rerender } = await openPart()
    rerender({ segment: '3', year: 2026 })
    expect(result.current.session?.name).toBe('Session 3a')
    expect(result.current.rewriteTo).toBe('3a')
    rerender({ segment: '3a', year: 2026 })
    expect(result.current.session?.name).toBe('Session 3a')
    expect(result.current.rewriteTo).toBeNull()
  })

  it('forgets that part once the user picks a session themselves', async () => {
    const { result, rerender } = await openPart()
    rerender({ segment: '4', year: 2027 })
    expect(result.current.session?.name).toBe('Session 4')
    rerender({ segment: '3', year: 2027 })
    rerender({ segment: '3', year: 2026 })
    expect(result.current.session?.name).toBe('Session 3')
    expect(result.current.rewriteTo).toBeNull()
  })

  it.each(['lineages', 'sessions'] as const)(
    'a failed %s read is an error with a retry, not a missing session',
    async (read) => {
      backend[read].mockRejectedValueOnce(new Error('down'))
      const { result } = open('2b', 2027)
      await waitFor(() => {
        expect(result.current.missing).toMatchObject({
          status: 'failed',
          error: { message: 'down' },
        })
      })
      const { missing } = result.current
      act(() => {
        if (missing?.status === 'failed') missing.retry()
      })
      await waitFor(() => {
        expect(result.current.session?.name).toBe('Taste of Camp')
      })
    }
  )

  it('waits while the season itself is not known yet (year 0)', async () => {
    const { result, rerender } = open('2b', 2027)
    await waitFor(() => {
      expect(result.current.session).toBeDefined()
    })
    rerender({ segment: '3', year: 0 })
    expect(result.current.missing).toEqual({ status: 'loading' })
  })

  it('opens a name of this season without waiting for the map', () => {
    backend.lineages.mockImplementation(() => new Promise(() => undefined))
    const { result } = open('2', 2026)
    expect(result.current.session?.cm_id).toBe(1002)
    expect(result.current.rewriteTo).toBeNull()
  })
})
