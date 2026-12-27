import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CountBar, type CountBarPart } from './CountBar'

const PARTS: readonly CountBarPart[] = [
  { key: 'done', count: 1293, label: 'matched', tone: 'done' },
  { key: 'ask', count: 0, label: 'have a suggestion', tone: 'ask' },
  { key: 'open', count: 2, label: 'have none', tone: 'open' },
]

describe('CountBar', () => {
  it('draws each part as wide as its count, and nothing for a part of 0', () => {
    render(<CountBar parts={PARTS} />)
    const drawn = screen.getAllByTestId('count-bar-part')
    expect(drawn.map((part) => part.style.flexGrow)).toEqual(['1293', '2'])
  })

  it('keeps a part with only a few in it wide enough to see', () => {
    render(<CountBar parts={PARTS} />)
    for (const part of screen.getAllByTestId('count-bar-part')) {
      expect(part).toHaveClass('min-w-1.5')
    }
  })

  it('says every count in words, a 0 too, in the order given', () => {
    render(<CountBar parts={PARTS} />)
    expect(screen.getAllByTestId('count-bar-key').map((key) => key.textContent)).toEqual([
      '1,293 matched',
      '0 have a suggestion',
      '2 have none',
    ])
  })

  it('gives a key the colour of its part', () => {
    const { container } = render(<CountBar parts={PARTS} />)
    expect(container.querySelectorAll('.bg-forest-500')).toHaveLength(2)
    expect(container.querySelectorAll('.bg-amber-400')).toHaveLength(1)
    expect(container.querySelectorAll('.bg-red-400')).toHaveLength(2)
  })

  it('puts the aside after the keys', () => {
    render(<CountBar parts={PARTS} aside={<span>3 not on the map yet</span>} />)
    const last = screen.getAllByTestId('count-bar-key').at(-1)
    expect(last?.nextElementSibling).toHaveTextContent('3 not on the map yet')
  })

  it('draws nothing at all when there is nothing to count', () => {
    const { container } = render(
      <CountBar parts={PARTS.map((part) => ({ ...part, count: 0 }))} aside={<span>none</span>} />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
