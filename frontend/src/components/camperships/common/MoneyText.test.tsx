import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ReversedAmount } from './MoneyText'

describe('ReversedAmount (D74: one row, struck through)', () => {
  it('strikes the amount and says when it was reversed', () => {
    render(<ReversedAmount value={1500} reversedOn="2027-06-03" />)
    expect(screen.getByText('$1,500').tagName).toBe('S')
    expect(screen.getByText('reversed Jun 3')).toBeInTheDocument()
  })
})
