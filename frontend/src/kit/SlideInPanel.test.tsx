import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { acquireOverlayToken, releaseOverlayToken } from './modalStack'
import { SlideInPanel } from './SlideInPanel'

// jsdom has no AnimationEvent, so React listens for the prefixed name; fire both (see FamilyDetailsPanel.test).
function fireAnimationEnd(el: Element) {
  fireEvent(el, new Event('animationend', { bubbles: true, cancelable: true }))
  fireEvent(el, new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
}

function panel(props: Partial<React.ComponentProps<typeof SlideInPanel>> = {}) {
  const onClose = vi.fn()
  const view = render(
    <SlideInPanel
      identity="a"
      title="Emma Johnson"
      subtitle="Cabin 1"
      ariaLabel="Details"
      onClose={onClose}
      {...props}
    >
      <p>Body</p>
    </SlideInPanel>
  )
  return { onClose, ...view }
}

describe('SlideInPanel', () => {
  it("renders backdrop and panel with today's classes", () => {
    panel()
    expect(screen.getByTestId('family-panel-backdrop').className).toBe(
      'pointer-events-none fixed inset-0 z-[59]'
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toBe(
      'bg-card shadow-lodge-xl border-border fixed top-0 right-0 bottom-0 z-[60] flex w-[26rem] max-w-full flex-col border-l animate-slide-in-right'
    )
    expect(dialog.getAttribute('data-panel')).toBe('family-details')
  })

  it('sansTitle switches the title classes', () => {
    const { rerender, onClose } = panel()
    expect(screen.getByRole('heading').className).toBe('truncate text-lg font-bold')
    rerender(
      <SlideInPanel
        identity="a"
        title="Emma Johnson"
        subtitle="Cabin 1"
        ariaLabel="Details"
        sansTitle
        onClose={onClose}
      >
        x
      </SlideInPanel>
    )
    expect(screen.getByRole('heading').className).toBe(
      'truncate !font-sans text-lg font-bold !tracking-normal'
    )
  })

  it('backdropInteractive makes the backdrop clickable', () => {
    panel({ backdropInteractive: true })
    expect(screen.getByTestId('family-panel-backdrop').className).toBe(
      'pointer-events-auto fixed inset-0 z-[59]'
    )
  })

  it('Escape closes only when topmost', () => {
    panel()
    const other = acquireOverlayToken()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog').className).toContain('animate-slide-in-right')
    releaseOverlayToken(other)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog').className).toContain('animate-slide-out-right')
  })

  it('requestClose plays the exit animation, then onClose', () => {
    const { onClose } = panel({ requestClose: true })
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('animate-slide-out-right')
    expect(onClose).not.toHaveBeenCalled()
    fireAnimationEnd(dialog)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a new identity resets a close in progress', () => {
    const { rerender, onClose } = panel()
    fireEvent.click(screen.getByLabelText('Close panel'))
    expect(screen.getByRole('dialog').className).toContain('animate-slide-out-right')
    act(() => {
      rerender(
        <SlideInPanel
          identity="b"
          title="Liam Garcia"
          subtitle="Cabin 2"
          ariaLabel="Details"
          onClose={onClose}
        >
          x
        </SlideInPanel>
      )
    })
    expect(screen.getByRole('dialog').className).toContain('animate-slide-in-right')
  })
})
