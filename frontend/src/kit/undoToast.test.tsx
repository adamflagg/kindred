import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import hotToast from 'react-hot-toast'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { KitToaster } from './Toaster'
import { showUndoToast } from './undoToast'

describe('showUndoToast', () => {
  afterEach(() => {
    act(() => {
      hotToast.remove()
    })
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
})
