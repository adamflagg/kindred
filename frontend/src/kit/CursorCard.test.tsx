import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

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

  it('a zero gap starts at the cursor', () => {
    const card = show({ x: 100, y: 100 }, { cursorGap: 0, estimate: { width: 220, height: 120 } })
    expect(card.style.top).toBe('100px')
    expect(card.style.left).toBe('100px')
  })

  it('inlineFixed adds position fixed to the style', () => {
    expect(show({ x: 100, y: 100 }, { inlineFixed: true }).style.position).toBe('fixed')
    expect(show({ x: 100, y: 100 }).style.position).toBe('')
  })

  it('data-tooltip passes through', () => {
    expect(
      show({ x: 100, y: 100 }, { 'data-tooltip': 'bunk-cell' }).getAttribute('data-tooltip')
    ).toBe('bunk-cell')
  })

  it('has a registry entry', () => {
    expect(entries.some((e) => e.id === 'popover.cursor-card' && e.export === 'CursorCard')).toBe(
      true
    )
  })
})
