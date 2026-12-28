/**
 * Cut (design-language §13; kit .cf-cut / CF.cut): text that may be cut by its column truncates with
 * an ellipsis and always carries a native title with the full words.
 */
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Cut } from './Cut'

describe('Cut', () => {
  it('truncates on one line and titles itself with its own words', () => {
    render(<Cut text="Iris Brennan-Alvarez & Sam Brennan-Alvarez" />)
    const cut = screen.getByText('Iris Brennan-Alvarez & Sam Brennan-Alvarez')
    expect(cut).toHaveClass('truncate', 'max-w-full')
    expect(cut).toHaveAttribute('title', 'Iris Brennan-Alvarez & Sam Brennan-Alvarez')
  })

  it('takes a fuller title when the visible words are a short form', () => {
    render(<Cut text="FC2" title="Family Camp 2" />)
    expect(screen.getByText('FC2')).toHaveAttribute('title', 'Family Camp 2')
  })

  it('leaves the title to the box around it when told null', () => {
    const { container } = render(<Cut text="Downstairs A" title={null} />)
    expect(container.firstElementChild).not.toHaveAttribute('title')
  })

  describe('keepLast: names that differ only in their last letter or number', () => {
    const cutForm = (container: HTMLElement) => container.querySelector('[data-cut-head]')

    it.each([
      ['Maple Downstairs B', 'Maple Downstairs', '… B'],
      ['Birch Hollow 12', 'Birch Hollow', '… 12'],
      ['Willow É', 'Willow', '… É'],
      ['Birch Hollow 5a', 'Birch Hollow', '… 5a'],
      ['Birch Hollow 12B', 'Birch Hollow', '… 12B'],
    ])('cuts %s before its last word', (text, head, tail) => {
      const { container } = render(<Cut text={text} keepLast />)
      expect(cutForm(container)).toHaveAttribute('data-cut-head', head)
      expect(cutForm(container)).toHaveAttribute('data-cut-tail', tail)
      // The cut form is drawn, not written: the name stands in the page once, whole.
      expect(container).toHaveTextContent(new RegExp(`^${text}$`))
      expect(container.firstElementChild).toHaveAttribute('title', text)
    })

    it.each([
      'Maple Upstairs',
      "Cook's Cottage",
      'Willow (Creek)',
      'Birch 5ab',
      'Birch a5',
      'B',
      '12',
      '5a',
      '',
    ])('cuts %s at its end, as without keepLast', (text) => {
      const plain = render(<Cut text={text} />).container.innerHTML
      expect(render(<Cut text={text} keepLast />).container.innerHTML).toBe(plain)
    })

    it('changes nothing unless it is asked for', () => {
      const { container } = render(<Cut text="Maple Downstairs B" />)
      expect(cutForm(container)).toBeNull()
    })
  })
})
