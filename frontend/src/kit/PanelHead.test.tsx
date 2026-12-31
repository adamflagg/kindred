import { fireEvent, render, screen } from '@testing-library/react'
import { Home } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { entries } from './registry/chrome'
import {
  ModalHead,
  PanelFact,
  PanelFactStrip,
  PanelFoot,
  PanelHeadFrame,
  PanelFacts,
  PanelHeadSubject,
  UnitHead,
} from './PanelHead'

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

  it('PanelHeadSubject: the letter tile, the name, its facts with dots between, and the X', () => {
    const onClose = vi.fn()
    const { container } = render(
      <PanelHeadSubject
        letter="J"
        name="The Johnson Family"
        facts={['2 adults', '1 child']}
        onClose={onClose}
      />
    )
    expect(container.firstElementChild).toHaveClass('from-forest-700', 'bg-gradient-to-br')
    // A household has no gender to colour the tile by.
    expect(screen.getByText('J').parentElement).toHaveClass('bg-forest-400', 'dark:bg-forest-500')
    expect(screen.getByRole('heading', { level: 2, name: 'The Johnson Family' })).toHaveClass(
      'text-xl'
    )
    expect(screen.getByText('2 adults').parentElement).toHaveTextContent(/^2 adults•1 child$/)
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    [['', '2 adults', '1 child'], '2 adults•1 child'],
    [['2 adults', '', '1 child'], '2 adults•1 child'],
    [['2 adults', ' ', '1 child', ''], '2 adults•1 child'],
    [['2 adults', '', ''], '2 adults'],
    [['', ''], ''],
  ])('PanelFacts: a blank fact brings no dot (%o)', (facts, want) => {
    const { container } = render(<PanelFacts facts={facts} />)
    expect(container.textContent).toBe(want)
  })

  it('PanelHeadSubject: takes its own tile colour, a badge and lines under the facts', () => {
    render(
      <PanelHeadSubject
        letter="E"
        tileToneClass="bg-pink-500"
        name="Emma Johnson"
        badge={<i>badge</i>}
        facts={[]}
        onClose={vi.fn()}
      >
        <p>line</p>
      </PanelHeadSubject>
    )
    expect(screen.getByText('E').parentElement).toHaveClass('bg-pink-500')
    expect(screen.getByText('E').parentElement).not.toHaveClass('bg-forest-400')
    expect(screen.getByRole('heading', { level: 2 }).nextElementSibling).toBe(
      screen.getByText('badge')
    )
    expect(screen.getByText('line')).toBeInTheDocument()
  })

  it('PanelFactStrip and PanelFact: one dark strip, amber for what staff should notice', () => {
    render(
      <PanelFactStrip testId="strip">
        <PanelFact icon={Home}>Cabin 1</PanelFact>
        <PanelFact icon={Home} amber>
          No cabin yet
        </PanelFact>
        <PanelFact icon={Home} hidden>
          2 adult weekends
        </PanelFact>
      </PanelFactStrip>
    )
    expectClasses(
      screen.getByTestId('strip'),
      'bg-forest-900 border-forest-600/20 border-b px-4 py-3'
    )
    const [plain, amber, hidden] = [...screen.getByTestId('strip').firstElementChild!.children]
    expectClasses(plain!, 'flex items-center gap-1.5 text-forest-100')
    expectClasses(amber!, 'flex items-center gap-1.5 text-amber-300')
    expect(amber!.querySelector('svg')).not.toHaveClass('text-forest-300')
    // Keeps its place and shows nothing.
    expect(hidden).toHaveClass('invisible')
  })

  it('PanelFoot: what the panel offers, then Close', () => {
    const onClose = vi.fn()
    const { container } = render(
      <PanelFoot onClose={onClose}>
        <a href="#x">Full Details</a>
      </PanelFoot>
    )
    const foot = container.firstElementChild!
    expectClasses(foot, 'border-border bg-card space-y-2 border-t p-4')
    expect([...foot.children].map((el) => el.textContent)).toEqual(['Full Details', 'Close'])
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('is registered', () => {
    for (const e of [
      'PanelHeadFrame',
      'PanelHeadSubject',
      'PanelFacts',
      'PanelFactStrip',
      'PanelFact',
      'PanelFoot',
      'ModalHead',
      'UnitHead',
    ]) {
      expect(
        entries.some((x) => x.export === e),
        e
      ).toBe(true)
    }
  })
})
