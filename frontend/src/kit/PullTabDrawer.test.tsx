import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PullTabDrawer } from './PullTabDrawer'

// The mobile scrim, found by its whole class string: an escaped class selector would put a bare
// colour token in front of Tailwind's scanner and add a CSS rule the app never draws (R3 proof).
const SCRIM = 'fixed inset-0 z-20 bg-black/20 lg:hidden'
const scrim = () =>
  [...document.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
    (el) => el.className === SCRIM
  ) ?? null

function drawer(isOpen: boolean) {
  const onToggle = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <PullTabDrawer
      isOpen={isOpen}
      onToggle={onToggle}
      onClose={onClose}
      toggleAriaLabel="Toggle scale guide"
      tabLabel="Scales"
      title="Scale Reference"
      subtitle="Bunk Optimizer Settings"
      footer="icons for details"
    >
      <p>Emma Johnson</p>
    </PullTabDrawer>
  )
  return { onToggle, onClose, ...view }
}

describe('PullTabDrawer', () => {
  it('closed: toggle at translate-x-0, panel translate-x-full, no mobile scrim', () => {
    drawer(false)
    const toggle = screen.getByLabelText('Toggle scale guide')
    expect(toggle.className).toContain('translate-x-0')
    expect(toggle.className).not.toContain('translate-x-[340px]')
    const panel = screen.getByText('Scale Reference').closest('.w-\\[340px\\]') as HTMLElement
    expect(panel.className).toContain('translate-x-full')
    expect(scrim()).toBeNull()
  })

  it('open: translate-x-[340px], translate-x-0, mobile scrim with top 64px', () => {
    drawer(true)
    expect(screen.getByLabelText('Toggle scale guide').className).toContain('translate-x-[340px]')
    const panel = screen.getByText('Scale Reference').closest('.w-\\[340px\\]') as HTMLElement
    expect(panel.className).toContain('translate-x-0')
    expect(panel.className).not.toContain('translate-x-full')
    const backdrop = scrim()
    expect(backdrop).not.toBeNull()
    expect(backdrop!.style.top).toBe('64px')
  })

  it("every chrome node carries today's class", () => {
    drawer(true)
    const toggle = screen.getByLabelText('Toggle scale guide')
    expect(toggle.className).toBe(
      'fixed top-1/2 right-0 z-40 flex items-center justify-center transition-all duration-300 ease-out translate-x-[340px]'
    )
    expect(toggle.style.marginTop).toBe('32px')
    expect((toggle.firstElementChild as HTMLElement).className).toBe(
      'flex items-center gap-1.5 rounded-l-xl border border-r-0 border-amber-300 bg-gradient-to-b from-amber-100 to-amber-200 px-2 py-4 shadow-lg transition-colors [text-orientation:mixed] [writing-mode:vertical-rl] hover:from-amber-200 hover:to-amber-300 dark:border-amber-700 dark:from-amber-900/80 dark:to-amber-800/80 dark:hover:from-amber-800/80 dark:hover:to-amber-700/80'
    )
    expect(screen.getByText('Scales').className).toBe(
      'text-xs font-bold tracking-wider text-amber-800 uppercase dark:text-amber-200'
    )
    expect(toggle.querySelector('svg')!.getAttribute('class')).toContain(
      'h-4 w-4 rotate-180 text-amber-700 dark:text-amber-300'
    )
    const panel = screen.getByText('Scale Reference').closest('.w-\\[340px\\]') as HTMLElement
    expect(panel.style.top).toBe('64px')
    expect(panel.style.height).toBe('calc(-64px + 100vh)')
    expect((panel.firstElementChild as HTMLElement).className).toBe(
      'absolute inset-0 border-l border-stone-200 bg-stone-50/95 shadow-2xl backdrop-blur-xl dark:border-stone-700 dark:bg-stone-900/95'
    )
    const scroller = panel.lastElementChild as HTMLElement
    expect(scroller.className).toBe('relative h-full overflow-y-auto')
    expect((scroller.firstElementChild as HTMLElement).className).toBe(
      'sticky top-0 border-b border-stone-200 bg-gradient-to-b from-stone-100 to-stone-50/95 px-5 py-5 backdrop-blur-sm dark:border-stone-700 dark:from-stone-800 dark:to-stone-900/95'
    )
    expect(screen.getByText('Scale Reference').className).toBe(
      'text-foreground text-base font-bold'
    )
    expect(screen.getByText('Bunk Optimizer Settings').className).toBe(
      'mt-0.5 text-sm font-medium text-amber-600 dark:text-amber-400'
    )
    const body = screen.getByText('Emma Johnson').parentElement as HTMLElement
    expect(body.className).toBe('space-y-4 p-4')
    const footer = body.nextElementSibling as HTMLElement
    expect(footer.className).toBe(
      'sticky bottom-0 bg-gradient-to-t from-stone-100 to-transparent px-4 py-4 dark:from-stone-900'
    )
    expect((footer.firstElementChild as HTMLElement).className).toBe(
      'text-muted-foreground text-center text-sm leading-relaxed'
    )
  })

  it('close and scrim call onClose; the tab calls onToggle', () => {
    const { onClose, onToggle } = drawer(true)
    fireEvent.click(screen.getByLabelText('Toggle scale guide'))
    expect(onToggle).toHaveBeenCalledTimes(1)
    const panel = screen.getByText('Scale Reference').closest('.w-\\[340px\\]') as HTMLElement
    fireEvent.click(panel.querySelector('button')!)
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(scrim()!)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
