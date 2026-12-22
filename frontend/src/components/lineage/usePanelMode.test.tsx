import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import { forgetPanelChoice, opensByItself, usePanelMode } from './usePanelMode'

const DONE = [session(2026, 9100001), session(2027, 9100001), unlinked(2026, 9100003)]
const DUE = [...DONE, unlinked(2027, 9100002, { name: 'Session B', order: 1 })]

function mode(all: readonly Session[], right = 2027) {
  const run = vi.fn((change: () => void) => change())
  const view = renderHook(
    (p: { all: readonly Session[]; right: number; still: boolean }) =>
      usePanelMode(p.all, p.right, { still: p.still, run }),
    { initialProps: { all, right, still: true } }
  )
  let props = { all, right, still: true }
  return {
    run,
    open: () => view.result.current.open,
    choose: (open: boolean) => {
      act(() => view.result.current.choose(open))
    },
    set: (next: Partial<typeof props>) => {
      props = { ...props, ...next }
      view.rerender(props)
    },
    unmount: view.unmount,
  }
}
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  forgetPanelChoice()
})
afterEach(() => vi.useRealTimers())

describe('opensByItself', () => {
  const at = (season: number, count: number) => ({ season, count })
  it('only when the same season goes from nothing to something', () => {
    expect(opensByItself(at(2027, 0), at(2027, 1))).toBe(true)
    expect(opensByItself(at(2027, 1), at(2027, 2))).toBe(false)
    expect(opensByItself(at(2027, 1), at(2027, 0))).toBe(false)
    expect(opensByItself(at(2026, 0), at(2027, 1))).toBe(false)
  })
})

describe('usePanelMode', () => {
  it('opens with something to link on the right page, and is a rail without', () => {
    expect(mode(DUE).open()).toBe(true)
    expect(mode(DONE).open()).toBe(false)
  })

  it('never changes on a turn', () => {
    const panel = mode(DONE)
    panel.set({ right: 2026 })
    wait(1000)
    expect(panel.open()).toBe(false)
    const other = mode(DUE)
    other.set({ right: 2025 })
    wait(1000)
    expect(other.open()).toBe(true)
  })

  it('runs a click through the page’s motion, and remembers it for the next visit', () => {
    const panel = mode(DUE)
    panel.choose(false)
    expect(panel.run).toHaveBeenCalledTimes(1)
    expect(panel.open()).toBe(false)
    panel.unmount()
    expect(mode(DUE).open()).toBe(false)
  })

  it('does not remember a click the page dropped', () => {
    const panel = mode(DUE)
    panel.run.mockImplementation(() => undefined)
    panel.choose(false)
    expect(panel.open()).toBe(true)
    panel.unmount()
    expect(mode(DUE).open()).toBe(true)
  })

  it('opens itself 350 ms after an edit takes the count from 0 to 1', () => {
    const panel = mode(DONE)
    panel.set({ all: DUE })
    wait(349)
    expect(panel.open()).toBe(false)
    wait(1)
    expect(panel.open()).toBe(true)
    expect(panel.run).toHaveBeenCalledTimes(1)
  })

  it('still opens when more arrives meanwhile, but not when it is undone or the page turns', () => {
    const more = mode(DONE)
    more.set({ all: DUE })
    wait(200)
    more.set({ all: [...DUE, unlinked(2027, 9100004)] })
    wait(350)
    expect(more.open()).toBe(true)

    const undone = mode(DONE)
    undone.set({ all: DUE })
    wait(200)
    undone.set({ all: DONE })
    wait(1000)
    expect(undone.open()).toBe(false)

    const turned = mode(DONE)
    turned.set({ all: DUE })
    wait(200)
    turned.set({ right: 2026 })
    wait(1000)
    expect(turned.open()).toBe(false)
  })

  it('leaves it alone once the user has chosen', () => {
    const panel = mode(DUE)
    panel.choose(false)
    panel.set({ all: DONE })
    panel.set({ all: DUE })
    wait(1000)
    expect(panel.open()).toBe(false)
  })

  it('waits for a motion that is running', () => {
    const panel = mode(DONE)
    panel.set({ all: DUE, still: false })
    wait(1000)
    expect(panel.run).not.toHaveBeenCalled()
    panel.set({ still: true })
    wait(350)
    expect(panel.open()).toBe(true)
  })
})
