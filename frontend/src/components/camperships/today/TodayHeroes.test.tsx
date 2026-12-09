import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { BUDGET, SOURCES, STAGES } from './todayFixtures'
import { DevelopmentHero, FinanceHero, RegistrarHero } from './TodayHeroes'

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const
const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('the Today heroes', () => {
  it('registrar hero: title, offer share, the stages on the bar and no +n pill (rulings 14, 17)', () => {
    wrap(<RegistrarHero stages={STAGES} view={VIEW} />)
    expect(screen.getByRole('heading', { name: 'The season so far' })).toBeInTheDocument()
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('of live requests have an offer90%')
    const keys = screen.getAllByTestId('hero-key').map((k) => k.textContent)
    expect(keys).toEqual([
      'Needs an offer 31',
      'Pending approval 6',
      'Waiting on the family 9',
      'On hold 6',
      'Accepted 318',
    ])
    expect(screen.queryByTitle('Posted this week')).toBeNull()
    expect(screen.getByText(/370 requests from 389 families/)).toBeInTheDocument()
  })

  it("registrar hero: the flags are amber chips with the strip's counts, each opening its list, zeros hidden", () => {
    wrap(<RegistrarHero stages={STAGES} view={VIEW} />)
    const chips = screen.getAllByTestId('hero-flag')
    expect(chips.map((c) => c.textContent)).toEqual([
      'Not reconciled 8',
      'Session unclear 2',
      'To reverse 1',
      'Cancelled: give a reason 3',
    ])
    expect(chips[0]).toHaveAttribute('href', '/aid/requests?view=not-reconciled&year=2027')
    expect(chips[3]).toHaveAttribute('href', '/aid/requests?view=cancel-reason&year=2027')
    expect(chips[0]?.querySelector('span')?.className).toMatch(/amber/)
    expect(screen.queryByText(/Duplicates/)).toBeNull()
  })

  it('registrar hero: each part opens its Requests view', () => {
    wrap(<RegistrarHero stages={STAGES} view={VIEW} />)
    const hrefs = screen.getAllByTestId('hero-seg').map((s) => s.getAttribute('href'))
    expect(hrefs).toContain('/aid/requests?view=waiting&year=2027')
    expect(hrefs).toContain('/aid/requests?view=needs-offer&year=2027')
    expect(hrefs).toContain('/aid/requests?view=pending-approval&year=2027')
    expect(hrefs).not.toContain('/aid/requests?view=not-reconciled&year=2027')
    expect(hrefs).toContain('/aid/requests?view=holds&year=2027')
    expect(hrefs.at(-1)).toBe('/aid/requests?year=2027')
  })

  it('registrar hero: no offer share with nothing live', () => {
    wrap(<RegistrarHero stages={{ ...STAGES, live: 0, offered: 0 }} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('of live requests have an offer—')
  })

  it('finance hero: remaining headline, the pool over, pool rows with Remaining chips', () => {
    wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent(
      'remaining after everything waiting is offered · TBM is $1,300 over$127k'
    )
    expect(screen.getByText('$1k over')).toBeInTheDocument()
    expect(screen.getByText('$87k remaining')).toBeInTheDocument()
  })

  it('finance hero: the over chip carries the exact dollars, and the pool rows open Rounds & budget', () => {
    wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    expect(screen.getByText('$1k over')).toHaveAttribute('title', '$1,300 over')
    const rows = screen.getAllByTestId('pool-row')
    expect(rows).toHaveLength(3)
    expect(within(rows[0]!).getByRole('link')).toHaveAttribute(
      'href',
      '/aid/season/rounds-budget?year=2027'
    )
  })

  it('finance hero: pool rows sit under a Pool · Allocated · Remaining header, with no rule between them (audit F2-F4)', () => {
    wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    const head = screen.getByTestId('pool-head')
    expect(head).toHaveTextContent('PoolAllocatedRemaining')
    const rows = screen.getAllByTestId('pool-row')
    expect(rows[0]).toHaveTextContent('$972,125')
    expect(rows[0]!.textContent).not.toMatch(/allocated/)
    expect(head.parentElement!.className).not.toMatch(/divide-y/)
  })

  it('finance hero: money on no pool is not a pool row; it is already in the hatch (ruling V3)', () => {
    const [first] = BUDGET.pools
    const noPool = {
      ...first!,
      pool: '',
      label: 'No pool',
      total: { ...first!.total, allocated: null, remaining: null },
    }
    wrap(<FinanceHero budget={{ ...BUDGET, pools: [...BUDGET.pools, noPool] }} view={VIEW} />)
    expect(screen.getAllByTestId('pool-row')).toHaveLength(3)
    expect(screen.queryByText('No pool')).toBeNull()
  })

  it('finance hero: a negative total flips to amber "over"', () => {
    const total = { ...BUDGET.total, total: { ...BUDGET.total.total, remaining: -5400 } }
    wrap(<FinanceHero budget={{ ...BUDGET, total }} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('over$5k')
  })

  it('finance hero: a pool with no allocation says so and draws no bar', () => {
    const [first, ...others] = BUDGET.pools
    const open = { ...first!, total: { ...first!.total, allocated: null, remaining: null } }
    wrap(<FinanceHero budget={{ ...BUDGET, pools: [open, ...others] }} view={VIEW} />)
    expect(screen.getByText('No allocation')).toBeInTheDocument()
  })

  it('development hero: two bars and a caption, no family words', () => {
    const { container } = wrap(
      <DevelopmentHero sources={SOURCES} helped={521} families={0} fold={null} view={VIEW} />
    )
    expect(screen.getByText(/Outside \$\d[\d,]*, by funder/)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/household|Johnson|Garcia/)
  })

  // CSTATE-CSS-X2 (owner 12-08, A): the headline counts campers helped, as mock today-v2 does, not awards.
  it('development hero: the campers-helped figure, the outside share and the funder bar that folds the tail', () => {
    wrap(<DevelopmentHero sources={SOURCES} helped={521} families={0} fold={null} view={VIEW} />)
    // outside 185,000 of 946,200 given = 20%
    expect(screen.getByTestId('hero-figure')).toHaveTextContent(
      '521helped · 521 campers · 20% of the money from outside funders'
    )
    expect(screen.getByText(/\$946,200 given so far in 2027/)).toBeInTheDocument()
    expect(screen.getByText('Outside $185,000, by funder')).toBeInTheDocument()
    const doors = screen.getAllByTestId('hero-seg').map((s) => s.getAttribute('href'))
    expect(doors.length).toBeGreaterThan(0)
    expect(doors.every((h) => h === '/aid/reports/development?year=2027')).toBe(true)
  })

  // Ruling #61 (coordinator 12-08): the folded key shows the server's distinct campers, never its funders' sum.
  it('development hero: the "others" key is the server fold with its campers helped counted once', () => {
    const fold = { names: ['Cedar Grove Society', 'Willow Bend Grant'], campers: 6, families: 0 }
    wrap(<DevelopmentHero sources={SOURCES} helped={521} families={0} fold={fold} view={VIEW} />)
    const keys = screen.getAllByTestId('hero-key').map((k) => k.textContent)
    expect(keys).toContainEqual(expect.stringMatching(/2 other funders \$10k · 6 campers/))
  })
})

describe('the development headline splits helped into campers and families (owner 12-09)', () => {
  it('reads "6 helped · 4 campers · 2 families", the figure being the whole', () => {
    wrap(<DevelopmentHero sources={SOURCES} helped={6} families={2} fold={null} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent(
      '6helped · 4 campers · 2 families · 20% of the money from outside funders'
    )
  })
  it('puts the number first, big, right before "helped" (coordinator 12-09)', () => {
    wrap(<DevelopmentHero sources={SOURCES} helped={7} families={1} fold={null} view={VIEW} />)
    const box = screen.getByTestId('hero-figure')
    expect(box.firstElementChild?.tagName).toBe('B')
    expect(box.firstElementChild).toHaveTextContent('7')
    expect(box.lastElementChild).toHaveTextContent(
      'helped · 6 campers · 1 family · 20% of the money from outside funders'
    )
  })
  it('drops a zero part and singularises one', () => {
    wrap(<DevelopmentHero sources={SOURCES} helped={4} families={0} fold={null} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('4helped · 4 campers · 20%')
    expect(screen.getByTestId('hero-figure')).not.toHaveTextContent('famil')
  })
  it('says nothing while the live column is missing', () => {
    wrap(<DevelopmentHero sources={SOURCES} helped={null} families={0} fold={null} view={VIEW} />)
    expect(screen.getByTestId('hero-figure')).toHaveTextContent('—helped')
  })
})

describe('the one reveal (spec §3)', () => {
  // The reveal is once per page load, held in the module: each case loads a fresh copy.
  async function fresh() {
    vi.resetModules()
    return import('./TodayHeroes')
  }

  it('plays on the finance hero on first load, and not on a second mount', async () => {
    const { FinanceHero } = await fresh()
    const first = wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    expect(first.container.querySelector('[data-reveal="true"]')).not.toBeNull()
    first.unmount()
    const again = wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    expect(again.container.querySelector('[data-reveal="true"]')).toBeNull()
  })

  it('plays on the development hero on first load', async () => {
    const { DevelopmentHero } = await fresh()
    const { container } = wrap(
      <DevelopmentHero sources={SOURCES} helped={521} families={0} fold={null} view={VIEW} />
    )
    expect(container.querySelector('[data-reveal="true"]')).not.toBeNull()
  })

  it('plays on the registrar hero on first load', async () => {
    const { RegistrarHero } = await fresh()
    const { container } = wrap(<RegistrarHero stages={STAGES} view={VIEW} />)
    expect(container.querySelector('[data-reveal="true"]')).not.toBeNull()
  })
})
