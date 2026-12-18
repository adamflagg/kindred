import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PagerInline } from './PagerInline'
import { PAGER_BUTTON, PAGER_BUTTON_CURRENT, PAGE_BUTTON } from './paginationParts'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')

describe('PagerInline', () => {
  it('count only when one page', () => {
    render(
      <PagerInline
        count="1–3 of 3"
        page={1}
        pages={1}
        onPageChange={vi.fn()}
        placementClass="ml-auto"
        testId="p"
      />
    )
    const el = screen.getByTestId('p')
    expect(classSet(el)).toEqual(
      set('text-muted-foreground flex items-center gap-2 pr-3.5 text-sm ml-auto')
    )
    expect(el.querySelector('span')!.className).toBe('tabular-nums')
    expect(el.querySelectorAll('button').length).toBe(0)
  })

  it('chevron ends, numbered pages, unclassed gap', () => {
    const onPageChange = vi.fn()
    render(
      <PagerInline
        count="x"
        page={5}
        pages={9}
        onPageChange={onPageChange}
        placementClass="border-border border-l pl-3"
        testId="p"
      />
    )
    const el = screen.getByTestId('p')
    const buttons = Array.from(el.querySelectorAll('button'))
    const prev = buttons[0]!
    const next = buttons[buttons.length - 1]!
    for (const b of [prev, next]) {
      expect(b.getAttribute('type')).toBe('button')
      expect(b.getAttribute('class')).toBe(PAGER_BUTTON)
      expect(b.querySelector('svg')!.getAttribute('class')).toContain('h-4 w-4')
    }
    expect(prev.disabled).toBe(false)
    expect(next.disabled).toBe(false)
    const five = screen.getByRole('button', { name: '5' })
    expect(five.getAttribute('class')).toBe(PAGER_BUTTON_CURRENT)
    expect(screen.getByRole('button', { name: '4' }).getAttribute('class')).toBe(PAGE_BUTTON)
    const gaps = Array.from(el.querySelectorAll('span')).filter((s) => s.textContent === '…')
    expect(gaps.length).toBe(2)
    for (const g of gaps) expect(g.hasAttribute('class')).toBe(false)
    fireEvent.click(prev)
    expect(onPageChange).toHaveBeenCalledWith(4)
    fireEvent.click(next)
    expect(onPageChange).toHaveBeenCalledWith(6)
    fireEvent.click(screen.getByRole('button', { name: '9' }))
    expect(onPageChange).toHaveBeenCalledWith(9)
  })

  it('prev disabled only at page 1, next only at the last', () => {
    const { rerender } = render(
      <PagerInline
        count="x"
        page={1}
        pages={3}
        onPageChange={vi.fn()}
        placementClass="a"
        testId="p"
      />
    )
    let buttons = Array.from(screen.getByTestId('p').querySelectorAll('button'))
    expect(buttons[0]!.disabled).toBe(true)
    expect(buttons[buttons.length - 1]!.disabled).toBe(false)
    rerender(
      <PagerInline
        count="x"
        page={3}
        pages={3}
        onPageChange={vi.fn()}
        placementClass="a"
        testId="p"
      />
    )
    buttons = Array.from(screen.getByTestId('p').querySelectorAll('button'))
    expect(buttons[0]!.disabled).toBe(false)
    expect(buttons[buttons.length - 1]!.disabled).toBe(true)
  })
})
