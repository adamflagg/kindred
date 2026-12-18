import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { DarkTipCard, HelpMarkTip, HoverTip, TipCard } from './HoverTip'
import { entries } from './registry/overlays'

const BUBBLE = 'fixed z-[9999] w-64 pointer-events-none transition-opacity duration-150'
const MARK_TRIGGER =
  'hover:border-forest-400 flex h-5 w-5 cursor-help items-center justify-center rounded-full border border-stone-200 bg-stone-100 transition-colors dark:border-stone-700 dark:bg-stone-800'

function bubbleOf(): HTMLElement {
  return document.body.lastElementChild as HTMLElement
}

describe('HoverTip', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
  })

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

  it('w-72 widens the clamp estimate to 288', () => {
    const rect = { top: 300, bottom: 320, left: 400, right: 420, width: 20, height: 20 }
    const { getByText } = render(
      <HoverTip content="x" className="w-72">
        <span>trigger</span>
      </HoverTip>
    )
    const trigger = getByText('trigger').parentElement as HTMLElement
    trigger.getBoundingClientRect = () => rect as DOMRect
    fireEvent.mouseEnter(trigger)
    // centred on 410 with a 288px estimate: 410 - 144
    expect(bubbleOf().style.left).toBe('266px')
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

  it('re-positions when deps change while open', () => {
    const { container, rerender } = render(<HelpMarkTip content="x" deps={['a']} />)
    const trigger = container.firstElementChild?.firstElementChild as HTMLElement
    const rect = { top: 300, bottom: 320, left: 400, right: 420, width: 20, height: 20 }
    trigger.getBoundingClientRect = () => rect as DOMRect
    fireEvent.mouseEnter(trigger)
    expect(bubbleOf().style.top).toBe('172px')
    trigger.getBoundingClientRect = () => ({ ...rect, top: 500 }) as DOMRect
    rerender(<HelpMarkTip content="x" deps={['b']} />)
    expect(bubbleOf().style.top).toBe('372px')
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
