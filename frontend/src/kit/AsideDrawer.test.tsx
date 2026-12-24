import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AsideDrawer } from './AsideDrawer'

describe('AsideDrawer', () => {
  it("scrim and aside carry today's classes and aria", () => {
    const { container } = render(
      <AsideDrawer titleId="t1" onClose={() => {}}>
        <h3 id="t1">Emma Johnson</h3>
      </AsideDrawer>
    )
    const scrim = container.firstElementChild as HTMLElement
    expect(scrim.className).toBe('fixed inset-0 z-30 bg-black/30')
    expect(scrim.getAttribute('aria-hidden')).toBe('true')
    const aside = screen.getByRole('dialog')
    expect(aside.tagName).toBe('ASIDE')
    expect(aside.className).toBe(
      'border-border bg-card text-foreground fixed top-16 right-0 bottom-0 z-40 w-[600px] overflow-y-auto border-l shadow-2xl'
    )
    expect(aside.getAttribute('aria-modal')).toBe('true')
    expect(aside.getAttribute('aria-labelledby')).toBe('t1')
  })

  it('scrim click calls onClose', () => {
    const onClose = vi.fn()
    const { container } = render(
      <AsideDrawer titleId="t1" onClose={onClose}>
        x
      </AsideDrawer>
    )
    fireEvent.click(container.firstElementChild as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
