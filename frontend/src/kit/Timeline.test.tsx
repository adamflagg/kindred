import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import {
  TimelineDot,
  TimelineGrid,
  TimelineRail,
  SeasonTimeline,
  type TimelineDotTone,
  type TimelineRow,
} from './Timeline'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))
const expectSuperset = (el: Element, expected: string) => {
  const got = classSet(el)
  for (const c of set(expected)) expect(got.has(c)).toBe(true)
}

const row = (over: Partial<TimelineRow> = {}): TimelineRow => ({
  key: 'r1',
  year: 2026,
  showYear: true,
  isCurrentYear: true,
  session: 'Session 2',
  subtitle: undefined,
  cabin: 'Cedar',
  cabinRecorded: undefined,
  status: undefined,
  showNow: true,
  ...over,
})

describe('Timeline', () => {
  it('draws a row action on its own line, under a cabin that wraps', () => {
    render(
      <TimelineGrid
        variant="compact"
        rows={[
          row({ key: 'a', isCurrentYear: false, showNow: false, action: <button>Open</button> }),
          row({ key: 'b', cabin: 'Birch' }),
        ]}
      />
    )
    const [withAction, without] = screen.getAllByTestId('journey-cabin-cell')
    // Year, session and cabin stay on one line; the action is not in the cabin's cell.
    const action = screen.getByRole('button', { name: 'Open' })
    expect(withAction).not.toContainElement(action)
    // Left-aligned with the cabin's name: the cabin's own column, past its icon (owner, 2026-12-23).
    expectSuperset(action.parentElement!, 'col-start-4 col-span-2 flex')
    expect(classSet(action.parentElement!).has('justify-end')).toBe(false)
    expect(withAction!.nextElementSibling).toBe(action.parentElement)
    // The past row's dim survives beside the placement classes.
    expectSuperset(withAction!, 'col-span-2 opacity-75')
    expectSuperset(action.parentElement!, 'opacity-75')
    expect(screen.getByText('Cedar').className).not.toContain('truncate')
    // A row without one is as before: a truncating cabin and its own badge cell.
    expect(classSet(without!).has('col-span-2')).toBe(false)
    expect(screen.getByText('Birch').className).toContain('truncate')
    expect(screen.getByTestId('journey-rows').querySelectorAll('[data-col="badge"]')).toHaveLength(
      1
    )
  })

  it('draws an end action on the row’s own line, in the badge column', () => {
    render(
      <TimelineGrid
        variant="compact"
        rows={[
          row({ key: 'a', isCurrentYear: false, showNow: false, endAction: <button>Open</button> }),
          row({ key: 'b', cabin: 'Birch', showNow: false }),
        ]}
      />
    )
    const [cabin] = screen.getAllByTestId('journey-cabin-cell')
    const cell = screen.getByRole('button', { name: 'Open' }).parentElement!
    expect(cell).toHaveAttribute('data-col', 'badge')
    expect(cabin!.nextElementSibling).toBe(cell)
    expect(cell).toHaveClass('opacity-75')
    // One line: the cabin keeps its own column, and the action never drops to a second row.
    expect(cabin).not.toHaveClass('col-span-2')
    expect(cell).not.toHaveClass('col-start-4')
    expect(screen.getByTestId('journey-rows').querySelectorAll('[data-col="badge"]')).toHaveLength(
      2
    )
  })

  it('says what is so where there is no cabin, quietly and with no house icon', () => {
    render(
      <TimelineGrid
        variant="compact"
        rows={[
          row({ key: 'a', cabin: undefined, noCabin: 'No cabin on file', isCurrentYear: false }),
          row({ key: 'b' }),
        ]}
      />
    )
    const [without, withCabin] = screen.getAllByTestId('journey-cabin-cell')
    expect(without).toHaveTextContent(/^No cabin on file$/)
    expect(without!.querySelector('svg')).toBeNull()
    expectSuperset(
      screen.getByText('No cabin on file'),
      'text-muted-foreground italic text-xs min-w-0'
    )
    expect(withCabin!.querySelector('svg.lucide-house')).not.toBeNull()
  })

  it('wraps a cabin name when asked, since a lodging name ends in the room', () => {
    render(
      <TimelineGrid
        variant="compact"
        rows={[
          row({ key: 'a', cabin: 'Fernwood Lodge - West Wing Room 12B', wrapCabin: true }),
          row({ key: 'b', cabin: 'Birch' }),
        ]}
      />
    )
    const wrapped = screen.getByText('Fernwood Lodge - West Wing Room 12B')
    expect(wrapped).toHaveClass('min-w-0', 'break-words')
    expect(wrapped).not.toHaveClass('truncate')
    expect(screen.getByText('Birch')).toHaveClass('truncate')
  })

  it('full: one grid with the full template', () => {
    render(<TimelineGrid rows={[row()]} />)
    expectSuperset(
      screen.getByTestId('journey-rows'),
      'grid items-center grid-cols-[0.75rem_3rem_minmax(0,max-content)_minmax(0,1fr)_auto] gap-x-3 gap-y-2'
    )
  })

  it('compact: one size down, flat rail, no subtitle', () => {
    const { container } = render(
      <TimelineGrid variant="compact" rows={[row({ subtitle: 'Spring Weekend' })]} />
    )
    expectSuperset(
      screen.getByTestId('journey-rows'),
      'grid items-center grid-cols-[0.75rem_2.75rem_minmax(0,max-content)_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5'
    )
    expectClasses(
      container.firstElementChild!.firstElementChild!,
      'absolute top-1 bottom-1 left-[5px] w-0.5 bg-forest-200 dark:bg-forest-800'
    )
    expect(screen.queryByText('Spring Weekend')).toBeNull()
  })

  it('full: renders the subtitle under the session', () => {
    render(<TimelineGrid rows={[row({ subtitle: 'Spring Weekend' })]} />)
    expect(screen.getByText('Spring Weekend')).toBeTruthy()
  })

  it('rail gradient is the line it was captured with, token for token', () => {
    const { container } = render(
      <TimelineRail line="gradient">
        <span>x</span>
      </TimelineRail>
    )
    expectClasses(container.firstElementChild!, 'relative')
    expectClasses(
      container.firstElementChild!.firstElementChild!,
      'from-forest-300 via-forest-400 to-forest-300 dark:from-forest-700 dark:via-forest-600 dark:to-forest-700 absolute top-1 bottom-1 left-[5px] w-0.5 bg-gradient-to-b'
    )
  })

  it.each<[TimelineDotTone, string]>([
    ['flagged', 'bg-amber-400 ring-2 ring-amber-100 dark:bg-amber-600 dark:ring-amber-900'],
    ['current', 'bg-forest-600 ring-forest-100 dark:ring-forest-900 ring-2'],
    ['pastFull', 'bg-forest-400 dark:bg-forest-600'],
    ['pastCompact', 'bg-forest-300 dark:bg-forest-700'],
  ])('dot %s', (tone, classes) => {
    const { container } = render(<TimelineDot tone={tone} col="dot" />)
    const el = container.firstElementChild!
    expectSuperset(el, `relative z-10 h-3 w-3 rounded-full ${classes}`)
    expect(el.getAttribute('data-col')).toBe('dot')
  })

  // Raw innerHTML goldens (FamilyDetailsPanel's) compare the class attribute verbatim,
  // so each origin's token order, and JourneyRows' empty-dim double space, is kept.
  it.each<[string, Parameters<typeof TimelineDot>[0], string]>([
    [
      'journey past row',
      { tone: 'pastCompact', dimmed: true },
      'relative z-10 h-3 w-3 rounded-full opacity-75 bg-forest-300 dark:bg-forest-700',
    ],
    [
      'journey current row',
      { tone: 'current', dimmed: false },
      'relative z-10 h-3 w-3 rounded-full  bg-forest-600 ring-forest-100 dark:ring-forest-900 ring-2',
    ],
  ])('dot: %s keeps its origin class string verbatim', (_name, props, exact) => {
    const { container } = render(<TimelineDot {...props} />)
    expect(container.firstElementChild!.getAttribute('class')).toBe(exact)
  })

  it('dot: no data-col unless asked', () => {
    const { container } = render(<TimelineDot tone="current" />)
    const el = container.firstElementChild!
    expect(el.hasAttribute('data-col')).toBe(false)
    expectClasses(
      el,
      'relative z-10 h-3 w-3 rounded-full bg-forest-600 ring-forest-100 dark:ring-forest-900 ring-2'
    )
  })

  it('keeps the data-col cells, the Now badge and the provenance tooltip', () => {
    render(
      <TimelineGrid
        rows={[
          row({ cabinRecorded: 'Cedar 3' }),
          row({ key: 'r2', year: 2025, isCurrentYear: false, showNow: false, cabin: 'Unassigned' }),
        ]}
      />
    )
    const grid = screen.getByTestId('journey-rows')
    for (const col of ['dot', 'year', 'session', 'cabin', 'badge']) {
      expect(grid.querySelectorAll(`[data-col="${col}"]`).length).toBe(2)
    }
    const now = screen.getByText('Now')
    expectClasses(now, 'bg-forest-600 rounded px-1.5 py-0.5 font-bold text-white text-[10px]')
    expect(screen.getByTestId('camp-journey-cabin-provenance')).toBeTruthy()
    const unassigned = screen.getByText('Unassigned').parentElement!
    expectSuperset(unassigned, 'text-amber-600 italic dark:text-amber-400')
  })

  it('status letter badge carries its colour and title', () => {
    render(
      <TimelineGrid
        rows={[
          row({
            showNow: false,
            status: {
              letter: 'W',
              tone: 'red-100.red-800.d-red-900_30.red-300',
              title: 'Waitlisted',
            },
          }),
        ]}
      />
    )
    const badge = screen.getByText('W')
    expectClasses(
      badge,
      'rounded px-1 py-0.5 leading-none font-bold text-[10px] bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
    )
    expect(badge.getAttribute('title')).toBe('Waitlisted')
  })
})

describe('SeasonTimeline', () => {
  const rows = [
    {
      season: 2025,
      items: [
        {
          id: 'a',
          name: 'Session A',
          detail: 'Jun 1, 3 weeks',
          chips: <span>chip</span>,
          badge: <span>Now</span>,
          tone: 'current' as const,
        },
      ],
    },
    { season: 2024, items: [] },
  ]

  it('says "Not in 2024" for a season with nothing', () => {
    render(<SeasonTimeline rows={rows} currentId="a" onOpen={vi.fn()} />)
    expect(screen.getByText('Not in 2024')).toBeInTheDocument()
  })

  it('opens the item with its id when its name is clicked', async () => {
    const onOpen = vi.fn()
    render(<SeasonTimeline rows={rows} currentId="a" onOpen={onOpen} />)
    await userEvent.click(screen.getByRole('button', { name: /Session A/ }))
    expect(onOpen).toHaveBeenCalledWith('a')
  })

  it('marks the current item', () => {
    render(<SeasonTimeline rows={rows} currentId="a" onOpen={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Session A/ })).toHaveAttribute(
      'aria-current',
      'true'
    )
  })

  it('does not dim the open item in an older season', () => {
    const older = [
      { season: 2026, items: [] },
      { season: 2025, items: [rows[0]!.items[0]!] },
    ]
    render(<SeasonTimeline rows={older} currentId="a" onOpen={vi.fn()} />)
    const open = screen.getByRole('button', { name: /Session A/ })
    expect(open.className).not.toContain('opacity-75')
  })

  it('wraps its small line between the parts, never inside one', () => {
    render(<SeasonTimeline rows={rows} currentId="a" onOpen={vi.fn()} />)
    expect(screen.getByText('Jun 1,')).toHaveClass('inline-block')
    expect(screen.getByText('3 weeks')).toHaveClass('inline-block')
    expect(screen.getByRole('button')).toHaveTextContent('Session A Jun 1, 3 weeks')
  })

  it('looks current only in the season the page names, and in none by default', () => {
    const year = () => screen.getByText('2025').className
    const { rerender } = render(<SeasonTimeline rows={rows} currentId="b" onOpen={vi.fn()} />)
    const past = year()
    expect(past).toContain('opacity-75')
    rerender(<SeasonTimeline rows={rows} currentId="b" currentSeason={2026} onOpen={vi.fn()} />)
    expect(year()).toBe(past)
    rerender(<SeasonTimeline rows={rows} currentId="b" currentSeason={2025} onOpen={vi.fn()} />)
    expect(year()).not.toContain('opacity-75')
    expect(year()).toContain('text-forest-700')
  })

  it('gives plain words among its chips the small size', () => {
    render(<SeasonTimeline rows={rows} currentId="a" onOpen={vi.fn()} />)
    expect(screen.getByText('chip').parentElement).toHaveClass('text-xs', 'text-muted-foreground')
  })

  it('draws a season with nothing as one even dashed ring, and never lets the rail show through a dot', () => {
    const { container } = render(
      <SeasonTimeline rows={rows} currentId="b" currentSeason={2026} onOpen={vi.fn()} />
    )
    // A dashed CSS border at 12px leaves four uneven scraps.
    const ring = screen.getByTestId('gap-dot')
    expect(ring.querySelector('circle')).toHaveAttribute('stroke-dasharray')
    expect(container.querySelector('.bg-forest-600.rounded-full')).not.toHaveClass('opacity-75')
  })
})
