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
    <CursorCard isVisible position={position} cursorGap={10} {...extra}>
      Emma Johnson
    </CursorCard>
  )
  return document.body.lastElementChild as HTMLElement
}

/** The card's own size, as the browser would report it. */
let width = 240
let height = 180

describe('CursorCard', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => width)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    width = 240
    height = 180
  })

  it('renders nothing when not visible', () => {
    const { container } = render(
      <CursorCard isVisible={false} position={{ x: 100, y: 100 }} cursorGap={10}>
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

  it('a narrow card stays right of the cursor as long as it fits, and turns left by its own width', () => {
    width = 180
    // 600 + 10 + 180 = 790
    expect(show({ x: 600, y: 100 }).style.left).toBe('610px')
    // 700 - 180 - 10
    expect(show({ x: 700, y: 100 }).style.left).toBe('510px')
  })

  it('flips above near the bottom edge', () => {
    const card = show({ x: 100, y: 550 })
    expect(card.style.top).toBe('360px')
  })

  it('a tall card moves up beside the cursor until its last name is in the window', () => {
    height = 415
    // Neither under the cursor (210 + 415) nor above it: at the 10px edge, ending at 425.
    expect(show({ x: 300, y: 200 }).style.top).toBe('10px')
    // Above it: 560 - 415 - 10
    expect(show({ x: 300, y: 560 }).style.top).toBe('135px')
  })

  it('a short card stands right above the cursor, not where a taller one would', () => {
    height = 73
    expect(show({ x: 300, y: 560 }).style.top).toBe('477px')
  })

  it('is measured again when its words change under a cursor that stays', () => {
    const card = (words: string) => (
      <CursorCard isVisible position={{ x: 300, y: 450 }} cursorGap={10}>
        {words}
      </CursorCard>
    )
    height = 73
    const { rerender } = render(card('Emma Johnson'))
    const box = document.body.lastElementChild as HTMLElement
    expect(box.style.top).toBe('460px')
    height = 180
    rerender(card('Liam Garcia'))
    expect(box.style.top).toBe('260px')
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
    const card = show({ x: 100, y: 100 }, { cursorGap: 0 })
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
