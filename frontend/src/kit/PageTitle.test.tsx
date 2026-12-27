import { render, screen } from '@testing-library/react'
import { Bug, Globe, User } from 'lucide-react'
import { describe, expect, it } from 'vitest'

import { entries } from './registry/chrome'
import { PageTitle, TitleTrees } from './PageTitle'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))
const expectIcon = (el: Element, expected: string) => {
  for (const c of set(expected)) expect(classSet(el).has(c), c).toBe(true)
}

describe('PageTitle (page-head capture)', () => {
  it('debug: amber gradient tile, text-forest-900 h-7 w-7 icon, flex-1 body, action after the body', () => {
    const { container } = render(
      <PageTitle
        variant="debug"
        icon={Bug}
        title="Solver Debug"
        subtitle="Runs"
        action={<button>Go</button>}
      />
    )
    const root = container.firstElementChild!
    expectClasses(root, 'flex items-center gap-4')
    expect(root.hasAttribute('data-tour')).toBe(false)
    expectClasses(
      root.children[0]!,
      'shadow-lodge flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-amber-500 ring-4 shadow-amber-500/25 ring-amber-100 dark:ring-amber-900/30'
    )
    expectIcon(root.children[0]!.firstElementChild!, 'text-forest-900 h-7 w-7')
    expectClasses(root.children[1]!, 'flex-1')
    expectClasses(
      screen.getByRole('heading', { level: 1 }),
      'font-display text-foreground text-2xl font-bold'
    )
    expectClasses(screen.getByText('Runs'), 'text-muted-foreground mt-1 text-sm')
    expect(root.children[2]).toBe(screen.getByRole('button'))
  })

  it('debug raised adds relative; tour sets data-tour', () => {
    const { container } = render(
      <PageTitle
        variant="debug"
        icon={Bug}
        title="Prompt Editor"
        subtitle="Edit"
        raised
        tour="debug-header"
      />
    )
    const root = container.firstElementChild!
    expectClasses(root, 'relative flex items-center gap-4')
    expect(root.getAttribute('data-tour')).toBe('debug-header')
    expect(root.children).toHaveLength(2)
  })

  it('metrics: mb-4 print:hidden root, text-xl h1, mt-0.5 text-sm p carrying subtitleTestId', () => {
    const { container } = render(
      <PageTitle variant="metrics" title="Registration" subtitle="2026" subtitleTestId="scope" />
    )
    expectClasses(container.firstElementChild!, 'mb-4 print:hidden')
    expectClasses(screen.getByRole('heading'), 'text-foreground text-xl font-bold')
    const p = screen.getByTestId('scope')
    expectClasses(p, 'text-muted-foreground mt-0.5 text-sm')
    expect(p.textContent).toBe('2026')
  })

  it('geo: one line, inline text-primary h-6 w-6 icon, text-2xl h1, no line under it', () => {
    const { container } = render(<PageTitle variant="geo" icon={Globe} title="Where from" />)
    expectClasses(container.firstElementChild!, 'flex flex-wrap items-center gap-x-6 gap-y-2')
    const h1 = screen.getByRole('heading')
    expectClasses(h1, 'text-foreground flex items-center gap-2 text-2xl font-bold')
    expectIcon(h1.firstElementChild!, 'text-primary h-6 w-6')
    expect(container.firstElementChild!.children).toHaveLength(1)
  })

  it('geo: its controls sit at the right end of the title’s line', () => {
    render(<PageTitle variant="geo" icon={Globe} title="Where from" action={<b>Layers</b>} />)
    expectClasses(screen.getByText('Layers').parentElement!, 'ml-auto')
  })

  it('account: card-lodge mb-6 p-4 sm:p-6, font-display sm:text-3xl h1, mt-2 p', () => {
    const { container } = render(
      <PageTitle variant="account" icon={User} title="My Account" subtitle="Profile" />
    )
    expectClasses(container.firstElementChild!, 'card-lodge mb-6 p-4 sm:p-6')
    const h1 = screen.getByRole('heading')
    expectClasses(h1, 'font-display flex items-center gap-3 text-2xl font-bold sm:text-3xl')
    expectIcon(h1.firstElementChild!, 'text-primary h-6 w-6 sm:h-7 sm:w-7')
    expectClasses(screen.getByText('Profile'), 'text-muted-foreground mt-2')
  })

  it('TitleTrees: absolute -top-4 right-8 decoration with an h-24 w-24 Trees icon', () => {
    const { container } = render(<TitleTrees />)
    const root = container.firstElementChild!
    expectClasses(
      root,
      'text-forest-200/30 dark:text-forest-800/20 pointer-events-none absolute -top-4 right-8'
    )
    const svg = root.firstElementChild!
    expectIcon(svg, 'h-24 w-24')
    expect(svg.getAttribute('stroke-width')).toBe('1')
  })

  it('every chrome export from PageTitle.tsx has a registry entry with family page-head', () => {
    for (const [exp, n] of [
      ['PageTitle', 4],
      ['TitleTrees', 1],
    ] as const) {
      const found = entries.filter((e) => e.export === exp)
      expect(found.length, exp).toBe(n)
      for (const e of found) expect(e.family).toBe('page-head')
    }
  })
})
