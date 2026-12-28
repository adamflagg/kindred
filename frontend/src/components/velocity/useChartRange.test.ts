import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useChartRange } from './useChartRange'

const daily = { weekly: false, first: -7, last: 286, today: 52, start: '2026-11-04', resetKey: 'a' }
const weekly = { ...daily, weekly: true, first: 0, last: 41 }

describe('useChartRange', () => {
  it('opens on the weeks so far, with two more to see where the others went', () => {
    const { result } = renderHook(() => useChartRange(daily))
    expect(result.current.range).toEqual([-7, 66])
    expect(result.current.picked).toBe('sofar')
    expect(result.current.options.map((o) => o.label)).toEqual([
      'First 5 weeks',
      'So far',
      'Whole season',
    ])
  })

  it('shows the same stretch week by week', () => {
    const { result } = renderHook(() => useChartRange(weekly))
    expect(result.current.range).toEqual([0, 10])
    act(() => result.current.pick('openings'))
    expect(result.current.range).toEqual([0, 5])
  })

  it('opens on the whole season once there is no today, and has no "So far" then', () => {
    const { result } = renderHook(() => useChartRange({ ...daily, today: null }))
    expect(result.current.range).toEqual([-7, 286])
    expect(result.current.options.map((o) => o.value)).toEqual(['openings', 'all'])
  })

  it('has no "So far" when that is the whole season', () => {
    const { result } = renderHook(() => useChartRange({ ...daily, today: 280 }))
    expect(result.current.picked).toBe('all')
    expect(result.current.options.map((o) => o.value)).toEqual(['openings', 'all'])
  })

  it('hands over the same stretch and the same drag until one is picked, so a memoised chart is not drawn again', () => {
    const { result, rerender } = renderHook((props) => useChartRange(props), {
      initialProps: daily,
    })
    const before = result.current
    rerender({ ...daily })
    expect(result.current.range).toBe(before.range)
    expect(result.current.drag).toBe(before.drag)
    act(() => result.current.drag([0, 14]))
    const dragged = result.current
    rerender({ ...daily })
    expect(result.current.range).toBe(dragged.range)
  })

  it('a drag picks its own days, says them, and is undone to where it was', () => {
    const { result } = renderHook(() => useChartRange(daily))
    act(() => result.current.pick('openings'))
    act(() => result.current.drag([0, 14]))
    expect(result.current).toMatchObject({ range: [0, 14], picked: null, own: 'Nov 4 to Nov 18' })
    // From the first day the axis still starts at 0; past it, it closes in on the figures
    expect(result.current.fit).toBe(false)
    act(() => result.current.drag([10, 20]))
    expect(result.current.fit).toBe(true)
    act(() => result.current.undo())
    expect(result.current).toMatchObject({ range: [-7, 34], picked: 'openings', own: null })
  })

  it('names a stretch of weeks by their numbers', () => {
    const { result } = renderHook(() => useChartRange(weekly))
    act(() => result.current.drag([2, 6]))
    expect(result.current.own).toBe('Wk 2 to Wk 6')
    expect(result.current.fit).toBe(false)
  })

  it('a drag belongs to what was drawn: another season, count or chart clears it, and the button stays', () => {
    const { result, rerender } = renderHook((props) => useChartRange(props), {
      initialProps: daily,
    })
    act(() => result.current.pick('openings'))
    act(() => result.current.drag([10, 20]))
    rerender({ ...daily, resetKey: 'b' })
    expect(result.current).toMatchObject({ range: [-7, 34], picked: 'openings', own: null })
    act(() => result.current.drag([10, 20]))
    rerender({ ...weekly, resetKey: 'b' })
    expect(result.current).toMatchObject({ range: [0, 5], own: null })
    // Gone, not hidden: going back does not bring it back
    rerender({ ...daily, resetKey: 'b' })
    expect(result.current).toMatchObject({ range: [-7, 34], own: null })
  })
})
