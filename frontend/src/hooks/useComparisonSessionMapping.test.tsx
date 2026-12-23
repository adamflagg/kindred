import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useComparisonRegistrationData } from './useComparisonRegistrationData'
import { useComparisonWaitlistData } from './useComparisonWaitlistData'
import { useComparisonCancellationData } from './useComparisonCancellationData'
import { useCompareYearFilter } from './useCompareYearFilter'

const reg = vi.fn()
const wait = vi.fn()
const canc = vi.fn()

vi.mock('./useMetrics', () => ({
  useRegistrationMetrics: (...a: unknown[]) => reg(...a),
  useWaitlistMetrics: (...a: unknown[]) => wait(...a),
  useCancellationMetrics: (...a: unknown[]) => canc(...a),
}))

const mk = (cm_id: number, name: string) => ({
  cm_id,
  name,
  session_type: 'embedded',
  start_date: '2026-06-15',
  end_date: '2026-06-20',
})
// Two renamed sessions: each pair is one lineage (fictional ids).
const byYear: Record<number, Array<ReturnType<typeof mk>>> = {
  2026: [mk(9100011, 'Session B'), mk(9100012, 'Session D')],
  2025: [mk(9100001, 'Session A'), mk(9100002, 'Session C')],
}
// 'loading': the compare year's list has not arrived; 'placeholder': the list shown is still the
// previously asked year's (keepPreviousData) while the compare year's loads
type ListState = 'loaded' | 'loading' | 'placeholder'
const sessionsState = vi.hoisted((): { compare: ListState } => ({ compare: 'loaded' }))
vi.mock('./useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => {
    if (year === 2025 && sessionsState.compare === 'loading')
      return { data: undefined, isError: false, isPlaceholderData: false }
    if (year === 2025 && sessionsState.compare === 'placeholder')
      return { data: byYear[2026], isError: false, isPlaceholderData: true }
    return { data: byYear[year] ?? [], isError: false, isPlaceholderData: false }
  },
}))

// 'failed': the lineage request errored (the query has no data and an error)
const lineageState = vi.hoisted(() => ({
  loaded: true,
  failed: false,
  error: new Error('lineage request failed'),
  refetch: vi.fn(),
}))
vi.mock('./useSessionLineages', async () => {
  const { lineageMap } = await import('../test/lineageFixtures')
  const map = lineageMap([
    { year: 2025, cm_id: 9100001, type: 'embedded', key: 'SUM:ALPHA' },
    { year: 2026, cm_id: 9100011, type: 'embedded', key: 'SUM:ALPHA' },
    { year: 2025, cm_id: 9100002, type: 'embedded', key: 'SUM:GAMMA' },
    { year: 2026, cm_id: 9100012, type: 'embedded', key: 'SUM:GAMMA' },
  ])
  return {
    useSessionLineages: () =>
      lineageState.failed
        ? {
            data: undefined,
            isLoading: false,
            isError: true,
            error: lineageState.error,
            refetch: lineageState.refetch,
          }
        : lineageState.loaded
          ? { data: map, isLoading: false, isError: false, error: null }
          : { data: undefined, isLoading: true, isError: false, error: null },
  }
})

// Registration reads its compare year at the same point only when the page opts in (Overview, Geo,
// Today); Cancellations and Waitlist always ask against the primary season (PM-8 A), so the server
// says whether the compare is the same day, the final, or none
const cases = [['waitlist', useComparisonWaitlistData, wait, { samePointOf: 2026 }]] as const

// Registration and Cancellations send the pick with the season it was picked in: the server reads the sessions of the
// compare year it compares with (its match by lineage plus what was added in), so the page maps nothing and waits for nothing
const bySeason = [
  ['registration', useComparisonRegistrationData, reg, {}],
  ['cancellation', useComparisonCancellationData, canc, { samePointOf: 2026 }],
] as const

describe.each(bySeason)(
  'useComparison %s data with a session picked',
  (_n, useHook, spy, extra) => {
    beforeEach(() => {
      spy.mockReset().mockReturnValue({})
      lineageState.loaded = false
      sessionsState.compare = 'loading'
    })

    it("sends the compare year the pick's own id and season, without waiting for the lineage map", () => {
      renderHook(() => useHook(2026, 2025, { sessionTypes: 'main', sessionCmId: 9100011 }))
      expect(spy).toHaveBeenCalledWith(2026, { sessionTypes: 'main', sessionCmId: 9100011 })
      expect(spy).toHaveBeenCalledWith(2025, {
        sessionTypes: 'main',
        sessionCmId: 9100011,
        pickedIn: 2026,
        ...extra,
      })
    })

    it('names no season when no session is picked', () => {
      renderHook(() => useHook(2026, 2025, { sessionTypes: 'main' }))
      expect(spy).toHaveBeenCalledWith(2025, { sessionTypes: 'main', ...extra })
    })

    it('asks for no compare year when none is chosen', () => {
      renderHook(() => useHook(2026, null, { sessionCmId: 9100011 }))
      expect(new Set(spy.mock.calls.map((c) => c[0] as number))).toEqual(new Set([2026, 0]))
    })
  }
)

describe.each(cases)('useComparison %s data session mapping', (_n, useHook, spy, extra) => {
  beforeEach(() => {
    spy.mockReset().mockReturnValue({})
    lineageState.loaded = true
    lineageState.failed = false
    sessionsState.compare = 'loaded'
  })

  it('holds the compare query (year 0) when the lineage map fails for a picked session', () => {
    lineageState.failed = true
    renderHook(() => useHook(2026, 2025, { sessionCmId: 9100011 }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(false)
    expect(spy).toHaveBeenCalledWith(0, expect.anything())
  })

  it('sends the compare year its own id, mapped through the session lineage', () => {
    renderHook(() => useHook(2026, 2025, { sessionTypes: 'main', sessionCmId: 9100011 }))
    expect(spy).toHaveBeenCalledWith(2026, expect.objectContaining({ sessionCmId: 9100011 }))
    expect(spy).toHaveBeenCalledWith(2025, expect.objectContaining({ sessionCmId: 9100001 }))
  })

  it('maps another renamed session too', () => {
    renderHook(() => useHook(2026, 2025, { sessionCmId: 9100012 }))
    expect(spy).toHaveBeenCalledWith(2025, expect.objectContaining({ sessionCmId: 9100002 }))
  })

  it('holds the compare query (year 0) while the lineage map loads for a picked session', () => {
    lineageState.loaded = false
    renderHook(() => useHook(2026, 2025, { sessionCmId: 9100011 }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(false)
    expect(spy).toHaveBeenCalledWith(0, expect.anything())
  })

  it("holds the compare query (year 0) while the compare year's session list loads", () => {
    sessionsState.compare = 'loading'
    renderHook(() => useHook(2026, 2025, { sessionCmId: 9100011 }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(false)
    expect(spy).toHaveBeenCalledWith(0, expect.anything())
  })

  it("holds the compare query while the session list is still another year's", () => {
    sessionsState.compare = 'placeholder'
    renderHook(() => useHook(2026, 2025, { sessionCmId: 9100011 }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(false)
    expect(spy).toHaveBeenCalledWith(0, expect.anything())
  })

  it('does not wait for the session list when no session is picked', () => {
    sessionsState.compare = 'loading'
    renderHook(() => useHook(2026, 2025, { sessionTypes: 'main' }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(true)
  })

  it('does not wait for the map when no session is picked', () => {
    lineageState.loaded = false
    renderHook(() => useHook(2026, 2025, { sessionTypes: 'main' }))
    expect(spy.mock.calls.some((c) => c[0] === 2025)).toBe(true)
  })

  it('keeps the original id when nothing matches', () => {
    renderHook(() => useHook(2026, 2025, { sessionCmId: 555 }))
    expect(spy).toHaveBeenCalledWith(2025, expect.objectContaining({ sessionCmId: 555 }))
  })

  it('passes options through when no session is picked', () => {
    const opts = { sessionTypes: 'main' }
    renderHook(() => useHook(2026, 2025, opts))
    expect(spy).toHaveBeenCalledWith(2025, { ...opts, ...extra })
  })
})

describe('useComparisonRegistrationData same point (decision 7, PR 7)', () => {
  beforeEach(() => reg.mockReset().mockReturnValue({}))

  it('asks for the compare year at the same point of the primary season when the page opts in', () => {
    renderHook(() =>
      useComparisonRegistrationData(2026, 2025, { sessionTypes: 'main' }, { samePoint: true })
    )
    expect(reg).toHaveBeenCalledWith(2025, expect.objectContaining({ samePointOf: 2026 }))
  })

  it('reads the compare year at its final when the page does not opt in', () => {
    renderHook(() => useComparisonRegistrationData(2026, 2025, { sessionTypes: 'main' }))
    const compareCall = reg.mock.calls.find((c) => c[0] === 2025)
    expect(compareCall?.[1]).not.toHaveProperty('samePointOf')
  })

  it('reads the primary year as it stands', () => {
    renderHook(() =>
      useComparisonRegistrationData(2026, 2025, { sessionTypes: 'main' }, { samePoint: true })
    )
    const primaryCall = reg.mock.calls.find((c) => c[0] === 2026)
    expect(primaryCall?.[1]).not.toHaveProperty('samePointOf')
  })
})

describe('same point against the primary season (PM-8 A)', () => {
  beforeEach(() => {
    reg.mockReset().mockReturnValue({})
    wait.mockReset().mockReturnValue({})
    canc.mockReset().mockReturnValue({})
  })

  it('reads the Cancellations compare year against the primary season, the primary as it stands', () => {
    renderHook(() => useComparisonCancellationData(2026, 2025, { sessionTypes: 'main' }))
    expect(canc).toHaveBeenCalledWith(2025, expect.objectContaining({ samePointOf: 2026 }))
    expect(canc.mock.calls.find((c) => c[0] === 2026)?.[1]).not.toHaveProperty('samePointOf')
  })

  it('asks the Waitlist compare year against the primary season', () => {
    renderHook(() => useComparisonWaitlistData(2026, 2025, { sessionTypes: 'main' }))
    expect(wait).toHaveBeenCalledWith(2025, expect.objectContaining({ samePointOf: 2026 }))
  })

  it("reads Today's compare year at the same day all year", () => {
    renderHook(() =>
      useComparisonRegistrationData(2026, 2025, { sessionTypes: 'main' }, { samePoint: 'allYear' })
    )
    expect(reg).toHaveBeenCalledWith(
      2025,
      expect.objectContaining({ samePointOf: 2026, samePointAllYear: true })
    )
  })

  it('the live-only opt-in does not ask for all year', () => {
    renderHook(() =>
      useComparisonRegistrationData(2026, 2025, { sessionTypes: 'main' }, { samePoint: true })
    )
    expect(reg.mock.calls.find((c) => c[0] === 2025)?.[1]).not.toHaveProperty('samePointAllYear')
  })
})

describe('useCompareYearFilter pairing error', () => {
  beforeEach(() => {
    lineageState.loaded = true
    lineageState.failed = false
    lineageState.refetch.mockReset()
    sessionsState.compare = 'loaded'
  })

  it('reports the lineage error for a picked session, and retrying refetches the map', () => {
    lineageState.failed = true
    const { result } = renderHook(() => useCompareYearFilter(2026, 2025, { sessionCmId: 9100011 }))
    expect(result.current.ready).toBe(false)
    expect(result.current.pairingError).toBe(lineageState.error)
    result.current.retryPairing()
    expect(lineageState.refetch).toHaveBeenCalledTimes(1)
  })

  it('reports no pairing error when no session is picked', () => {
    lineageState.failed = true
    const { result } = renderHook(() =>
      useCompareYearFilter<{ sessionTypes?: string; sessionCmId?: number }>(2026, 2025, {
        sessionTypes: 'main',
      })
    )
    expect(result.current.ready).toBe(true)
    expect(result.current.pairingError).toBeNull()
  })

  it('reports no pairing error when the map loaded', () => {
    const { result } = renderHook(() => useCompareYearFilter(2026, 2025, { sessionCmId: 9100011 }))
    expect(result.current.pairingError).toBeNull()
  })
})
