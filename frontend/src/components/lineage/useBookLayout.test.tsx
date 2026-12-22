import { act, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { session } from '../../test/explorerSession'
import { bookModel } from './bookModel'
import { useBookLayout } from './useBookLayout'

const old = session(2026, 9100001, { prev: [], state: 'new' })
const now = session(2027, 9100001)
const MODEL = bookModel([old, now], 'summer', 2026)

/** Where each element sits, by its test id; the newer card's top is what the tests move. */
let newerTop = 100
let observers: Array<{ run: () => void; live: boolean }> = []

function rect(el: Element) {
  const id = (el as HTMLElement).dataset['testid'] ?? ''
  const margin = parseFloat(el.parentElement?.style.marginTop ?? '') || 0
  const [left, top, width] =
    id === 'old'
      ? [10, 0 + margin, 380]
      : id === 'new'
        ? [460, newerTop + margin, 380]
        : [0, 0, 850]
  return { left, top, width, height: 40, right: left + width, bottom: top + 40 } as DOMRect
}

function Book({ still = true }: { still?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const shapes = useBookLayout(ref, MODEL, still)
  return (
    <div ref={ref} data-testid="body">
      <div data-column="older">
        <div data-row="">
          <i data-testid="old" data-key={old.id} />
        </div>
      </div>
      <div data-column="newer">
        <div data-row="">
          <i data-testid="new" data-key={now.id} />
        </div>
      </div>
      <output>{shapes?.map((s) => s.d).join('|') ?? 'none'}</output>
    </div>
  )
}

const drawn = () => screen.getByRole('status').textContent

beforeEach(() => {
  newerTop = 100
  observers = []
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rect(this)
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly me: { run: () => void; live: boolean }
      constructor(run: () => void) {
        this.me = { run, live: true }
        observers.push(this.me)
      }
      observe() {}
      unobserve() {}
      disconnect() {
        this.me.live = false
      }
    }
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useBookLayout', () => {
  it('lines the rows up, then draws from the newer card to the older one', () => {
    render(<Book />)
    expect(screen.getByTestId('old').parentElement?.style.marginTop).toBe('100px')
    expect(drawn()).toMatch(/^M459,120 C.* 391,120$/)
  })

  it('measures again when anything changes size, and when the fonts arrive', async () => {
    let fontsReady = () => {}
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise<void>((resolve) => (fontsReady = resolve)) },
    })
    render(<Book />)
    newerTop = 200
    act(() => {
      observers.forEach((o) => o.run())
    })
    expect(drawn()).toMatch(/^M459,220 /)
    newerTop = 60
    await act(async () => {
      fontsReady()
      await Promise.resolve()
    })
    expect(drawn()).toMatch(/^M459,80 /)
    Reflect.deleteProperty(document, 'fonts')
  })

  it('lines up but draws nothing during a turn, and watches nothing that is moving', () => {
    const { rerender } = render(<Book still={false} />)
    expect(screen.getByTestId('old').parentElement?.style.marginTop).toBe('100px')
    expect(drawn()).toBe('none')
    expect(observers).toHaveLength(0)
    rerender(<Book />)
    expect(drawn()).toMatch(/^M459,120 /)
  })

  it('stops watching when the page goes away', () => {
    const { unmount } = render(<Book />)
    expect(observers.some((o) => o.live)).toBe(true)
    unmount()
    expect(observers.every((o) => !o.live)).toBe(true)
  })
})
