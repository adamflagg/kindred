import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import hotToast from 'react-hot-toast'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { KitToaster } from './Toaster'
import { showUndoToast } from './undoToast'

describe('showUndoToast', () => {
  // The library takes a dismissed toast off the page on a one-second timer that outlives its toaster, and undo toasts
  // share one id: on the real clock, the Undo one test pressed could take down a later test's toast.
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    act(() => {
      hotToast.remove()
    })
    vi.useRealTimers()
  })

  it('leaves one toast when shown twice: the newer replaces the older', async () => {
    render(<KitToaster />)
    act(() => {
      showUndoToast({ message: 'Linked Session A', onUndo: vi.fn() })
    })
    await screen.findByText('Linked Session A')
    act(() => {
      showUndoToast({ message: 'Linked Session B', onUndo: vi.fn() })
    })
    await screen.findByText('Linked Session B')
    expect(screen.queryByText('Linked Session A')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(1)
  })

  it('calls onUndo once for two fast clicks, and disables the button', async () => {
    const onUndo = vi.fn()
    render(<KitToaster />)
    act(() => {
      showUndoToast({ message: 'Linked Session A', onUndo })
    })
    const undo = await screen.findByRole('button', { name: 'Undo' })
    await userEvent.dblClick(undo)
    expect(onUndo).toHaveBeenCalledTimes(1)
    expect(undo).toBeDisabled()
  })

  it('gives a replacing toast a fresh, working Undo after the first was spent', async () => {
    const first = vi.fn()
    const second = vi.fn()
    render(<KitToaster />)
    act(() => {
      showUndoToast({ message: 'Linked Session A', onUndo: first })
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    act(() => {
      showUndoToast({ message: 'Linked Session B', onUndo: second })
    })
    await screen.findByText('Linked Session B')
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo).toBeEnabled()
    await userEvent.click(undo)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('takes the toast down once Undo is clicked', async () => {
    render(<KitToaster />)
    act(() => {
      // Never expires by itself, so only Undo can take it down.
      showUndoToast({ message: 'Linked Session A', onUndo: vi.fn(), ms: Infinity })
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    // Well past the library's removal delay. A waitFor here gave up after one second, the same as that delay.
    act(() => {
      vi.advanceTimersByTime(10_000)
    })
    expect(screen.queryByText('Linked Session A')).toBeNull()
  })
})
