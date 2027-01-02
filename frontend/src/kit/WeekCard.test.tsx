import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WeekCard, type FeedMark, type WeekFeedItem } from './WeekCard'

// Kit tests import no module: the feed item and the mark map are test-local.
type TestItem = WeekFeedItem & {
  readonly kind: 'posted' | 'accepted' | 'approved' | 'grant' | 'overdue' | 'funder' | 'section'
  readonly href_kind?: string
}
const MARKS: Record<TestItem['kind'], FeedMark> = {
  posted: { glyph: '✓', tone: 'up' },
  accepted: { glyph: '↩', tone: 'up' },
  approved: { glyph: '✓', tone: 'up' },
  grant: { glyph: '＋', tone: 'info' },
  overdue: { glyph: '!', tone: 'warn' },
  funder: { glyph: '✎', tone: 'up' },
  section: { glyph: '✎', tone: 'up' },
}
const markOf = (i: TestItem): FeedMark => MARKS[i.kind]

const FIGURES = [
  { key: 'posted', label: 'Offers posted', value: 14, previous: 9, unit: 'count' },
  { key: 'avg', label: 'Avg award', value: 2080, previous: 2140, unit: 'dollars' },
  { key: 'big', label: 'Posted dollars', value: 52000, previous: 50000, unit: 'dollars' },
  { key: 'same', label: 'Refused', value: 3, previous: 3, unit: 'count' },
] as const

function renderCard(feed: readonly TestItem[], hrefOf: (f: TestItem) => string | null) {
  return render(
    <MemoryRouter>
      <WeekCard markOf={markOf} weekOf="2031-04-14" figures={FIGURES} feed={feed} hrefOf={hrefOf} />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // Thursday 2031-04-17 noon, camp time.
  vi.setSystemTime(new Date('2031-04-17T19:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('WeekCard', () => {
  it('is the page box, so it matches Committed by week beside it (#3596)', () => {
    const { container } = renderCard([], () => null)
    expect(container.querySelector('section')).toHaveClass('card-box')
  })

  it('draws the figures with their change against last week, up in forest and down in amber', () => {
    renderCard([], () => null)
    expect(screen.getByText('Mon Apr 14 – today')).toBeInTheDocument()
    expect(screen.getByText('▲ 5').className).toMatch(/forest/)
    expect(screen.getByText('▼ $60').className).toMatch(/amber/)
    // formatMoneyFigure: exact under $10,000, formatMoneyCompact from there up (controller ruling).
    expect(screen.getByText('$2,080')).toBeInTheDocument()
    expect(screen.getByText('$52k')).toBeInTheDocument()
    expect(screen.getByText('▲ $2,000')).toBeInTheDocument()
  })

  it("gives a figure the server's native title, where it sends one", () => {
    render(
      <MemoryRouter>
        <WeekCard
          markOf={markOf}
          weekOf="2031-04-14"
          figures={[
            {
              key: 'awards',
              label: 'Awards',
              value: 4,
              previous: 2,
              unit: 'count',
              title: 'Camp offers posted plus outside grants recorded',
            },
          ]}
          feed={[]}
          hrefOf={() => null}
        />
      </MemoryRouter>
    )
    expect(screen.getByText('Awards').closest('[title]')).toHaveAttribute(
      'title',
      'Camp offers posted plus outside grants recorded'
    )
  })

  it('shows no change when a figure did not move', () => {
    renderCard([], () => null)
    expect(screen.getByText('Refused').parentElement?.textContent).not.toMatch(/[▲▼]/)
  })

  it('lists the feed with a glyph per kind, the clock for today and the weekday before', () => {
    renderCard(
      [
        { kind: 'posted', at: '2031-04-17T17:14:00Z', words: 'Offer posted for the Rivera family' },
        { kind: 'overdue', at: '2031-04-15T17:14:00Z', words: 'An approval is overdue' },
      ],
      () => null
    )
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('✓')
    expect(rows[0]).toHaveTextContent('10:14 AM')
    expect(rows[1]).toHaveTextContent('!')
    expect(rows[1]).toHaveTextContent('Tue')
    expect(screen.getByText('An approval is overdue')).toHaveAttribute(
      'title',
      'An approval is overdue'
    )
  })

  it('reads "Today" for an item with a day and no hour, and still the time for one at midnight', () => {
    const midnight = '2031-04-17T07:00:00Z' // 00:00 camp time, today
    renderCard(
      [
        { kind: 'overdue', at: midnight, day_only: true, words: 'Rivera waiting 14+ days' },
        { kind: 'accepted', at: midnight, day_only: false, words: 'Johnson accepted' },
        { kind: 'overdue', at: '2031-04-15T07:00:00Z', day_only: true, words: 'Garcia waiting' },
      ],
      () => null
    )
    const times = screen.getAllByRole('listitem').map((row) => row.lastElementChild?.textContent)
    expect(times).toEqual(['Today', '12:00 AM', 'Tue'])
  })

  it('links only the name an item marks, in bold, and leaves the rest of its words plain (audit R23)', () => {
    renderCard(
      [
        {
          kind: 'posted',
          at: '2031-04-17T17:14:00Z',
          words: 'Liam & Olivia Becker · R1 posted · $1,850',
          name: 'Liam & Olivia Becker',
          href_kind: 'household',
        },
        { kind: 'grant', at: '2031-04-17T16:14:00Z', words: 'Regional Fund grant · $800 posted' },
      ],
      (f) => (f.href_kind === 'household' ? '/aid/households/1000002' : null)
    )
    const link = screen.getByRole('link', { name: 'Liam & Olivia Becker' })
    expect(link).toHaveAttribute('href', '/aid/households/1000002')
    expect(link.className).toMatch(/font-semibold/)
    expect(link.className).toMatch(/text-foreground/)
    const [first, second] = screen.getAllByRole('listitem')
    expect(first).toHaveTextContent('Liam & Olivia Becker · R1 posted · $1,850')
    expect(within(second!).queryByRole('link')).toBeNull()
  })

  it('puts the change beside the figure, not under it (audit R20)', () => {
    renderCard([], () => null)
    const change = screen.getByText('▲ 5')
    expect(change.parentElement).toHaveTextContent(/^14▲ 5$/)
  })

  it('shows no change against a week with nothing in it (audit F20)', () => {
    render(
      <MemoryRouter>
        <WeekCard
          markOf={markOf}
          weekOf="2031-04-14"
          figures={[
            { key: 'posted', label: 'Offers posted', value: 54, previous: 0, unit: 'count' },
          ]}
          feed={[]}
          hrefOf={() => null}
        />
      </MemoryRouter>
    )
    expect(screen.getByText('Offers posted').parentElement?.textContent).not.toMatch(/[▲▼]/)
  })

  it("shows a figure's note beside it in place of a change (audit F19: You approved's requests)", () => {
    render(
      <MemoryRouter>
        <WeekCard
          markOf={markOf}
          weekOf="2031-04-14"
          figures={[
            {
              key: 'approved',
              label: 'You approved',
              value: 9200,
              previous: 4000,
              unit: 'dollars',
              note: '4 req',
            },
          ]}
          feed={[]}
          hrefOf={() => null}
        />
      </MemoryRouter>
    )
    expect(screen.getByText('4 req')).toBeInTheDocument()
    expect(screen.getByText('You approved').parentElement?.textContent).not.toMatch(/[▲▼]/)
  })

  it('draws a rules-section edit with the pencil (spec §8.1)', () => {
    renderCard(
      [{ kind: 'section', at: '2031-04-17T17:14:00Z', words: 'Dates section approved' }],
      () => null
    )
    expect(screen.getByRole('listitem')).toHaveTextContent('✎')
  })

  it("sets feed rows in the kit's card text, with the mock's row height (audit N3)", () => {
    renderCard([{ kind: 'posted', at: '2031-04-17T17:14:00Z', words: 'Item' }], () => null)
    const row = screen.getByRole('listitem')
    // 13.5px (KIT_BODY's size) on 17px lines plus 4px padding a side: about 25px a row, as the mock's 12.5/17 is.
    expect(row.className).toMatch(/text-\[13\.5px\]/)
    expect(row.className).toMatch(/leading-\[17px\]/)
    expect(row.className).toMatch(/\bpy-1\b/)
    // The glyph and the words inherit the row's type, never body 16px/24px.
    for (const span of row.querySelectorAll('span')) {
      expect(span.className).not.toMatch(/leading-normal|text-base/)
    }
  })

  it('says "Nothing yet this week" in one muted line when the week has no item (ruling W6)', () => {
    renderCard([], () => null)
    const empty = screen.getByText('Nothing yet this week')
    expect(empty.className).toMatch(/text-muted-foreground/)
    expect(screen.queryAllByRole('listitem')).toHaveLength(0)
  })

  it('shows at most the latest six feed items', () => {
    const feed = Array.from({ length: 9 }, (_, n) => ({
      kind: 'posted' as const,
      at: '2031-04-17T17:14:00Z',
      words: `Item ${String(n)}`,
    }))
    renderCard(feed, () => null)
    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    expect(screen.queryByText('Item 6')).toBeNull()
  })

  it('R20: a blank figure reads "—" with its title, and no change', () => {
    render(
      <MemoryRouter>
        <WeekCard
          markOf={markOf}
          weekOf="2031-04-14"
          figures={[
            {
              key: 'posted_cm',
              label: 'Posted in CM',
              value: 0,
              previous: 5000,
              unit: 'dollars',
              title: "This season's posts have no post dates",
              blank: true,
            },
          ]}
          feed={[]}
          hrefOf={() => null}
        />
      </MemoryRouter>
    )
    const label = screen.getByText('Posted in CM')
    expect(label.parentElement?.textContent).toBe('Posted in CM—')
    expect(label.closest('[title]')).toHaveAttribute(
      'title',
      "This season's posts have no post dates"
    )
  })

  it('inks a warn mark with POOL_NEGATIVE_INK and an info mark sky', () => {
    renderCard(
      [
        { kind: 'overdue', at: '2031-04-17T17:14:00Z', words: 'Late' },
        { kind: 'grant', at: '2031-04-17T16:14:00Z', words: 'Grant' },
      ],
      () => null
    )
    const [warn, info] = screen.getAllByRole('listitem')
    expect(warn!.querySelector('span')!.className).toBe(
      'text-center font-bold text-amber-700 dark:text-amber-300'
    )
    expect(info!.querySelector('span')!.className).toBe(
      'text-center font-bold text-sky-700 dark:text-sky-300'
    )
  })
})
