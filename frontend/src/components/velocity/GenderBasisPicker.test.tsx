import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { GenderBasisPicker } from './GenderBasisPicker'

describe('GenderBasisPicker (#2898 owner answer #78)', () => {
  it('switches to Gender identity', () => {
    const onChange = vi.fn()
    render(<GenderBasisPicker value="field" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Gender identity' }))
    expect(onChange).toHaveBeenCalledWith('identity')
  })

  // Unlike the Requests Round filter it is styled on, the picker never clears: one value, always.
  it('keeps the lit option when it is clicked again', () => {
    const onChange = vi.fn()
    render(<GenderBasisPicker value="field" onChange={onChange} />)
    const lit = screen.getByRole('button', { name: 'Gender field' })
    fireEvent.click(lit)
    expect(onChange).not.toHaveBeenCalled()
    expect(lit).toHaveAttribute('aria-pressed', 'true')
  })
})
