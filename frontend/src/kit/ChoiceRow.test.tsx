import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChoiceRow } from './ChoiceRow'

describe('ChoiceRow', () => {
  it('is a radio whose whole box picks it', () => {
    const onPick = vi.fn()
    render(
      <ChoiceRow
        name="season"
        title="2026"
        detail="The winter before."
        checked={false}
        onPick={onPick}
      />
    )
    fireEvent.click(screen.getByText('The winter before.'))
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('radio')).toHaveAttribute('name', 'season')
  })

  it('looks picked when it is, and tags what holds now', () => {
    const box = () => screen.getByRole('radio').closest('label')?.className
    const { rerender } = render(
      <ChoiceRow name="s" title="2026" detail="x" checked={false} onPick={vi.fn()} />
    )
    const rest = box()
    rerender(<ChoiceRow name="s" title="2026" detail="x" checked tag="now" onPick={vi.fn()} />)
    expect(box()).not.toBe(rest)
    expect(screen.getByRole('radio')).toBeChecked()
    expect(screen.getByText('now')).toBeInTheDocument()
  })
})
