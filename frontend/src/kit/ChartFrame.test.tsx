import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ChartEmpty, ChartFrame } from './ChartFrame'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

describe('ChartFrame body', () => {
  it('block is card-lodge p-4 and appends className', () => {
    const { container } = render(<ChartFrame className="h-full">x</ChartFrame>)
    expect(root(container).className).toBe('card-lodge p-4 h-full')
  })

  it('block with no className keeps today trailing space', () => {
    const { container } = render(<ChartFrame>x</ChartFrame>)
    expect(root(container).getAttribute('class')).toBe('card-lodge p-4 ')
  })

  it('column is a flex column with px-4 pt-4 pb-4', () => {
    const { container } = render(<ChartFrame body="column">x</ChartFrame>)
    expect(root(container).getAttribute('class')).toBe('card-lodge flex flex-col px-4 pt-4 pb-4 ')
  })

  it('flat is the bordered rounded frame and ignores className', () => {
    const { container } = render(
      <ChartFrame body="flat" className="ignored">
        x
      </ChartFrame>
    )
    expect(root(container).className).toBe('border-border bg-card rounded-lg border p-4')
  })

  it('passes tour to data-tour', () => {
    const { container } = render(<ChartFrame tour="velocity-chart">x</ChartFrame>)
    expect(root(container).getAttribute('data-tour')).toBe('velocity-chart')
    const none = render(<ChartFrame>x</ChartFrame>)
    expect(root(none.container).hasAttribute('data-tour')).toBe(false)
  })
})

describe('ChartFrame head', () => {
  it('stack: h3 with mb-4, nothing without a title', () => {
    const { container, rerender } = render(<ChartFrame title="Grades">x</ChartFrame>)
    expect(container.querySelector('h3')?.className).toBe(
      'text-foreground mb-4 text-base font-semibold'
    )
    rerender(<ChartFrame>x</ChartFrame>)
    expect(container.querySelector('h3')).toBeNull()
  })

  it('tight: h3 with mb-2', () => {
    const { container } = render(
      <ChartFrame head="tight" title="Grades">
        x
      </ChartFrame>
    )
    expect(container.querySelector('h3')?.className).toBe(
      'text-foreground mb-2 text-base font-semibold'
    )
  })

  it('split renders the row for a right-only frame without an h3', () => {
    const { container } = render(
      <ChartFrame head="split" right={<span>r</span>}>
        x
      </ChartFrame>
    )
    expect(container.querySelector('h3')).toBeNull()
    expect(root(container).firstElementChild?.className).toBe(
      'mb-2 flex items-center justify-between gap-2'
    )
  })

  it('split with a title renders h3 then right', () => {
    const { container } = render(
      <ChartFrame head="split" title="T" right={<span>r</span>}>
        x
      </ChartFrame>
    )
    expect(container.querySelector('h3')?.className).toBe('text-foreground text-base font-semibold')
    expect(container.querySelector('h3 + span')?.textContent).toBe('r')
  })

  it('split renders nothing for neither title nor right', () => {
    const { container } = render(<ChartFrame head="split">x</ChartFrame>)
    expect(root(container).children).toHaveLength(0)
    expect(root(container).textContent).toBe('x')
  })

  it('baseline wraps right in span.ml-auto, and is a plain tight h3 without right', () => {
    const { container, rerender } = render(
      <ChartFrame head="baseline" title="T" right={<b>2026</b>}>
        x
      </ChartFrame>
    )
    expect(root(container).firstElementChild?.className).toBe('mb-2 flex items-baseline gap-3')
    expect(container.querySelector('span.ml-auto')?.textContent).toBe('2026')
    rerender(
      <ChartFrame head="baseline" title="T">
        x
      </ChartFrame>
    )
    expect(container.querySelector('h3')?.className).toBe(
      'text-foreground mb-2 text-base font-semibold'
    )
    expect(container.querySelector('.ml-auto')).toBeNull()
  })

  it('pace: row mb-3.5 flex items-baseline gap-3 with right unwrapped', () => {
    const { container } = render(
      <ChartFrame head="pace" title="T" right={<span className="ml-auto">r</span>}>
        x
      </ChartFrame>
    )
    expect(root(container).firstElementChild?.className).toBe('mb-3.5 flex items-baseline gap-3')
    expect(container.querySelector('h3')?.className).toBe('text-foreground text-base font-semibold')
    expect(container.querySelectorAll('.ml-auto')).toHaveLength(1)
  })

  it('small: 14px h3 with mb-3', () => {
    const { container } = render(
      <ChartFrame body="flat" head="small" title="T">
        x
      </ChartFrame>
    )
    expect(container.querySelector('h3')?.className).toBe(
      'text-foreground mb-3 text-sm font-semibold'
    )
  })
})

describe('ChartEmpty', () => {
  it('uses h-[200px] unless a height is given', () => {
    const { container } = render(<ChartEmpty>No data</ChartEmpty>)
    expect(root(container).className).toBe(
      'text-muted-foreground flex h-[200px] items-center justify-center'
    )
    expect(root(container).hasAttribute('style')).toBe(false)
  })

  it('takes an inline height otherwise', () => {
    const { container } = render(<ChartEmpty height={120}>No data</ChartEmpty>)
    expect(root(container).className).toBe('text-muted-foreground flex items-center justify-center')
    expect(root(container).style.height).toBe('120px')
  })
})
