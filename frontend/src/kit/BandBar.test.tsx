import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { BandBar } from './BandBar'

const pieces = () => screen.queryAllByTestId('band-bar-part')
const figure = (key: string) =>
  screen.getAllByTestId('band-bar-figure').find((el) => el.dataset['key'] === key) as HTMLElement

describe('BandBar (kit round 4, 5g: "Draw it")', () => {
  it('draws each part as wide as its amount, and never thinner than 6px', () => {
    render(
      <BandBar
        parts={[
          { key: 'aid', size: 7990, tone: 'aid' },
          { key: 'family', size: 10, tone: 'family' },
        ]}
        figures={[]}
      />
    )
    expect(pieces().map((p) => [p.dataset['key'], p.style.flexGrow])).toEqual([
      ['aid', '7990'],
      ['family', '10'],
    ])
    for (const piece of pieces()) expect(piece).toHaveClass('min-w-1.5')
  })

  it('draws no piece for a part of nothing', () => {
    render(
      <BandBar
        parts={[
          { key: 'aid', size: 100, tone: 'aid' },
          { key: 'grants', size: 0, tone: 'grants' },
        ]}
        figures={[]}
      />
    )
    expect(pieces().map((p) => p.dataset['key'])).toEqual(['aid'])
    expect(screen.getByTestId('band-bar')).toBeInTheDocument()
  })

  it('keeps an open part visible when nothing is left for it, since it still waits', () => {
    render(
      <BandBar
        parts={[
          { key: 'aid', size: 100, tone: 'aid' },
          { key: 'family', size: 0, tone: 'open' },
        ]}
        figures={[]}
      />
    )
    expect(pieces().map((p) => p.dataset['key'])).toEqual(['aid', 'family'])
    expect(pieces()[1]).toHaveClass('border-dashed')
  })

  it('fills the done part of a piece, up to all of it', () => {
    const { rerender } = render(
      <BandBar parts={[{ key: 'aid', size: 200, done: 50, tone: 'aid' }]} figures={[]} />
    )
    expect(screen.getByTestId('band-bar-done').style.width).toBe('25%')
    rerender(<BandBar parts={[{ key: 'aid', size: 200, done: 300, tone: 'aid' }]} figures={[]} />)
    expect(screen.getByTestId('band-bar-done').style.width).toBe('100%')
    rerender(<BandBar parts={[{ key: 'aid', size: 200, done: 0, tone: 'aid' }]} figures={[]} />)
    expect(screen.queryByTestId('band-bar-done')).toBeNull()
  })

  it('draws no bar when there is nothing to size, only the figures', () => {
    render(
      <BandBar
        parts={[{ key: 'aid', size: 0, tone: 'aid' }]}
        figures={[{ key: 'aid', tone: 'aid', value: '—', label: 'aid' }]}
      />
    )
    expect(screen.queryByTestId('band-bar')).toBeNull()
    expect(figure('aid')).toHaveTextContent('— aid')
  })

  it('says every figure under the bar, with the colour of its part, and the whole at the right end', () => {
    render(
      <BandBar
        parts={[]}
        figures={[
          { key: 'family', tone: 'family', value: '$624', label: "family's share", answer: true },
          { key: 'cost', value: '$4,800', label: 'cost', end: true },
        ]}
      />
    )
    expect(figure('family')).toHaveTextContent("$624 family's share")
    expect(within(figure('family')).getByText('$624')).toHaveClass('text-amber-300', 'text-xl')
    expect(within(figure('family')).getByTestId('band-bar-swatch')).toHaveClass('bg-amber-300')
    expect(figure('cost')).toHaveClass('ml-auto')
    expect(within(figure('cost')).getByText('$4,800')).toHaveClass('text-white')
    expect(within(figure('cost')).queryByTestId('band-bar-swatch')).toBeNull()
  })

  it('gives each note its own line under the figures', () => {
    render(<BandBar parts={[]} figures={[]} notes={['one', 'two']} />)
    expect(screen.getByText('one').tagName).toBe('P')
    expect(screen.getByText('two').tagName).toBe('P')
  })
})
