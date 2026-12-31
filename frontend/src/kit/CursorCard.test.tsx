import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CursorCard } from './CursorCard'
import { entries } from './registry/overlays'

const CARD =
  'bg-popover pointer-events-none fixed z-[100] max-w-[260px] min-w-[180px] rounded-lg border p-3 shadow-lg'

function show(
  position: { x: number; y: number },
  extra: Partial<Parameters<typeof CursorCard>[0]> = {}
) {
  render(
    <CursorCard
      isVisible
      position={position}
      estimate={{ width: 240, height: 180 }}
      cursorGap={10}
      {...extra}
    >
      Emma Johnson
    </CursorCard>
  )
  return document.body.lastElementChild as HTMLElement
}

describe('CursorCard', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders nothing when not visible', () => {
    const { container } = render(
      <CursorCard
        isVisible={false}
        position={{ x: 100, y: 100 }}
        estimate={{ width: 240, height: 180 }}
        cursorGap={10}
      >
        x
      </CursorCard>
    )
    expect(container.innerHTML).toBe('')
    expect(document.body.querySelector('.pointer-events-none')).toBeNull()
  })

  it("portals the card with today's classes, below and right of the cursor", () => {
    const card = show({ x: 100, y: 100 })
    expect(card.className).toBe(CARD)
    expect(card.textContent).toBe('Emma Johnson')
    expect(card.style.top).toBe('110px')
    expect(card.style.left).toBe('110px')
  })

  it('flips left of the cursor near the right edge', () => {
    const card = show({ x: 700, y: 100 })
    expect(card.style.left).toBe('450px')
  })

  it('flips above near the bottom edge', () => {
    const card = show({ x: 100, y: 550 })
    expect(card.style.top).toBe('360px')
  })

  it('clamps to the 10px edge', () => {
    const card = show({ x: 5, y: 5 })
    expect(card.style.top).toBe('15px')
    const far = show({ x: 790, y: 590 })
    expect(far.style.left).toBe('540px')
    expect(far.style.top).toBe('400px')
  })

  it('stays clear of the strip the page keeps for its scrollbar', () => {
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 790, 3000)
    )
    // 545 + 10 + 240 = 795: inside the window, but over the strip, so it flips: 545 - 240 - 10
    expect(show({ x: 545, y: 100 }).style.left).toBe('295px')
    // 535 + 10 + 240 = 785: on the page, and pulled in to its 10px edge: 790 - 240 - 10
    expect(show({ x: 535, y: 100 }).style.left).toBe('540px')
  })

  it('a zero gap starts at the cursor', () => {
    const card = show({ x: 100, y: 100 }, { cursorGap: 0, estimate: { width: 220, height: 120 } })
    expect(card.style.top).toBe('100px')
    expect(card.style.left).toBe('100px')
  })

  it('sets no inline position: the card class carries fixed', () => {
    expect(show({ x: 100, y: 100 }).style.position).toBe('')
  })

  it('has a registry entry', () => {
    expect(entries.some((e) => e.id === 'popover.cursor-card' && e.export === 'CursorCard')).toBe(
      true
    )
  })
})
