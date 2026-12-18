import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { BINDING_TEXT } from '../../../kit/kitStyles'
import type { ReceiptLabelOut } from '../../../types/api-generated'
import { TRACE_CAPPED_BY_ASK } from '../fixtures/aidFixtures'
import { ReceiptLabelLine, ReceiptSentence } from './ReceiptSentence'

describe('ReceiptSentence', () => {
  it('draws the receipt sentence, its figures bold and tabular and the binding words amber', () => {
    const { container } = render(<ReceiptSentence trace={TRACE_CAPPED_BY_ASK} />)
    const paragraph = container.querySelector('p')
    expect(paragraph).not.toBeNull()
    expect(paragraph).toHaveClass('text-sm')
    const bound = container.querySelector(`span.${BINDING_TEXT.split(' ')[0]}`)
    expect(bound?.className).toBe(BINDING_TEXT)
    const figures = [...container.querySelectorAll('b')]
    expect(figures.length).toBeGreaterThan(0)
    expect(figures.some((b) => b.className === 'tabular-nums')).toBe(true)
  })

  it('defaults to text-sm and takes a class', () => {
    const { container } = render(
      <ReceiptSentence trace={TRACE_CAPPED_BY_ASK} className="text-xs" />
    )
    expect(container.querySelector('p')).toHaveClass('text-xs')
    expect(container.querySelector('p')).not.toHaveClass('text-sm')
  })
})

describe('ReceiptLabelLine', () => {
  it("links its rules words to the rules at the view's as-of", () => {
    const label: ReceiptLabelOut = {
      kind: 'live',
      season: 2027,
      rules_version: 3,
    } as ReceiptLabelOut
    render(
      <MemoryRouter>
        <ReceiptLabelLine label={label} />
      </MemoryRouter>
    )
    const link = screen.getByRole('link', { name: 'rules 2027 v3' })
    expect(link).toHaveAttribute('href', expect.stringContaining('version=3'))
  })
})
