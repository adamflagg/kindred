import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SlideOverFrame } from './SlideOverFrame'

const BASE =
  'bg-card shadow-lodge-xl border-border fixed top-0 right-0 z-[60] w-[28rem] border-l transition-[bottom] duration-200 ease-out'

// jsdom has no AnimationEvent, so React listens for the prefixed name; fire both (see FamilyDetailsPanel.test).
function fireAnimationEnd(el: Element) {
  fireEvent(el, new Event('animationend', { bubbles: true, cancelable: true }))
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
}

function frame(props: Partial<React.ComponentProps<typeof SlideOverFrame>> = {}) {
  const onClose = vi.fn()
  const onAnimationEnd = vi.fn()
  const { container } = render(
    <SlideOverFrame
      layout="content"
      entering
      bottomClassName="bottom-0"
      onClose={onClose}
      onAnimationEnd={onAnimationEnd}
      {...props}
    >
      <p>Emma Johnson</p>
    </SlideOverFrame>
  )
  return { onClose, onAnimationEnd, container }
}

describe('SlideOverFrame', () => {
  it.each([
    ['center', `${BASE} flex items-center justify-center`],
    ['padded', `${BASE} p-6`],
    ['content', BASE],
  ] as const)('%s layout carries the exact panel class', (layout, expected) => {
    const { container } = frame({ layout })
    const panelEl = container.querySelector('[data-panel="camper-details"]')!
    const classes = panelEl.className.split(/\s+/)
    for (const c of expected.split(' ')) expect(classes).toContain(c)
    expect(classes).toContain('animate-slide-in-right')
    expect(classes).toContain('bottom-0')
    expect(classes).toHaveLength(expected.split(' ').length + 2)
  })

  it('entering picks slide-in, else slide-out', () => {
    const { container } = frame({ entering: false })
    expect(container.querySelector('[data-panel]')!.className).toContain('animate-slide-out-right')
    expect(container.querySelector('[data-panel]')!.className).not.toContain('slide-in')
  })

  it('bottomClassName is appended', () => {
    const { container } = frame({ bottomClassName: 'bottom-20' })
    expect(container.querySelector('[data-panel]')!.className.endsWith(' bottom-20')).toBe(true)
  })

  it('backdrop has data-testid panel-backdrop and calls onClose', () => {
    const { onClose } = frame()
    const backdrop = screen.getByTestId('panel-backdrop')
    expect(backdrop.className).toBe('pointer-events-none fixed inset-0 z-[59]')
    expect(backdrop.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('backdropInteractive makes the backdrop catch clicks itself', () => {
    frame({ backdropInteractive: true })
    expect(screen.getByTestId('panel-backdrop').className).toBe(
      'pointer-events-auto fixed inset-0 z-[59]'
    )
  })

  it('testId names the panel, and adds no attribute without one', () => {
    const { container } = frame()
    expect(container.querySelector('[data-panel]')!.hasAttribute('data-testid')).toBe(false)
    frame({ testId: 'guest-details-panel' })
    expect(screen.getByTestId('guest-details-panel')).toHaveAttribute(
      'data-panel',
      'camper-details'
    )
  })

  it('forwards animationend', () => {
    const { container, onAnimationEnd } = frame()
    fireAnimationEnd(container.querySelector('[data-panel]')!)
    expect(onAnimationEnd).toHaveBeenCalledTimes(1)
  })
})
