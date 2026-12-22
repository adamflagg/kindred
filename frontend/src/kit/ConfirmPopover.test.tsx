import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { ConfirmPopover, type ConfirmPopoverProps } from './ConfirmPopover'
import { Modal } from './Modal'
import { hasOpenModal } from './modalStack'
import { entries } from './registry/overlays'

const base: ConfirmPopoverProps = {
  isOpen: true,
  anchorRect: { top: 200, left: 300, width: 40, height: 40 },
  message: 'Approve this request?',
  confirmLabel: 'Approve',
  tone: 'approve',
  onConfirm: vi.fn(),
  onCancel: vi.fn(),
}

describe('ConfirmPopover', () => {
  it('renders nothing when closed', () => {
    render(<ConfirmPopover {...base} isOpen={false} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('message is the visible text and the dialog label', () => {
    render(<ConfirmPopover {...base} message="Decline this request?" />)
    expect(screen.getByText('Decline this request?')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-label', 'Decline this request?')
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it("carries today's card, message and row classes", () => {
    render(<ConfirmPopover {...base} />)
    const card = screen.getByRole('dialog')
    expect(card.className).toBe('bg-popover fixed z-[200] rounded-lg border p-3 shadow-lg')
    expect(card.style.width).toBe('220px')
    expect(card.parentElement).toBe(document.body)
    expect(card.firstElementChild!.className).toBe('text-foreground mb-3 text-sm font-medium')
    expect(card.lastElementChild!.className).toBe('flex items-center justify-end gap-2')
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toBe(
      'text-muted-foreground hover:bg-muted rounded px-3 py-1.5 text-xs font-medium transition-colors'
    )
  })

  it('approve tone draws the forest button, decline the red one', () => {
    const { unmount } = render(<ConfirmPopover {...base} />)
    const approve = screen.getByRole('button', { name: 'Confirm' })
    expect(approve.className).toBe(
      'bg-forest-600 hover:bg-forest-700 dark:bg-forest-700 dark:hover:bg-forest-600 rounded px-3 py-1.5 text-xs font-medium text-white transition-colors'
    )
    expect(approve.textContent).toBe('Approve')
    unmount()
    render(<ConfirmPopover {...base} tone="decline" confirmLabel="Decline" />)
    const decline = screen.getByRole('button', { name: 'Confirm' })
    expect(decline.className).toBe(
      'rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600'
    )
    expect(decline.textContent).toBe('Decline')
  })

  it('confirm and cancel buttons call their handlers', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<ConfirmPopover {...base} onConfirm={onConfirm} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('focuses the confirm button on open', () => {
    render(<ConfirmPopover {...base} />)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Confirm' }))
  })

  it('traps Tab between cancel and confirm', () => {
    render(<ConfirmPopover {...base} />)
    const confirm = screen.getByRole('button', { name: 'Confirm' })
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(confirm)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(cancel)
  })

  it('outside mousedown cancels; inside does not', () => {
    const onCancel = vi.fn()
    render(<ConfirmPopover {...base} onCancel={onCancel} />)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('scroll outside cancels; scroll inside does not', () => {
    const onCancel = vi.fn()
    render(<ConfirmPopover {...base} onCancel={onCancel} />)
    fireEvent.scroll(screen.getByRole('dialog'))
    expect(onCancel).not.toHaveBeenCalled()
    fireEvent.scroll(document)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('restores focus to the previously focused element on close', () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const { rerender } = render(<ConfirmPopover {...base} />)
    rerender(<ConfirmPopover {...base} isOpen={false} />)
    expect(document.activeElement).toBe(trigger)
    document.body.removeChild(trigger)
  })

  it('Escape closes only the popover over a Modal, then the modal', () => {
    const onCloseModal = vi.fn()
    const onCancel = vi.fn()
    function Host() {
      const [confirming, setConfirming] = useState(false)
      return (
        <Modal isOpen onClose={onCloseModal} title="Camper requests">
          <button onClick={() => setConfirming(true)}>Open</button>
          {confirming && (
            <ConfirmPopover
              {...base}
              onCancel={() => {
                setConfirming(false)
                onCancel()
              }}
            />
          )}
        </Modal>
      )
    }
    render(<Host />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onCloseModal).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCloseModal).toHaveBeenCalledTimes(1)
  })

  it('does not act on Escape when a further overlay is on top; releases its token on unmount', () => {
    const onCancel = vi.fn()
    const onCloseNested = vi.fn()
    function Scene() {
      const [nested, setNested] = useState(false)
      return (
        <>
          <ConfirmPopover {...base} onCancel={onCancel} />
          <button onClick={() => setNested(true)}>Nest</button>
          <Modal isOpen={nested} onClose={onCloseNested} title="Nested">
            <p>Nested</p>
          </Modal>
        </>
      )
    }
    const { unmount } = render(<Scene />)
    fireEvent.click(screen.getByRole('button', { name: 'Nest' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCloseNested).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
    unmount()
    expect(hasOpenModal()).toBe(false)
  })

  it('flips above using its measured height', () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 150,
    })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    try {
      render(
        <ConfirmPopover {...base} anchorRect={{ top: 700, left: 300, width: 40, height: 40 }} />
      )
      expect(screen.getByRole('dialog').style.top).toBe('542px')
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
    }
  })

  it('has a registry entry', () => {
    expect(entries.some((e) => e.id === 'popover.confirm' && e.export === 'ConfirmPopover')).toBe(
      true
    )
  })
})

describe('ConfirmPopover with a list', () => {
  it('shows every item whole, in order, in a wider card', () => {
    const items = [
      'Session C (2027) loses its link.',
      'Session D (2027) goes on the 2027 price table.',
    ]
    render(<ConfirmPopover {...base} items={items} />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(items)
    expect(screen.getByRole('dialog').style.width).toBe('300px')
  })

  it('says what the list is between the message and the first item', () => {
    render(<ConfirmPopover {...base} items={['Session C.']} itemsLabel="This also changes:" />)
    expect(screen.getByRole('dialog', { name: 'Approve this request?' }).textContent).toBe(
      'Approve this request?This also changes:Session C.CancelApprove'
    )
  })

  it('is the same card without one', () => {
    render(<ConfirmPopover {...base} items={[]} itemsLabel="This also changes:" />)
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByText('This also changes:')).toBeNull()
    expect(screen.getByRole('dialog').style.width).toBe('220px')
  })

  it('breaks a long word that has no space in it', () => {
    const long = 'A'.repeat(90)
    render(<ConfirmPopover {...base} message={long} items={['B'.repeat(90)]} />)
    expect(screen.getByRole('list')).toHaveClass('[overflow-wrap:anywhere]')
    expect(screen.getByText(long)).toHaveClass('[overflow-wrap:anywhere]')
  })
})
