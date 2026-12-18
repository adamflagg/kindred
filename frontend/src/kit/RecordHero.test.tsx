import { render, screen } from '@testing-library/react'
import { Home } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { entries } from './registry/chrome'
import { RecordCardHead, RecordHero, RecordHeroFact, RecordHeroLine } from './RecordHero'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))
const expectIcon = (el: Element, expected: string) => {
  for (const c of set(expected)) expect(classSet(el).has(c), c).toBe(true)
}
const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('RecordHero (page-head capture)', () => {
  it('RecordHero: hero root, back row with ArrowLeft link, body row, h1 then titleAside in the name row, children after the name row, action column, facts bar', () => {
    const { container } = wrap(
      <RecordHero
        back={{ to: '/campers', label: 'Back to All Campers' }}
        avatar={<span data-testid="av">A</span>}
        title="Ada Fern"
        titleAside={<span data-testid="aside">Enrolled</span>}
        action={<button>Open</button>}
        facts={<span>fact</span>}
      >
        <p data-testid="line">line</p>
      </RecordHero>
    )
    const root = container.firstElementChild!
    expectClasses(
      root,
      'from-forest-700 via-forest-800 to-forest-900 shadow-lodge-lg overflow-hidden rounded-2xl bg-gradient-to-br'
    )
    const [backRow, body, facts] = Array.from(root.children)
    expectClasses(backRow!, 'px-6 pt-5')
    const link = backRow!.firstElementChild!
    expect(link.getAttribute('href')).toBe('/campers')
    expectClasses(
      link,
      'text-forest-200 inline-flex items-center gap-1.5 text-sm font-medium transition-colors hover:text-white'
    )
    expectIcon(link.firstElementChild!, 'h-4 w-4')
    expect(link.textContent).toBe('Back to All Campers')
    expectClasses(body!, 'px-6 pt-4 pb-6')
    const row = body!.firstElementChild!
    expectClasses(row, 'flex flex-col gap-5 sm:flex-row sm:items-center')
    const [avatar, main, action] = Array.from(row.children)
    expect(avatar).toBe(screen.getByTestId('av'))
    expectClasses(main!, 'min-w-0 flex-1')
    const nameRow = main!.firstElementChild!
    expectClasses(nameRow, 'flex flex-wrap items-center gap-3')
    expectClasses(
      screen.getByRole('heading', { level: 1 }),
      'font-display text-2xl font-bold tracking-tight text-white sm:text-3xl lg:text-4xl'
    )
    expect(nameRow.children[1]).toBe(screen.getByTestId('aside'))
    expect(main!.children[1]).toBe(screen.getByTestId('line'))
    expectClasses(action!, 'flex-shrink-0')
    expectClasses(
      facts!,
      'bg-forest-900/50 border-forest-600/30 border-t px-6 py-4 backdrop-blur-sm'
    )
    expectClasses(facts!.firstElementChild!, 'flex flex-wrap items-center gap-x-6 gap-y-2')
  })

  it('RecordHeroLine alias and info classes', () => {
    wrap(
      <>
        <RecordHeroLine variant="alias">Goes by Fern</RecordHeroLine>
        <RecordHeroLine variant="info">Details</RecordHeroLine>
      </>
    )
    expectClasses(screen.getByText('Goes by Fern'), 'text-forest-200 mt-0.5 text-lg')
    expectClasses(screen.getByText('Details'), 'text-forest-100 mt-2 text-base sm:text-lg')
    expect(screen.getByText('Details').tagName).toBe('P')
  })

  it('RecordHeroFact: icon optional; span.text-sm without to, Link with hover:text-white with to', () => {
    const { container } = wrap(
      <>
        <RecordHeroFact icon={Home}>Pine Cabin</RecordHeroFact>
        <RecordHeroFact icon={Home} to="/board">
          Oak Cabin
        </RecordHeroFact>
        <RecordHeroFact to="/trip">Quest trip</RecordHeroFact>
      </>
    )
    const [plain, linked, noIcon] = Array.from(container.children)
    expectClasses(plain!, 'text-forest-100 flex items-center gap-2')
    expectIcon(plain!.children[0]!, 'text-forest-300 h-4 w-4')
    expect(plain!.children[1]!.tagName).toBe('SPAN')
    expectClasses(plain!.children[1]!, 'text-sm')
    expectClasses(linked!.children[1]!, 'text-sm transition-colors hover:text-white')
    expect(linked!.children[1]!.getAttribute('href')).toBe('/board')
    expect(noIcon!.children).toHaveLength(1)
  })

  it('RecordCardHead: light card, back Link, h1, text-lg p, children after the p', () => {
    const { container } = wrap(
      <RecordCardHead
        back={{ to: '/campers', label: '← Back to All Campers' }}
        title="Person #1"
        subtitle="Person ID: 1"
      >
        <div data-testid="extra" />
      </RecordCardHead>
    )
    const root = container.firstElementChild!
    expectClasses(root, 'dark:bg-card border-border rounded-2xl border bg-white p-6 shadow-sm')
    const row = root.firstElementChild!
    expectClasses(row, 'flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between')
    const col = row.firstElementChild!
    expect(col.tagName).toBe('DIV')
    expectClasses(
      col.children[0]!,
      'text-muted-foreground hover:text-primary mb-2 inline-block text-sm font-medium'
    )
    expectClasses(col.children[1]!, 'text-foreground text-2xl font-bold tracking-tight sm:text-3xl')
    expectClasses(col.children[2]!, 'text-muted-foreground mt-2 text-lg')
    expect(col.children[3]).toBe(screen.getByTestId('extra'))
  })

  it('every record export from RecordHero.tsx has a registry entry with family page-head', () => {
    for (const name of ['RecordHero', 'RecordHeroLine', 'RecordHeroFact', 'RecordCardHead']) {
      const found = entries.filter((e) => e.export === name)
      expect(found.length, name).toBeGreaterThan(0)
      for (const e of found) expect(e.family).toBe('page-head')
    }
  })
})
