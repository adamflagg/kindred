import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useComparisonRegistrationData } from './useComparisonRegistrationData'
import { useComparisonWaitlistData } from './useComparisonWaitlistData'
import { useComparisonCancellationData } from './useComparisonCancellationData'
import { nothingCancelled } from '../test/nothingCancelled'

const reg = vi.fn()
const wait = vi.fn()
const canc = vi.fn()

vi.mock('./useNotCompared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useNotCompared')>()),
  useNotCompared: () => nothingCancelled,
}))

vi.mock('./useMetrics', () => ({
  useRegistrationMetrics: (...a: unknown[]) => reg(...a),
  useWaitlistMetrics: (...a: unknown[]) => wait(...a),
  useCancellationMetrics: (...a: unknown[]) => canc(...a),
}))

// Every page sends the pick with the season it was picked in: the server reads the sessions of the
// compare year it compares with (its match by lineage plus what was added in), so the page maps nothing and waits for nothing
const bySeason = [
  ['registration', useComparisonRegistrationData, reg, {}],
  ['cancellation', useComparisonCancellationData, canc, { samePointOf: 2026 }],
  ['waitlist', useComparisonWaitlistData, wait, { samePointOf: 2026 }],
] as const

describe.each(bySeason)(
  'useComparison %s data with a session picked',
  (_n, useHook, spy, extra) => {
    beforeEach(() => spy.mockReset().mockReturnValue({}))

    it("sends the compare year the pick's own id and season", () => {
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
