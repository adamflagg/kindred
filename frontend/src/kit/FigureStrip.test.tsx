import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FigureStrip, StripFigure } from './FigureStrip'

describe('FigureStrip', () => {
  const show = () =>
    render(
      <FigureStrip testId="strip">
        <StripFigure value="200/220" note="91%" label="Requests satisfied" />
        <StripFigure value={3} label="Campers moved" />
      </FigureStrip>
    )

  it('puts each figure over its words, with a small note beside the figure', () => {
    show()
    expect([...screen.getByTestId('strip').children].map((c) => c.textContent)).toEqual([
      '200/220 91%Requests satisfied',
      '3Campers moved',
    ])
  })

  it('is one row that runs edge to edge, with no box round a figure', () => {
    show()
    const strip = screen.getByTestId('strip')
    expect(strip).toHaveClass('flex', 'justify-between', 'border-y')
    expect(strip).not.toHaveClass('flex-wrap')
    for (const el of [strip, ...strip.children])
      expect(el.className).not.toMatch(/(^| )(rounded|shadow|card-)/)
  })

  it('keeps a figure and its words on their own lines', () => {
    show()
    expect(screen.getByText('200/220').parentElement).toHaveClass('whitespace-nowrap')
    expect(screen.getByText('Campers moved')).toHaveClass('whitespace-nowrap')
  })
})
