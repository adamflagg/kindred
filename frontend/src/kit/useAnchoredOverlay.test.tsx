import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { computeAnchoredPosition, useAnchoredOverlay, type AnchorRect } from './useAnchoredOverlay'

const VIEWPORT = { width: 1000, height: 800 }
const SIZE = { width: 220, height: 150 }

describe('computeAnchoredPosition — below', () => {
  it('centres below the anchor', () => {
    const anchor = { top: 100, left: 400, width: 40, height: 40 }
    expect(computeAnchoredPosition(anchor, SIZE, VIEWPORT, 'below')).toEqual({
      top: 148,
      left: 310,
    })
  })

  it('flips above using the MEASURED height, not an estimate', () => {
    const anchor = { top: 700, left: 400, width: 40, height: 40 }
    // 700 - 150 - 8. A hard-coded 90 would have put it at 602.
    expect(computeAnchoredPosition(anchor, SIZE, VIEWPORT, 'below').top).toBe(542)
  })

  it('keeps inside the right and left edges', () => {
    expect(
      computeAnchoredPosition(
        { top: 100, left: 980, width: 10, height: 10 },
        SIZE,
        VIEWPORT,
        'below',
        8,
        10
      ).left
    ).toBe(770)
    expect(
      computeAnchoredPosition(
        { top: 100, left: 0, width: 10, height: 10 },
        SIZE,
        VIEWPORT,
        'below',
        8,
        10
      ).left
    ).toBe(10)
  })
})

describe('computeAnchoredPosition — below-clear', () => {
  const anchor = { top: 100, left: 400, width: 40, height: 40 }

  it('is below, else above, while one of them has room', () => {
    for (const top of [100, 700]) {
      const at = { ...anchor, top }
      expect(computeAnchoredPosition(at, SIZE, VIEWPORT, 'below-clear')).toEqual(
        computeAnchoredPosition(at, SIZE, VIEWPORT, 'below')
      )
    }
  })

  it('goes beside the anchor when neither has room, clear of it', () => {
    const low = { width: 1000, height: 280 }
    const at = { ...anchor, top: 120 }
    expect(computeAnchoredPosition(at, SIZE, low, 'below-clear')).toEqual({ top: 114, left: 448 })
    // the other overlays keep their own answer
    expect(computeAnchoredPosition(at, SIZE, low, 'below')).toEqual({ top: 8, left: 310 })
  })

  it('stays inside a window too small for any side, though it then covers the anchor', () => {
    const small = { width: 400, height: 280 }
    const at = { ...anchor, top: 120, left: 180 }
    const { top, left } = computeAnchoredPosition(at, SIZE, small, 'below-clear')
    expect(top).toBe(small.height - SIZE.height - 8)
    expect(left).toBe(small.width - SIZE.width - 8)
  })
})

describe('computeAnchoredPosition — beside', () => {
  it('sits to the right of the anchor, nudged up 6px', () => {
    const anchor = { top: 100, left: 100, width: 200, height: 60 }
    expect(computeAnchoredPosition(anchor, SIZE, VIEWPORT, 'beside')).toEqual({
      top: 94,
      left: 308,
    })
  })

  it('flips to the left when the right has no room', () => {
    const anchor = { top: 100, left: 700, width: 200, height: 60 }
    expect(computeAnchoredPosition(anchor, SIZE, VIEWPORT, 'beside').left).toBe(472)
  })

  it('drops below when neither side has room, and clamps to the viewport', () => {
    const narrow = { width: 400, height: 800 }
    const anchor = { top: 700, left: 100, width: 200, height: 60 }
    const pos = computeAnchoredPosition(anchor, SIZE, narrow, 'beside')
    expect(pos.left).toBe(100)
    expect(pos.top).toBe(800 - 150 - 8)
  })
})

function Probe({ anchor }: { anchor: AnchorRect }) {
  const { ref, position } = useAnchoredOverlay<HTMLDivElement>({
    open: true,
    getAnchorRect: () => anchor,
    placement: 'below',
  })
  return (
    <div
      ref={ref}
      data-testid="overlay"
      style={{ top: position?.top ?? -9999, left: position?.left ?? -9999 }}
    >
      overlay
    </div>
  )
}

describe('useAnchoredOverlay', () => {
  const originalWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  const originalHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get: () => 220,
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 150,
    })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  })
  afterEach(() => {
    if (originalWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalWidth)
    if (originalHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalHeight)
  })

  it('places the overlay against its measured size', () => {
    render(<Probe anchor={{ top: 700, left: 400, width: 40, height: 40 }} />)
    expect(screen.getByTestId('overlay').style.top).toBe('542px')
  })

  it('re-places on scroll and never unmounts the overlay', () => {
    const anchor = { top: 100, left: 400, width: 40, height: 40 }
    render(<Probe anchor={anchor} />)
    anchor.top = 200
    fireEvent.scroll(window)
    expect(screen.getByTestId('overlay').style.top).toBe('248px')
  })

  it('clears position on close, and does not resurrect a stale position on reopen before the anchor remounts', () => {
    function TogglableProbe({ open, anchor }: { open: boolean; anchor: AnchorRect | null }) {
      const { ref, position } = useAnchoredOverlay<HTMLDivElement>({
        open,
        getAnchorRect: () => anchor,
        placement: 'below',
      })
      return (
        <div
          ref={ref}
          data-testid="togglable-overlay"
          data-position={position === null ? 'null' : `${position.top},${position.left}`}
        >
          overlay
        </div>
      )
    }

    const { rerender } = render(
      <TogglableProbe open={true} anchor={{ top: 700, left: 400, width: 40, height: 40 }} />
    )
    expect(screen.getByTestId('togglable-overlay').dataset['position']).not.toBe('null')

    rerender(<TogglableProbe open={false} anchor={null} />)
    expect(screen.getByTestId('togglable-overlay').dataset['position']).toBe('null')

    // Reopen while the thing this overlay anchors to hasn't remounted yet
    // (e.g. a card note corner scrolled back into a virtualized list) --
    // `getAnchorRect()` returns null on this first placement pass. A
    // consumer that trusts `position !== null` to decide whether to render
    // must not see the stale pre-close coordinates.
    rerender(<TogglableProbe open={true} anchor={null} />)
    expect(screen.getByTestId('togglable-overlay').dataset['position']).toBe('null')
  })
})

describe('computeAnchoredPosition — below-end', () => {
  it("lines up with the anchor's right edge, and keeps the flip and the edges", () => {
    const anchor = { top: 100, left: 400, width: 40, height: 40 }
    expect(computeAnchoredPosition(anchor, SIZE, VIEWPORT, 'below-end')).toEqual({
      top: 148,
      left: 220,
    })
    expect(computeAnchoredPosition({ ...anchor, top: 700 }, SIZE, VIEWPORT, 'below-end').top).toBe(
      542
    )
    expect(computeAnchoredPosition({ ...anchor, left: 20 }, SIZE, VIEWPORT, 'below-end').left).toBe(
      8
    )
  })
})
