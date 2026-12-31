import { fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { PopoverCard, type PopoverCardVariant } from './PopoverCard'
import { entries } from './registry/overlays'

const CARDS: Array<[PopoverCardVariant, string]> = [
  ['note', 'animate-scale-in fixed z-[80]'],
  ['holders', 'bg-card border-border fixed z-50 rounded-[10px] border p-1.5 shadow-lg'],
  [
    'friend-group',
    'border-border/60 bg-popover pointer-events-none fixed z-[100] min-w-[200px] rounded-lg border p-3 shadow-lg',
  ],
  ['map', 'bg-card shadow-lodge-sm max-w-[15rem] rounded-xl border-2 p-2'],
  ['context-menu', 'card-lodge shadow-lodge-lg animate-scale-in fixed z-[9999] p-1'],
]

describe('PopoverCard', () => {
  it.each(CARDS)("%s carries today's classes", (variant, classes) => {
    const { container } = render(<PopoverCard variant={variant}>Emma Johnson</PopoverCard>)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toBe(classes)
    expect(root.textContent).toBe('Emma Johnson')
  })

  it('note, map and context-menu set their marker attribute', () => {
    const a = render(<PopoverCard variant="note">x</PopoverCard>)
    expect(a.container.firstElementChild!.hasAttribute('data-note-popover')).toBe(true)
    const b = render(<PopoverCard variant="map">x</PopoverCard>)
    expect(b.container.firstElementChild!.hasAttribute('data-map-popover')).toBe(true)
    const c = render(<PopoverCard variant="context-menu">x</PopoverCard>)
    expect(c.container.firstElementChild!.hasAttribute('data-context-menu')).toBe(true)
    const d = render(<PopoverCard variant="holders">x</PopoverCard>)
    const root = d.container.firstElementChild!
    expect(root.hasAttribute('data-note-popover')).toBe(false)
    expect(root.hasAttribute('data-map-popover')).toBe(false)
    expect(root.hasAttribute('data-context-menu')).toBe(false)
  })

  it('holders appends invisible only when invisible', () => {
    const shown = render(<PopoverCard variant="holders">x</PopoverCard>)
    expect((shown.container.firstElementChild as HTMLElement).className).not.toContain('invisible')
    const clipped = render(
      <PopoverCard variant="holders" invisible>
        x
      </PopoverCard>
    )
    expect((clipped.container.firstElementChild as HTMLElement).className).toBe(
      'bg-card border-border fixed z-50 rounded-[10px] border p-1.5 shadow-lg invisible'
    )
  })

  it('optimize-menu: outer takes ref, role and style; inner card wraps children', () => {
    const ref = createRef<HTMLDivElement>()
    const { container } = render(
      <PopoverCard
        variant="optimize-menu"
        ref={ref}
        role="listbox"
        aria-label="Optimization levels"
        style={{ top: 4, left: 8 }}
      >
        <span>Body</span>
      </PopoverCard>
    )
    const outer = container.firstElementChild as HTMLElement
    expect(ref.current).toBe(outer)
    expect(outer.className).toBe(
      'animate-in fade-in slide-in-from-top-2 fixed z-[9999] flex flex-col duration-200'
    )
    expect(outer.getAttribute('role')).toBe('listbox')
    expect(outer.getAttribute('aria-label')).toBe('Optimization levels')
    expect(outer.style.top).toBe('4px')
    expect(outer.style.left).toBe('8px')
    const inner = outer.firstElementChild as HTMLElement
    expect(inner.className).toBe(
      'bg-card border-border overflow-x-hidden overflow-y-auto rounded-xl border-2 shadow-lg shadow-black/10 dark:shadow-black/30'
    )
    expect(inner.textContent).toBe('Body')
    expect(inner.hasAttribute('role')).toBe(false)
  })

  it('style, role, aria-label, data-testid and onMouseDown pass through', () => {
    const onMouseDown = vi.fn()
    const { container } = render(
      <PopoverCard
        variant="friend-group"
        role="tooltip"
        aria-label="Friend group: Maple"
        data-testid="friend-group-popover"
        style={{ top: '10px', left: '20px' }}
        onMouseDown={onMouseDown}
      >
        x
      </PopoverCard>
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.getAttribute('role')).toBe('tooltip')
    expect(root.getAttribute('aria-label')).toBe('Friend group: Maple')
    expect(root.getAttribute('data-testid')).toBe('friend-group-popover')
    expect(root.style.top).toBe('10px')
    expect(root.style.left).toBe('20px')
    fireEvent.mouseDown(root)
    expect(onMouseDown).toHaveBeenCalledTimes(1)
  })

  it('every PopoverCard variant has an overlays registry entry', () => {
    for (const [v] of CARDS.concat([['optimize-menu', '']])) {
      const e = entries.find((x) => x.id === `popover.card-${v}`)
      expect(e, v).toBeDefined()
      expect(e).toMatchObject({ export: 'PopoverCard', variant: v, status: 'provisional' })
    }
  })
})
