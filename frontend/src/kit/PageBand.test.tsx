import { render, screen } from '@testing-library/react'
import { Tent } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { entries } from './registry/chrome'
import { BackBand, BandLink, BandStat, BandText, PageBand, PageBandFrame } from './PageBand'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))
const expectIcon = (el: Element, expected: string) => {
  for (const c of set(expected)) expect(classSet(el).has(c), c).toBe(true)
}

describe('PageBand (page-head capture)', () => {
  it('lander with stats: gradient sm:py-5, p-1.5 sm:p-2 tile, justify row, stats column', () => {
    const { container } = render(
      <PageBand variant="lander" icon={Tent} title="Sessions" subtitle="2026" stats={<i>s</i>} />
    )
    const outer = container.firstElementChild!
    expectIcon(
      outer,
      'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4 sm:px-6 sm:py-5'
    )
    const row = outer.firstElementChild!
    expectClasses(row, 'flex items-center justify-between gap-4')
    expect(row.children).toHaveLength(2)
    const left = row.children[0]!
    expectClasses(left, 'flex items-center gap-2.5 sm:gap-3')
    expectClasses(left.children[0]!, 'rounded-lg bg-white/10 p-1.5 sm:p-2')
    expectIcon(left.children[0]!.firstElementChild!, 'h-5 w-5 text-amber-400 sm:h-6 sm:w-6')
    expectClasses(
      screen.getByRole('heading'),
      'font-display text-lg font-bold text-white sm:text-xl'
    )
    expectClasses(screen.getByText('2026'), 'text-forest-200 text-xs sm:text-sm')
    expectClasses(row.children[1]!, 'flex items-center gap-4 sm:gap-6')
  })

  it("lander without stats: no justify row, the left group is the band's only child", () => {
    const { container } = render(<PageBand variant="lander" icon={Tent} title="Management" />)
    const outer = container.firstElementChild!
    expect(outer.children).toHaveLength(1)
    expectClasses(outer.firstElementChild!, 'flex items-center gap-2.5 sm:gap-3')
    expect(container.querySelector('p')).toBeNull()
  })

  it('aid: sm:py-4, 38px centred tile, flex-wrap h1 holding titleAside, justify row even with no stats', () => {
    const { container } = render(
      <PageBand variant="aid" icon={Tent} title="Today" titleAside={<b>pill</b>} />
    )
    const outer = container.firstElementChild!
    expectClasses(
      outer,
      'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4 sm:px-6 sm:py-4'
    )
    const row = outer.firstElementChild!
    expectClasses(row, 'flex items-center justify-between gap-4')
    expect(row.children).toHaveLength(1)
    expectClasses(
      row.firstElementChild!.children[0]!,
      'flex items-center justify-center rounded-lg bg-white/10 p-1.5 sm:size-[38px] sm:p-0'
    )
    const h1 = screen.getByRole('heading')
    expectClasses(
      h1,
      'font-display flex flex-wrap items-center gap-2 text-lg font-bold text-white sm:text-xl'
    )
    expect(h1.lastElementChild!.textContent).toBe('pill')
  })

  it('aid: no <p> when subtitle is undefined; note renders after the subtitle', () => {
    const { container, rerender } = render(<PageBand variant="aid" icon={Tent} title="T" />)
    expect(container.querySelector('p')).toBeNull()
    rerender(
      <PageBand variant="aid" icon={Tent} title="T" subtitle="sub" note={<em>retired</em>} />
    )
    const text = container.querySelector('h1')!.parentElement!
    expect([...text.children].map((c) => c.tagName)).toEqual(['H1', 'P', 'EM'])
  })

  it('bar: one flex-wrap row, mr-auto left group, text-xl h1 and text-sm subtitle, stats rendered bare', () => {
    const { container } = render(
      <PageBand
        variant="bar"
        icon={Tent}
        title="System Access"
        subtitle="who"
        stats={<i>tabs</i>}
      />
    )
    const outer = container.firstElementChild!
    expectIcon(
      outer,
      'from-forest-700 to-forest-800 flex flex-wrap items-center gap-3 rounded-xl bg-gradient-to-r py-3 pr-3.5 pl-4.5'
    )
    expect(outer.children).toHaveLength(2)
    expectClasses(outer.children[0]!, 'mr-auto flex items-center gap-3')
    expectClasses(outer.children[0]!.children[0]!, 'rounded-lg bg-white/10 p-1.5')
    expectIcon(outer.children[0]!.children[0]!.firstElementChild!, 'h-5 w-5 text-amber-400')
    expectClasses(screen.getByRole('heading'), 'font-display text-xl font-bold text-white')
    expectClasses(screen.getByText('who'), 'text-forest-200 text-sm')
    expect(outer.children[1]!.tagName).toBe('I')
  })

  it('PageBandFrame: px-6 py-5 gradient around its children', () => {
    const { container } = render(
      <PageBandFrame>
        <span>row</span>
      </PageBandFrame>
    )
    expectClasses(
      container.firstElementChild!,
      'from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-6 py-5'
    )
    expect(screen.getByText('row')).toBeTruthy()
  })

  it('BandStat: white/amber value classes; tiny-label vs xs-label label classes', () => {
    const { container, rerender } = render(
      <BandStat variant="tiny-label" tone="white" value={12} label="campers" />
    )
    const root = container.firstElementChild!
    expectIcon(root, 'text-right')
    expectIcon(
      root.children[0]!,
      'font-display text-xl font-bold text-white tabular-nums sm:text-2xl'
    )
    expectClasses(root.children[1]!, 'text-forest-300 text-[10px] sm:text-xs')
    rerender(<BandStat variant="xs-label" tone="amber" value={3} label="cabin" />)
    const next = container.firstElementChild!
    expectClasses(
      next.children[0]!,
      'font-display text-xl font-bold text-amber-400 tabular-nums sm:text-2xl'
    )
    expectClasses(next.children[1]!, 'text-forest-300 text-xs')
  })

  it('BandLink: forest-200 text-sm whitespace-nowrap hover:underline Link with title', () => {
    render(
      <MemoryRouter>
        <BandLink to="/x" title="Go there">
          Intake
        </BandLink>
      </MemoryRouter>
    )
    const a = screen.getByRole('link')
    expectClasses(a, 'text-forest-200 text-sm whitespace-nowrap hover:underline')
    expect(a.getAttribute('title')).toBe('Go there')
    expect(a.getAttribute('href')).toBe('/x')
  })

  it('BandText: text-forest-200 text-right text-xs sm:text-sm', () => {
    const { container } = render(<BandText>words</BandText>)
    expectClasses(container.firstElementChild!, 'text-forest-200 text-right text-xs sm:text-sm')
  })

  it('BackBand: header root classes, back Link classes, amber h-6 w-6 icon in the h1, text-white/60 subtitle, right slot last', () => {
    const { container } = render(
      <MemoryRouter>
        <BackBand backTo="/back" icon={Tent} title="Compare" subtitle="sub" right={<i>r</i>} />
      </MemoryRouter>
    )
    const header = container.firstElementChild!
    expect(header.tagName).toBe('HEADER')
    expectClasses(
      header,
      'bg-forest-800 dark:bg-forest-900 shadow-lodge-lg sticky top-0 z-20 mx-4 mt-4 rounded-2xl text-white'
    )
    const row = header.firstElementChild!.firstElementChild!
    expectClasses(row, 'flex items-center justify-between gap-4')
    expect(row.lastElementChild!.tagName).toBe('I')
    const link = screen.getByRole('link')
    expectClasses(link, 'btn-ghost rounded-xl p-2 text-white/70 hover:bg-white/10 hover:text-white')
    expectIcon(link.firstElementChild!, 'h-5 w-5')
    const h1 = screen.getByRole('heading')
    expectClasses(h1, 'font-display flex items-center gap-3 text-xl font-bold')
    expectIcon(h1.firstElementChild!, 'h-6 w-6 text-amber-400')
    expectClasses(screen.getByText('sub'), 'text-sm text-white/60')
  })
})

describe('chrome registry (PageBand)', () => {
  it('every chrome export from PageBand.tsx has a registry entry with family page-head', () => {
    const exported = ['PageBand', 'PageBandFrame', 'BandStat', 'BandLink', 'BandText', 'BackBand']
    for (const name of exported) {
      const found = entries.filter((e) => e.export === name)
      expect(found.length, name).toBeGreaterThan(0)
      for (const e of found) expect(e.family).toBe('page-head')
    }
  })
})
