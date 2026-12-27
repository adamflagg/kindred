import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { SlideOverPanel } from './SlideOverPanel'
import { acquireOverlayToken, releaseOverlayToken } from './modalStack'

// jsdom has no AnimationEvent, so React listens for the prefixed name; fire both (see FamilyDetailsPanel.test).
function fireAnimationEnd(el: Element) {
  fireEvent(el, new Event('animationend', { bubbles: true, cancelable: true }))
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
}

const element = (props: Partial<ComponentProps<typeof SlideOverPanel>> = {}) => (
  <SlideOverPanel
    identity="a"
    testId="the-panel"
    onClose={vi.fn()}
    head={(close) => <button onClick={close}>X</button>}
    strip={<p>strip</p>}
    foot={(close) => <button onClick={close}>Close</button>}
    {...props}
  >
    <p>body</p>
  </SlideOverPanel>
)
const panel = () => screen.getByTestId('the-panel')

describe('SlideOverPanel', () => {
  it('holds the head and foot still, and scrolls the strip and the sections between them', () => {
    render(element())
    expect(panel()).toHaveAttribute('data-panel', 'camper-details')
    const [head, scroller, foot] = [...panel().firstElementChild!.children]
    expect(head).toHaveTextContent('X')
    expect(foot).toHaveTextContent('Close')
    expect(scroller).toBe(screen.getByTestId('the-panel-scroll'))
    expect(scroller).toHaveClass('flex-1', 'overflow-y-auto')
    expect(scroller).toHaveTextContent('stripbody')
  })

  it.each(['X', 'Close'])('slides out on %s, then tells the parent', (name) => {
    const onClose = vi.fn()
    render(element({ onClose }))
    fireEvent.click(screen.getByRole('button', { name }))
    expect(panel()).toHaveClass('animate-slide-out-right')
    expect(onClose).not.toHaveBeenCalled()
    fireAnimationEnd(panel())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('slides out when the parent asks', () => {
    render(element({ requestClose: true }))
    expect(panel()).toHaveClass('animate-slide-out-right')
  })

  it('leaves Escape and a click outside to a dialog on top of it', () => {
    render(element({ backdropInteractive: true }))
    const token = acquireOverlayToken()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByTestId('panel-backdrop'))
    expect(panel()).toHaveClass('animate-slide-in-right')
    releaseOverlayToken(token)
    fireEvent.click(screen.getByTestId('panel-backdrop'))
    expect(panel()).toHaveClass('animate-slide-out-right')
  })

  it('lets a click through to the board, unless it was opened over a dialog', () => {
    const { rerender } = render(element())
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-none')
    rerender(element({ backdropInteractive: true }))
    expect(screen.getByTestId('panel-backdrop')).toHaveClass('pointer-events-auto')
  })

  it('shows someone else open, and from the top, when the subject changes mid-close', () => {
    const { rerender } = render(element())
    const scroller = screen.getByTestId('the-panel-scroll')
    scroller.scrollTop = 120
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    rerender(element({ identity: 'b' }))
    expect(panel()).toHaveClass('animate-slide-in-right')
    expect(scroller.scrollTop).toBe(0)
  })
})
