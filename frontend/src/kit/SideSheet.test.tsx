import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SideSheet, SideSheetTitle } from './SideSheet'

describe('SideSheet', () => {
  it('open renders the scrim, positioner and panel classes', () => {
    render(
      <SideSheet open onClose={() => {}}>
        <p>Emma Johnson</p>
      </SideSheet>
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toBe('relative z-50')
    const scrim = dialog.firstElementChild as HTMLElement
    expect(scrim.className).toBe('fixed inset-0 bg-black/30')
    expect(scrim.getAttribute('aria-hidden')).toBe('true')
    const positioner = scrim.nextElementSibling as HTMLElement
    expect(positioner.className).toBe('fixed inset-y-0 right-0 flex max-w-full pl-10')
    expect((positioner.firstElementChild as HTMLElement).className).toBe(
      'bg-card flex w-screen max-w-md flex-col gap-4 overflow-y-auto p-6 shadow-xl'
    )
  })

  it('closed renders nothing', () => {
    const { container } = render(
      <SideSheet open={false} onClose={() => {}}>
        x
      </SideSheet>
    )
    expect(container.innerHTML).toBe('')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('SideSheetTitle carries font-display text-lg font-bold', () => {
    render(
      <SideSheet open onClose={() => {}}>
        <SideSheetTitle>Areas</SideSheetTitle>
      </SideSheet>
    )
    expect(screen.getByText('Areas').className).toBe('font-display text-lg font-bold')
    expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBe(
      screen.getByText('Areas').id
    )
  })

  it('Escape calls onClose', () => {
    const onClose = vi.fn()
    render(
      <SideSheet open onClose={onClose}>
        x
      </SideSheet>
    )
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
