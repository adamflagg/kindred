import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SwapDialog, type SwapDialogProps } from './SwapDialog'

const CHOICES = [
  { id: 'a', name: 'Cabin 8', headcount: '10 campers' },
  { id: 'b', name: 'Cabin 9', headcount: 'empty' },
]

function show(overrides: Partial<SwapDialogProps> = {}) {
  const onCancel = vi.fn()
  const onConfirm = vi.fn()
  render(
    <SwapDialog
      sourceName="Cabin 7"
      choices={CHOICES}
      emptyText="Nowhere to swap with"
      onCancel={onCancel}
      onConfirm={onConfirm}
      {...overrides}
    />
  )
  return { onCancel, onConfirm }
}

describe('SwapDialog', () => {
  it('names the source and lists each choice with its headcount, in the order given', () => {
    show()
    expect(screen.getByRole('dialog', { name: 'Swap Cabin 7 with…' })).toBeInTheDocument()
    expect(screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual([
      'Cabin 8· 10 campers',
      'Cabin 9· empty',
    ])
  })

  it('heads each run of choices with its group, when the board names one', () => {
    show({
      choices: [
        { id: 'a', name: 'Cabin 8', headcount: 'empty', group: 'Hillside' },
        { id: 'b', name: 'Cabin 9', headcount: 'empty', group: 'Hillside' },
        { id: 'c', name: 'Room 1', headcount: 'empty', group: 'Lakeside' },
      ],
    })
    expect(screen.getByRole('radiogroup')).toHaveTextContent(
      /^Hillside.*Cabin 8.*Cabin 9.*Lakeside.*Room 1/
    )
    expect(screen.getAllByText('Hillside')).toHaveLength(1)
  })

  it('confirms the picked id, and nothing before a pick', () => {
    const { onConfirm } = show()
    const confirm = screen.getByRole('button', { name: 'Confirm swap' })
    expect(confirm).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: /Cabin 9/ }))
    fireEvent.click(confirm)
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('forgets a pick that has left the list', () => {
    const { rerender } = render(
      <SwapDialog
        sourceName="Cabin 7"
        choices={CHOICES}
        emptyText="-"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('radio', { name: /Cabin 9/ }))
    rerender(
      <SwapDialog
        sourceName="Cabin 7"
        choices={CHOICES.slice(0, 1)}
        emptyText="-"
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Confirm swap' })).toBeDisabled()
  })

  it.each(['Cancel', 'Close'])('%s closes without confirming', (name) => {
    const { onCancel, onConfirm } = show()
    fireEvent.click(screen.getByRole('button', { name }))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('says so when there is nothing to swap with', () => {
    show({ choices: [] })
    expect(screen.getByText('Nowhere to swap with')).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('scrolls the list, not the dialog, only when told it is long', () => {
    show({ long: true })
    expect(screen.getByRole('radiogroup')).toHaveClass('overflow-y-auto')
  })
})
