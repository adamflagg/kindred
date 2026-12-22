import { act, render, screen, waitFor } from '@testing-library/react'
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
      showUndoToast({ message: 'Linked Session A', onUndo: vi.fn() })
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByText('Linked Session A')).toBeNull())
  })
})
