import { render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'

import { Card, type CardPad, type CardSurface } from './CardSurface'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

const SURFACES: readonly (readonly [CardSurface, string])[] = [
  ['lodge', 'card-lodge'],
  ['flat', 'border-border bg-card rounded-xl border'],
  ['flat-bare', 'bg-card rounded-xl border'],
  ['kit', 'bg-card border-border shadow-lodge-sm rounded-xl border'],
  ['panel', 'bg-card border-border rounded-2xl border shadow-sm'],
  ['panel-white', 'dark:bg-card border-border rounded-2xl border bg-white shadow-sm'],
  [
    'stone',
    'dark:bg-card dark:border-border rounded-2xl border border-stone-200 bg-white shadow-sm',
  ],
  [
    'stone-xl',
    'dark:bg-card rounded-xl border border-stone-200 bg-white shadow-sm dark:border-stone-700',
  ],
  ['household', 'bg-card border-border rounded-xl border px-3 py-2.5 text-[13px] leading-normal'],
  [
    'sandbox',
    'bg-card border-border shadow-lodge-sm rounded-[10px] border px-3 pt-[7px] pb-2.5 text-[13.5px] leading-normal',
  ],
]

const PADS: readonly (readonly [CardPad, string])[] = [
  ['2', 'p-2'],
  ['3', 'p-3'],
  ['3-4', 'p-3 sm:p-4'],
  ['4', 'p-4'],
  ['4-5', 'p-4 sm:p-5'],
  ['4-6', 'p-4 sm:p-6'],
  ['5-6', 'p-5 lg:p-6'],
  ['6', 'p-6'],
  ['8-10', 'p-8 sm:p-10'],
]

describe('Card', () => {
  it.each(SURFACES)('surface %s draws its class string', (surface, classes) => {
    const { container } = render(<Card surface={surface}>x</Card>)
    expect(root(container).getAttribute('class')).toBe(classes)
  })

  it.each(PADS)('pad %s draws its padding', (pad, classes) => {
    const { container } = render(<Card pad={pad}>x</Card>)
    expect(root(container).getAttribute('class')).toBe(`card-lodge ${classes}`)
  })

  it('tint adds its classes, rose with the important borders', () => {
    const parchment = render(<Card tint="parchment">x</Card>)
    expect(root(parchment.container).getAttribute('class')).toBe(
      'card-lodge bg-parchment-100/30 dark:bg-bark-900/20'
    )
    const strong = render(<Card tint="parchment-strong">x</Card>)
    expect(root(strong.container).getAttribute('class')).toBe(
      'card-lodge bg-parchment-100/50 dark:bg-bark-900/30'
    )
    const rose = render(<Card tint="rose">x</Card>)
    expect(root(rose.container).getAttribute('class')).toBe(
      'card-lodge !border-rose-200 bg-rose-50 dark:!border-rose-800 dark:bg-rose-950/30'
    )
  })

  it('glow adds glow-card and data-glow-card=""', () => {
    const { container } = render(<Card glow>x</Card>)
    expect(root(container).getAttribute('class')).toBe('card-lodge glow-card')
    expect(root(container).getAttribute('data-glow-card')).toBe('')
  })

  it('appends className last', () => {
    const { container } = render(
      <Card pad="4" className="overflow-hidden">
        x
      </Card>
    )
    expect(root(container).getAttribute('class')).toBe('card-lodge p-4 overflow-hidden')
  })

  it('as section renders a section, as article an article', () => {
    expect(root(render(<Card as="section">x</Card>).container).tagName).toBe('SECTION')
    expect(root(render(<Card as="article">x</Card>).container).tagName).toBe('ARTICLE')
    expect(root(render(<Card>x</Card>).container).tagName).toBe('DIV')
  })

  it('forwards ref, style, testId and tour', () => {
    const ref = createRef<HTMLElement>()
    const { container } = render(
      <Card ref={ref} style={{ opacity: 0.5 }} testId="the-card" tour="the-tour">
        x
      </Card>
    )
    expect(ref.current).toBe(root(container))
    expect(root(container).style.opacity).toBe('0.5')
    expect(root(container).getAttribute('data-testid')).toBe('the-card')
    expect(root(container).getAttribute('data-tour')).toBe('the-tour')
  })

  it('spreads data attributes verbatim', () => {
    const { container } = render(<Card data={{ 'data-card': 'sandbox-income' }}>x</Card>)
    expect(root(container).getAttribute('data-card')).toBe('sandbox-income')
  })

  it('adds no attributes it was not given', () => {
    const { container } = render(<Card>x</Card>)
    expect([...root(container).attributes].map((a) => a.name)).toEqual(['class'])
  })
})
