import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CompareBasisLine } from './CompareBasisLine'

const basis = {
  label: 'vs final' as const,
  text: "Compared with 2026's final numbers.",
  notes: [],
  waitlistComparable: true,
}
const NONE = 'No comparison: 2027 has no registration dates set.'

describe('CompareBasisLine', () => {
  it('renders nothing when there is neither a basis nor an unavailable line', () => {
    const { container } = render(
      <CompareBasisLine year={2027} basis={null} unavailableLine={null} />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('puts the no-comparison sentence in the same paragraph as the basis, not a second line', () => {
    const { container } = render(
      <CompareBasisLine year={2027} basis={basis} unavailableLine={NONE} />
    )
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(screen.getByText(NONE).closest('p')).toBe(screen.getByText('vs final').closest('p'))
  })

  it('renders the no-comparison sentence alone as one paragraph', () => {
    const { container } = render(
      <CompareBasisLine year={2027} basis={null} unavailableLine={NONE} />
    )
    expect(container.querySelectorAll('p')).toHaveLength(1)
    expect(screen.getByText(NONE)).toBeInTheDocument()
  })

  it('carries how many wait for approval in the same line', () => {
    const { container } = render(
      <CompareBasisLine year={2027} basis={basis} unavailableLine={null} waiting={140} />
    )
    expect(container.querySelector('p')).toHaveTextContent(
      "Compared with 2026's final numbers. 140 waiting for approval, so this will rise"
    )
  })

  it('never pulls itself up over the cards below with a negative margin', () => {
    const { container } = render(
      <CompareBasisLine year={2027} basis={basis} unavailableLine={null} />
    )
    expect(container.querySelector('p')?.className).not.toMatch(/-m[bt]-/)
  })

  it('names what was added in on its own line, with no hover needed', () => {
    render(
      <CompareBasisLine
        year={2027}
        basis={basis}
        unavailableLine={null}
        compareYear={2026}
        addedIn={[
          {
            cmId: 2,
            name: 'Session 2',
            added: [
              { name: 'Session 2a', prior: 14 },
              { name: 'Starter Camp 2', prior: 1010 },
            ],
          },
        ]}
      />
    )
    expect(screen.getByText(/^To compare fairly,/).textContent).toBe(
      'To compare fairly, 2026’s Session 2 also counts Session 2a (14) and Starter Camp 2 (1,010). They ran during the same dates and aren’t offered in 2027.'
    )
  })

  it('says nothing of it when nothing was added in', () => {
    const { container } = render(
      <CompareBasisLine
        year={2027}
        basis={basis}
        unavailableLine={null}
        addedIn={[]}
        compareYear={2026}
      />
    )
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })
})
