/**
 * useStaleSync — the minute clock the freshness chip ages by, and the one re-read of a sync status that
 * has gone stale in the cache.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'

interface Opts {
  enabled?: boolean
  year?: number
}
let unscoped: unknown
let scoped: Record<number, unknown>
const mockRefetch = vi.fn()

vi.mock('./useSyncStatusAPI', () => ({
  useSyncStatusAPI: (opts: Opts = {}) => {
    if (opts.year === undefined) return { data: unscoped }
    return { data: opts.enabled === false ? undefined : scoped[opts.year], refetch: mockRefetch }
  },
}))

import { forgetFinishedRuns, useAnalyticsFreshness } from './useAnalyticsFreshness'
import { forgetStaleRefetches, useMinuteClock, useStaleSyncRefetch } from './useStaleSync'

const job = (status: string, end_time?: string) => ({ status, ...(end_time ? { end_time } : {}) })

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-14T22:40:00Z'))
  forgetFinishedRuns()
  forgetStaleRefetches()
  mockRefetch.mockReset()
  unscoped = { _synced_years: [2027, 2026] }
  scoped = {}
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useMinuteClock', () => {
  it('ticks each minute, so a sync goes stale while the page sits open', () => {
    const { result } = renderHook(() => useMinuteClock())
    expect(result.current).toBe(Date.parse('2026-12-14T22:40:00Z'))
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current).toBe(Date.parse('2026-12-14T22:41:00Z'))
  })
})

/** The two hooks as the freshness chip runs them (AnalyticsFreshness). */
function useChipSync(year: number): void {
  const freshness = useAnalyticsFreshness(year)
  useStaleSyncRefetch(year, freshness.kind === 'synced' ? freshness.at : null, useMinuteClock())
}

// Row 1 of the scan: a tab left open past a missed refetch reads amber off a status that is only
// stale in the cache. On the minute tick, a known sync older than 65 min refetches the viewed
// season's status once; the staleTime is unchanged.
describe('useStaleSyncRefetch: a sync more than 65 minutes old', () => {
  it('refetches the viewed season status once, not on every tick', () => {
    scoped[2027] = { attendees: job('success', '2026-12-14T21:30:00Z') } // 70 min before 22:40
    renderHook(() => useChipSync(2027))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(3 * 60_000)
    })
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('does not refetch within 65 minutes, then does once the page sits open past it', () => {
    scoped[2027] = { attendees: job('success', '2026-12-14T21:40:00Z') } // 60 min
    renderHook(() => useChipSync(2027))
    expect(mockRefetch).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(6 * 60_000) // 66 min
    })
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('refetches again for a later stale sync time', () => {
    scoped[2027] = { attendees: job('success', '2026-12-14T21:30:00Z') }
    const { rerender } = renderHook(() => useChipSync(2027))
    scoped[2027] = { attendees: job('success', '2026-12-14T21:31:00Z') }
    rerender()
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(mockRefetch).toHaveBeenCalledTimes(2)
  })

  // Scan of the #3283 fix delta: the once-per guard dated by the last SUCCESS pinned a tab after a
  // failed run, since the success time never moves; nothing polls an idle status and window focus
  // does not refetch (queryClient), so the next good run never reached it. Dated by the latest
  // finished run instead, a failure is re-read once it is 65 minutes old too.
  it('re-reads after a failed run once that run is 65 minutes old, not pinned to the last success', () => {
    scoped[2027] = { attendees: job('success', '2026-12-14T21:30:00Z') } // 70 min before 22:40
    const { rerender } = renderHook(() => useChipSync(2027))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    // The refetch brings a failed run at 22:35; the last success is still 21:30.
    scoped[2027] = {
      attendees: {
        ...job('failed', '2026-12-14T22:35:00Z'),
        last_success_at: '2026-12-14T21:30:00Z',
      },
    }
    rerender()
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(66 * 60_000) // 23:46: the failed run is 71 min old
    })
    expect(mockRefetch).toHaveBeenCalledTimes(2)
    act(() => {
      vi.advanceTimersByTime(5 * 60_000)
    })
    expect(mockRefetch).toHaveBeenCalledTimes(2)
  })

  it("asks once for each line's own job, though both ran at the same time", () => {
    const ran = job('success', '2026-12-14T21:30:00Z') // 70 min before 22:40
    scoped[2027] = { attendees: ran, bunk_assignments: ran }
    const { rerender } = renderHook(
      ({ line }: { line: 'attendees' | 'bunk_assignments' }) =>
        useStaleSyncRefetch(2027, null, useMinuteClock(), line),
      { initialProps: { line: 'attendees' } }
    )
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    rerender({ line: 'bunk_assignments' })
    expect(mockRefetch).toHaveBeenCalledTimes(2)
    rerender({ line: 'attendees' })
    expect(mockRefetch).toHaveBeenCalledTimes(2)
  })

  it('does nothing when no sync time is known', () => {
    renderHook(() => useChipSync(2024))
    expect(mockRefetch).not.toHaveBeenCalled()
  })
})
