import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CompareBasisLine } from './CompareBasisLine'

const basis = {
  label: 'vs final' as const,
  text: "Compared with 2026's final numbers.",
  notes: [],
  pending: false,
  waitlistComparable: true,
}
const NONE = 'No comparison: 2027 has no registration dates set.'

describe('CompareBasisLine', () => {
  it('renders nothing when there is neither a basis nor an unavailable line', () => {
    const { container } = render(<CompareBasisLine basis={null} unavailableLine={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('puts the no-comparison sentence in the same paragraph as the basis, not a second line', () => {
    const { container } = render(<CompareBasisLine basis={basis} unavailableLine={NONE} />)
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(screen.getByText(NONE).closest('p')).toBe(screen.getByText('vs final').closest('p'))
  })

  it('renders the no-comparison sentence alone as one paragraph', () => {
    const { container } = render(<CompareBasisLine basis={null} unavailableLine={NONE} />)
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(screen.getByText(NONE)).toBeInTheDocument()
  })

  it('never pulls itself up over the cards below with a negative margin', () => {
    const { container } = render(<CompareBasisLine basis={basis} unavailableLine={null} />)
    expect(container.querySelector('p')?.className).not.toMatch(/-m[bt]-/)
  })
})
