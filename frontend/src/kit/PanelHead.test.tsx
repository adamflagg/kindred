import { render } from '@testing-library/react'
import { Home } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { entries } from './registry/chrome'
import { ModalHead, PanelHeadFrame, UnitHead } from './PanelHead'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))

describe('PanelHead (page-head capture of the forest drawer and modal heads)', () => {
  it('PanelHeadFrame embedded: gradient frame with p-4 straight on it', () => {
    const { container } = render(
      <PanelHeadFrame variant="embedded">
        <span>x</span>
      </PanelHeadFrame>
    )
    const root = container.firstElementChild!
    expectClasses(
      root,
      'from-forest-700 via-forest-800 to-forest-900 flex-shrink-0 bg-gradient-to-br p-4 text-white'
    )
    expect(root.firstElementChild!.tagName).toBe('SPAN')
  })

  it('PanelHeadFrame slide-in: gradient frame without padding, p-5 inner', () => {
    const { container } = render(
      <PanelHeadFrame variant="slide-in">
        <span>x</span>
      </PanelHeadFrame>
    )
    const root = container.firstElementChild!
    expectClasses(
      root,
      'from-forest-700 via-forest-800 to-forest-900 flex-shrink-0 bg-gradient-to-br text-white'
    )
    expectClasses(root.firstElementChild!, 'p-5')
    expect(root.firstElementChild!.firstElementChild!.tagName).toBe('SPAN')
  })

  it('ModalHead: p-4 pr-12 gradient, bold lg truncated h2 with the id, xs forest-100 subtitle', () => {
    const { container } = render(<ModalHead titleId="t1" title="The Fern Family" subtitle="2025" />)
    const root = container.firstElementChild!
    expectClasses(
      root,
      'from-forest-700 via-forest-800 to-forest-900 bg-gradient-to-br p-4 pr-12 text-white'
    )
    const h2 = root.querySelector('h2')!
    expect(h2.id).toBe('t1')
    expectClasses(h2, 'truncate text-lg font-bold')
    expectClasses(root.querySelector('p')!, 'text-forest-100 mt-0.5 text-xs')
  })

  it('UnitHead: lander-gradient head, glyph chip, display title with the id, forest-200 subtitle', () => {
    const { container } = render(
      <UnitHead icon={Home} titleId="t2" title="Add a unit" subtitle="A room" />
    )
    const root = container.firstElementChild!
    expectClasses(root, 'from-forest-700 to-forest-800 bg-gradient-to-r px-6 py-5 pr-14')
    const h2 = root.querySelector('h2')!
    expect(h2.id).toBe('t2')
    expectClasses(h2, 'font-display text-xl font-bold text-white')
    expectClasses(root.querySelector('p')!, 'text-forest-200 text-sm')
    expectClasses(root.querySelector('svg')!.parentElement!, 'rounded-lg bg-white/10 p-2')
  })

  it('is registered', () => {
    for (const e of ['PanelHeadFrame', 'ModalHead', 'UnitHead']) {
      expect(
        entries.some((x) => x.export === e),
        e
      ).toBe(true)
    }
  })
})
