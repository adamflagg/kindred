import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { MINUS } from './money'
import { Money, MoneyCompact, ReversedAmount } from './MoneyText'

describe('Money', () => {
  it('sets figures in tabular numerals', () => {
    render(<Money value={1800} />)
    expect(screen.getByText('$1,800')).toHaveClass('tabular-nums')
  })

  it('inks a negative red, and only a negative', () => {
    render(
      <>
        <Money value={-1200} />
        <Money value={0} />
      </>
    )
    expect(screen.getByText(`${MINUS}$1,200`)).toHaveClass('text-red-700')
    expect(screen.getByText('$0')).not.toHaveClass('text-red-700')
  })

  it('rounds to the whole dollar, and `exact` keeps the cents (Money, Grants, postings)', () => {
    render(
      <>
        <Money value={864.72} />
        <Money exact value={-864.72} />
        <Money value={-0.28} />
      </>
    )
    expect(screen.getByText('$865')).toBeInTheDocument()
    expect(screen.getByText(`${MINUS}$864.72`)).toHaveClass('text-red-700')
    expect(screen.getByText('$0')).not.toHaveClass('text-red-700')
  })

  it('shows "—" for nothing there', () => {
    render(<Money value={null} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})

describe('MoneyCompact', () => {
  it('reads thousands as k and inks a negative red', () => {
    render(
      <>
        <MoneyCompact value={153400} />
        <MoneyCompact value={-1200} />
      </>
    )
    expect(screen.getByText('$153k')).toBeInTheDocument()
    expect(screen.getByText(`${MINUS}$1k`)).toHaveClass('text-red-700')
  })
})

describe('a pool tone (spec §8.3, D74 amended)', () => {
  it('reads a negative pool figure in amber, never red', () => {
    render(<Money value={-1017} tone="pool" />)
    const figure = screen.getByText(`${MINUS}$1,017`)
    expect(figure).toHaveClass('text-amber-700')
    expect(figure).not.toHaveClass('text-red-700')
  })

  it('leaves every other negative red', () => {
    render(<Money value={-8366} />)
    expect(screen.getByText(`${MINUS}$8,366`)).toHaveClass('text-red-700')
  })
})

describe('ReversedAmount (D74: one row, struck through)', () => {
  it('strikes the amount and says when it was reversed', () => {
    render(<ReversedAmount value={1500} reversedOn="2027-06-03" />)
    expect(screen.getByText('$1,500').tagName).toBe('S')
    expect(screen.getByText('reversed Jun 3')).toBeInTheDocument()
  })

  it("keeps the cents: it is a posting as CampMinder's ledger has it", () => {
    render(<ReversedAmount value={864.72} reversedOn="2027-06-03" />)
    expect(screen.getByText('$864.72').tagName).toBe('S')
  })
})
