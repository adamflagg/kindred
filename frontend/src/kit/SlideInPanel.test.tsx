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

  describe('scrim', () => {
    it('draws a visible scrim whose click closes the panel', () => {
      panel({ scrim: true })
      const backdrop = screen.getByTestId('family-panel-backdrop')
      expect(backdrop.className).toContain('pointer-events-auto')
      expect(backdrop.className).toBe(
        'pointer-events-auto bg-[hsl(var(--shadow-color)/0.12)] fixed inset-0 z-[59]'
      )
      fireEvent.click(backdrop)
      expect(screen.getByRole('dialog').className).toContain('animate-slide-out-right')
    })

    it('leaves the markup unchanged without the prop', () => {
      // The markup this panel drew before `scrim` existed, pinned as a literal.
      const { container } = render(
        <SlideInPanel identity="a" title="T" subtitle="S" ariaLabel="D" onClose={vi.fn()}>
          <p>Body</p>
        </SlideInPanel>
      )
      expect(container.innerHTML).toBe(
        '<div data-testid="family-panel-backdrop" class="pointer-events-none fixed inset-0 z-[59]" aria-hidden="true"></div><div data-panel="family-details" data-testid="family-details-panel" role="dialog" aria-label="D" class="bg-card shadow-lodge-xl border-border fixed top-0 right-0 bottom-0 z-[60] flex w-[26rem] max-w-full flex-col border-l animate-slide-in-right"><div class="from-forest-700 via-forest-800 to-forest-900 flex flex-shrink-0 items-start gap-3 bg-gradient-to-br p-4 text-white"><div class="min-w-0 flex-1"><h2 class="truncate text-lg font-bold">T</h2><p class="text-forest-100 mt-0.5 text-xs">S</p></div><button type="button" aria-label="Close panel" class="-mr-1 rounded-lg p-1.5 transition-colors hover:bg-white/10"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-x h-4 w-4" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg></button></div><div class="flex-1 overflow-y-auto"><p>Body</p></div></div>'
      )
    })
  })
})

describe('SlideInPanel: a line above the title, and the wide size', () => {
  it('draws neither unless asked', () => {
    panel()
    expect(screen.queryByTestId('slide-in-kicker')).toBeNull()
    expect(screen.getByRole('dialog').className).toContain('w-[26rem]')
  })

  it('puts the kicker above the title, and widens', () => {
    panel({ kicker: 'At Camp, part of Session D', wide: true })
    const kicker = screen.getByTestId('slide-in-kicker')
    expect(kicker).toHaveTextContent('At Camp, part of Session D')
    expect(kicker.compareDocumentPosition(screen.getByRole('heading'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    const { className } = screen.getByRole('dialog')
    expect(className).toContain('w-[460px]')
    expect(className).not.toContain('w-[26rem]')
  })
})
