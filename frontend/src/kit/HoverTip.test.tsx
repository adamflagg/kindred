import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DarkTipCard, HelpMarkTip, HoverTip, TipCard } from './HoverTip'
import { entries } from './registry/overlays'

const BUBBLE = 'fixed z-[9999] w-64 pointer-events-none transition-opacity duration-150'
const MARK_TRIGGER =
  'hover:border-forest-400 flex h-5 w-5 cursor-help items-center justify-center rounded-full border border-stone-200 bg-stone-100 transition-colors dark:border-stone-700 dark:bg-stone-800'

function bubbleOf(): HTMLElement {
  return document.body.lastElementChild as HTMLElement
}

// jsdom measures every box as 0: hand the card a real size and the window a real one.
let cardSize = { width: 320, height: 230 }
const sizeKeys = ['offsetWidth', 'offsetHeight'] as const
const realSizes = sizeKeys.map((key) =>
  Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
) as PropertyDescriptor[]

function setWindow(width: number, height: number): void {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
}

/** A 20px mark at this place, hovered. */
function hoverMarkAt(trigger: HTMLElement, left: number, top: number): void {
  placeMark(trigger, left, top)
  fireEvent.mouseEnter(trigger)
}

function placeMark(trigger: HTMLElement, left: number, top: number): void {
  trigger.getBoundingClientRect = () => new DOMRect(left, top, 20, 20)
}

function placed(): { left: string; top: string } {
  const { left, top } = bubbleOf().style
  return { left, top }
}

beforeEach(() => {
  cardSize = { width: 320, height: 230 }
  setWindow(800, 800)
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => cardSize.width,
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => cardSize.height,
  })
})

afterEach(() => {
  sizeKeys.forEach((key, i) => {
    Object.defineProperty(HTMLElement.prototype, key, realSizes[i] as PropertyDescriptor)
  })
  vi.unstubAllGlobals()
})

describe('HoverTip', () => {
  it("portals a bubble with today's classes, default w-64", () => {
    const { container } = render(
      <HoverTip content="Emma Johnson">
        <span>trigger</span>
      </HoverTip>
    )
    expect(container.firstElementChild?.className).toBe('relative inline-flex')
    expect(bubbleOf().className).toBe(BUBBLE)
    expect(bubbleOf().textContent).toBe('Emma Johnson')
  })

  it('bubble is hidden until hover and shown on mouseenter', () => {
    const { getByText } = render(
      <HoverTip content="Emma Johnson">
        <span>trigger</span>
      </HoverTip>
    )
    expect(bubbleOf().style.opacity).toBe('0')
    expect(bubbleOf().style.visibility).toBe('hidden')
    fireEvent.mouseEnter(getByText('trigger').parentElement as HTMLElement)
    expect(bubbleOf().style.opacity).toBe('1')
    expect(bubbleOf().style.visibility).toBe('visible')
    fireEvent.mouseLeave(getByText('trigger').parentElement as HTMLElement)
    expect(bubbleOf().style.opacity).toBe('0')
  })

  it('stands under its mark, centred on the width it really has', () => {
    cardSize = { width: 288, height: 46 }
    const { getByText } = render(
      <HoverTip content="x" className="w-72">
        <span>trigger</span>
      </HoverTip>
    )
    hoverMarkAt(getByText('trigger').parentElement as HTMLElement, 400, 300)
    // centred on 410: 410 - 144; 8px under 320
    expect(placed()).toEqual({ left: '266px', top: '328px' })
  })

  it('a short card near the bottom sits right above its mark', () => {
    cardSize = { width: 256, height: 46 }
    const { getByText } = render(
      <HoverTip content="x">
        <span>trigger</span>
      </HoverTip>
    )
    hoverMarkAt(getByText('trigger').parentElement as HTMLElement, 400, 760)
    // 760 - 46 - 8
    expect(placed().top).toBe('706px')
  })
})

describe('HelpMarkTip', () => {
  it('draws the stone ? circle and a w-80 bubble', () => {
    const { container } = render(<HelpMarkTip content="Emma Johnson" />)
    expect(container.firstElementChild?.className).toBe('relative ml-1.5 inline-flex')
    const trigger = container.firstElementChild?.firstElementChild as HTMLElement
    expect(trigger.className).toBe(MARK_TRIGGER)
    expect(trigger.firstElementChild?.className).toBe(
      'text-xs font-bold text-stone-500 dark:text-stone-400'
    )
    expect(trigger.textContent).toBe('?')
    expect(bubbleOf().className).toBe(
      'pointer-events-none fixed z-[9999] w-80 transition-opacity duration-150'
    )
  })

  it('shows on mouseenter', () => {
    const { container } = render(<HelpMarkTip content="x" />)
    const trigger = container.firstElementChild?.firstElementChild as HTMLElement
    fireEvent.mouseEnter(trigger)
    expect(bubbleOf().style.opacity).toBe('1')
  })

  function mark(): HTMLElement {
    const { container } = render(<HelpMarkTip content="x" />)
    return container.firstElementChild?.firstElementChild as HTMLElement
  }

  it('a tall card stands under its mark', () => {
    hoverMarkAt(mark(), 400, 300)
    expect(placed()).toEqual({ left: '250px', top: '328px' })
  })

  it('a tall card with no room under its mark stands above it, clear of it', () => {
    hoverMarkAt(mark(), 400, 700)
    // 700 - 230 - 8
    expect(placed().top).toBe('462px')
  })

  it('stays 8px inside the right and left of the window', () => {
    const trigger = mark()
    hoverMarkAt(trigger, 770, 300)
    expect(placed().left).toBe('472px')
    placeMark(trigger, 4, 300)
    fireEvent.scroll(window)
    expect(placed().left).toBe('8px')
  })

  it('stays clear of the strip the page keeps for its scrollbar', () => {
    const room = vi
      .spyOn(document.documentElement, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 785, 3000))
    hoverMarkAt(mark(), 750, 300)
    // 785 - 320 - 8
    expect(placed().left).toBe('457px')
    room.mockRestore()
  })

  it('stands beside its mark in a window too low for under or above', () => {
    setWindow(800, 400)
    hoverMarkAt(mark(), 400, 190)
    // right of 420, and up so its bottom is 8px inside the window
    expect(placed()).toEqual({ left: '428px', top: '162px' })
  })

  it('follows its mark when a list scrolls under it', () => {
    const trigger = mark()
    hoverMarkAt(trigger, 400, 300)
    placeMark(trigger, 400, 250)
    fireEvent.scroll(trigger)
    expect(placed().top).toBe('278px')
  })

  it('moves when its own words change its height while open', () => {
    let resized = (): void => undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      }
    )
    hoverMarkAt(mark(), 400, 700)
    expect(placed().top).toBe('462px')
    cardSize = { width: 320, height: 250 }
    act(() => {
      resized()
    })
    expect(placed().top).toBe('442px')
  })
})

describe('tip cards', () => {
  it("TipCard carries today's classes", () => {
    const { container } = render(<TipCard>Emma Johnson</TipCard>)
    expect(container.firstElementChild?.className).toBe(
      'bg-popover text-popover-foreground border-border rounded-lg border p-3 text-sm leading-relaxed shadow-lg'
    )
  })

  it("DarkTipCard carries today's classes on every node", () => {
    const { container } = render(
      <DarkTipCard title="Linear Scale" body="Body text" footer="Impact text" />
    )
    const card = container.firstElementChild as HTMLElement
    expect(card.className).toBe(
      'rounded-lg border border-stone-700 bg-stone-900 p-4 text-sm text-white shadow-xl dark:border-stone-300 dark:bg-stone-100 dark:text-stone-900'
    )
    const title = card.children[0] as HTMLElement
    const body = card.children[1] as HTMLElement
    const rule = card.children[2] as HTMLElement
    expect(title.className).toBe('mb-2 text-base font-semibold text-amber-300 dark:text-amber-600')
    expect(body.tagName).toBe('P')
    expect(body.className).toBe('mb-3 text-sm leading-relaxed text-stone-300 dark:text-stone-600')
    expect(rule.className).toBe('border-t border-stone-700 pt-3 dark:border-stone-300')
    expect(rule.firstElementChild?.className).toBe(
      'text-sm leading-relaxed text-white dark:text-stone-900'
    )
  })
})

describe('registry', () => {
  it('has the hover-tip family entries', () => {
    const ids = entries.map((e) => e.id)
    for (const id of [
      'popover.hover-tip',
      'popover.help-mark-tip',
      'popover.tip-card',
      'popover.dark-tip-card',
    ]) {
      expect(ids).toContain(id)
    }
  })
})
