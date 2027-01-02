/**
 * Session Details table (decision 43 / K8): a light render test of the table the Overview page
 * shows, so retired sessions are checked without mocking the whole page.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionBreakdown } from '../../types/metrics'
import { lineageMap } from '../../test/lineageFixtures'
import { SessionDetailsTable } from './SessionDetailsTable'

// Each session keeps one id across both seasons, so the lineage map pairs it by its kept id.
const IDS: Record<string, number> = {
  'Session A': 9100001,
  'Session B': 9100002,
  'Session C': 9100003,
  'Session D': 9100004,
  'Session New': 9100005,
}
const LINEAGES = lineageMap(
  [2025, 2026].flatMap((year) => Object.values(IDS).map((cm_id) => ({ year, cm_id })))
)

function s(session_name: string, count: number): SessionBreakdown {
  return {
    session_cm_id: IDS[session_name] ?? 0,
    session_name,
    count,
    capacity: 40,
    utilization: (count / 40) * 100,
  }
}

describe('SessionDetailsTable', () => {
  it('shows a retired prior session with dashes, its prior count, a negative delta and a pill', () => {
    render(
      <SessionDetailsTable
        current={[s('Session A', 10)]}
        prior={[s('Session A', 8), s('Session B', 23)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={LINEAGES}
      />
    )

    expect(screen.getByText('2025 Enrolled')).toBeInTheDocument()
    const row = screen.getByText('Session B').closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells.map((c) => c.textContent)).toEqual([
      'Session Bnot offered in 2026',
      '—',
      '—',
      '—',
      '23',
      '\u221223',
    ])
    expect(within(row).getByText('not offered in 2026')).toBeInTheDocument()

    const matched = screen.getByText('Session A').closest('tr')!
    expect(
      within(matched)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Session A', '10', '40', '25.0%', '8', '+2'])
  })

  it('shows no comparison until the lineage map has loaded', () => {
    render(
      <SessionDetailsTable
        current={[s('Session A', 10)]}
        prior={[s('Session A', 8), s('Session B', 23)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={undefined}
      />
    )

    expect(screen.queryByText('Session B')).not.toBeInTheDocument()
  })

  it('shows only current sessions and no compare columns outside compare mode', () => {
    render(
      <SessionDetailsTable
        current={[s('Session A', 10)]}
        prior={[s('Session B', 23)]}
        isComparing={false}
        currentYear={2026}
        compareYear={null}
        lineages={LINEAGES}
      />
    )

    expect(screen.queryByText('Session B')).not.toBeInTheDocument()
    expect(screen.queryByText('Delta')).not.toBeInTheDocument()
    expect(screen.queryByText(/not offered/)).not.toBeInTheDocument()
  })

  // OD-49 = B (owner, 2026-12-08): the row sums each session's enrolled count, so a camper in two sessions counts
  // twice; the page's headline Total Enrolled counts each camper once. The owner's word for the row is "placements".
  describe('sort, Total placements and CSV (#3207 PR 10)', () => {
    const renderTable = () =>
      render(
        <SessionDetailsTable
          current={[s('Session A', 10), s('Session B', 30), s('Session C', 20)]}
          prior={[s('Session A', 8), s('Session B', 25), s('Session C', 20), s('Session D', 5)]}
          isComparing
          currentYear={2026}
          compareYear={2025}
          lineages={LINEAGES}
        />
      )
    const names = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.querySelector('td')?.textContent ?? '')

    it('keeps session order, then the first click on a number column goes high to low; a second flips', () => {
      renderTable()
      expect(names().slice(0, 3)).toEqual(['Session A', 'Session B', 'Session C'])
      fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
      expect(names().slice(0, 3)).toEqual(['Session B', 'Session C', 'Session A'])
      fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
      expect(names().slice(0, 3)).toEqual(['Session A', 'Session C', 'Session B'])
    })

    it("sorts a picked split's parts by the full names it shows", () => {
      const parts = ['Session 3 North', 'Session 3 South'].map((name, i) => ({
        ...s(name, 10 + i),
        session_cm_id: 9100011 + i,
      }))
      render(
        <SessionDetailsTable
          current={parts}
          prior={null}
          isComparing={false}
          currentYear={2026}
          compareYear={null}
          lineages={LINEAGES}
        />
      )
      const header = screen.getByRole('button', { name: /^Session/ })
      fireEvent.click(header)
      expect(names().slice(0, 2)).toEqual(['Session 3 North', 'Session 3 South'])
      fireEvent.click(header)
      expect(names().slice(0, 2)).toEqual(['Session 3 South', 'Session 3 North'])
    })

    it('rows with nothing to sort on stay at the bottom both ways, and Total placements stays last', () => {
      renderTable()
      fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
      expect(names().at(-2)).toMatch(/Session D/)
      expect(names().at(-1)).toBe('Total placements')
      fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
      expect(names().at(-2)).toMatch(/Session D/)
      expect(names().at(-1)).toBe('Total placements')
    })

    it("the Total placements row's Delta is Total Enrolled minus the prior total, a new session included (the mock's total)", () => {
      render(
        <SessionDetailsTable
          current={[s('Session A', 10), s('Session New', 7)]}
          prior={[s('Session A', 8), s('Session D', 5)]}
          isComparing
          currentYear={2026}
          compareYear={2025}
          lineages={LINEAGES}
        />
      )
      const total = screen.getByText('Total placements').closest('tr')!
      const cells = within(total).getAllByRole('cell')
      // Enrolled 17, prior 13: +4, not the +2 −5 = −3 the visible row deltas add to.
      expect(cells[1]).toHaveTextContent('17')
      expect(cells[4]).toHaveTextContent('13')
      expect(cells[5]).toHaveTextContent('+4')
    })

    it('writes the same Total placements label on the export row, not Total', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      renderTable()
      fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
      await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
      const lastRow = String(writeText.mock.calls[0]?.[0]).split('\n').at(-1)
      expect(lastRow).toMatch(/^Total placements\t/)
    })

    it('offers Copy and Download CSV', () => {
      renderTable()
      expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
    })
  })

  describe('with no session picked, a split in two parts', () => {
    const parts = [
      { ...s('Session A', 48), session_cm_id: 9100011, session_name: 'Session 3 North' },
      { ...s('Session A', 40), session_cm_id: 9100012, session_name: 'Session 3 South' },
    ]
    const renderParts = () =>
      render(
        <SessionDetailsTable
          current={[s('Session A', 10), ...parts]}
          prior={[s('Session A', 8), { ...s('Session A', 89), session_cm_id: 9100003 }]}
          isComparing
          currentYear={2026}
          compareYear={2025}
          lineages={lineageMap([
            ...[2025, 2026].map((year) => ({ year, cm_id: 9100001 })),
            { year: 2026, cm_id: 9100011, key: 'SUM:three', role: 'part' as const },
            { year: 2026, cm_id: 9100012, key: 'SUM:three', role: 'part' as const },
            { year: 2025, cm_id: 9100003, key: 'SUM:three', role: 'part' as const },
          ])}
          pairs={[
            {
              session_cm_id: 9100011,
              prior: 89,
              compared_enrolled: 84,
              split_with: ['Session 3 South'],
            },
            {
              session_cm_id: 9100012,
              prior: null,
              compared_enrolled: null,
              lead_session_cm_id: 9100011,
              split_with: ['Session 3 North'],
            },
          ]}
        />
      )

    it('names each part in full, which the short form would make one name', () => {
      renderParts()
      expect(screen.getByText('Session 3 North')).toBeInTheDocument()
      expect(screen.getByText('Session 3 South')).toBeInTheDocument()
    })

    it("says what the comparison counts in Today's words", () => {
      renderParts()
      const north = screen.getByText('Session 3 North').closest('tr')!
      expect(north).toHaveTextContent('84 together with Session 3 South')
      expect(north).toHaveTextContent('\u22125')
      expect(screen.getByText('Session 3 South').closest('tr')).toHaveTextContent(
        'counted with Session 3 North'
      )
    })

    it('gives those words a wider column, so they take one line more and not four', () => {
      renderParts()
      const delta = screen.getByRole('table').querySelector<HTMLElement>('col:last-child')
      expect(delta?.style.width).toBe('220px')
    })

    it('writes the same words on the export row', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      renderParts()
      fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
      await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
      expect(String(writeText.mock.calls[0]?.[0])).toContain(
        'Session 3 North (84 together with Session 3 South)'
      )
    })
  })

  describe("last year's embedded sessions added in", () => {
    const parts = [
      { name: 'Session A', prior: 8, folded: false },
      { name: 'Session B', prior: 23, folded: true },
    ]
    const renderFolded = () =>
      render(
        <SessionDetailsTable
          current={[s('Session A', 10)]}
          prior={[s('Session A', 8), s('Session B', 23)]}
          isComparing
          currentYear={2026}
          compareYear={2025}
          lineages={LINEAGES}
          pairs={[
            {
              session_cm_id: 9100001,
              prior: 31,
              prior_parts: parts,
              folded_session_cm_ids: [9100002],
              compared_enrolled: null,
              split_with: null,
            },
          ]}
        />
      )

    it('has no row of its own and shows the breakdown on the figure, as Today does', () => {
      renderFolded()
      expect(screen.queryByText('not offered in 2026')).not.toBeInTheDocument()
      const row = screen.getByText('Session A').closest('tr')!
      fireEvent.focus(within(row).getByRole('button', { name: '31' }))
      expect(screen.getByText(/2025:/)).toBeInTheDocument()
      expect(screen.getByText(/Sessions with no 2026 match are added/)).toBeInTheDocument()
    })
  })
})

describe("SessionDetailsTable: each session's Max (#2942, owner 2026-12-23)", () => {
  const show = (current: SessionBreakdown[]) => {
    render(
      <SessionDetailsTable
        current={current}
        prior={null}
        isComparing={false}
        currentYear={2026}
        compareYear={null}
        lineages={LINEAGES}
      />
    )
    return (name: string) =>
      within(screen.getByText(name).closest('tr')!)
        .getAllByRole('cell')
        .slice(1)
        .map((c) => c.textContent)
  }
  const unset = (name: string, count: number, over: Partial<SessionBreakdown> = {}) => ({
    ...s(name, count),
    capacity: null,
    utilization: null,
    ...over,
  })

  // His pick of the two drawings (owner, 2027-01-01): "I like B for the session details"
  const barsIn = (name: string) =>
    within(screen.getByText(name).closest('tr')!)
      .queryAllByTestId('utilization-bar')
      .map((bar) => [...bar.querySelectorAll('i')].map((fill) => fill.style.width))

  it('keeps the change close to the edge when it is a figure alone', () => {
    render(
      <SessionDetailsTable
        current={[s('Session A', 10)]}
        prior={[s('Session A', 8)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={LINEAGES}
      />
    )
    const delta = screen.getByRole('table').querySelector<HTMLElement>('col:last-child')
    expect(delta?.style.width).toBe('84px')
  })

  it('draws each utilization as a bar beside its percent, the total too', () => {
    show([s('Session A', 30), s('Session B', 10)])
    expect(barsIn('Session A')).toEqual([['75%']])
    expect(barsIn('Session B')).toEqual([['25%']])
    expect(barsIn('Total placements')).toEqual([['50%']])
  })

  it('a percent over 100 is red, the total too, and a nearly full one is not green', () => {
    // owner, 2027-01-01: "bring back the red over 100%", no green from 90%
    const percent = (row: string, words: string) =>
      within(screen.getByText(row).closest('tr')!).getByText(words)
    show([s('Session A', 50), s('Session B', 38), s('Session C', 40)])
    expect(percent('Session A', '125.0%')).toHaveClass('text-red-600', 'dark:text-red-400')
    for (const [row, words] of [
      ['Session B', '95.0%'],
      ['Session C', '100.0%'],
    ] as const)
      expect(percent(row, words).className).not.toMatch(/text-(red|emerald)/)
    expect(percent('Total placements', '106.7%')).toHaveClass('text-red-600')
    cleanup()
    show([s('Session A', 50), s('Session B', 10)])
    expect(percent('Total placements', '75.0%').className).not.toMatch(/text-(red|emerald)/)
  })

  it('draws the bar as in the drawing he picked: 8px, the bright green', () => {
    show([s('Session A', 30)])
    const [bar] = within(screen.getByText('Session A').closest('tr')!).getAllByTestId(
      'utilization-bar'
    )
    expect(bar).toHaveClass('h-2')
    expect(bar?.querySelector('i')?.style.background).toBe('rgb(0, 179, 119)')
  })

  it('lets the bar run to the edge without Compare, and holds it where two columns follow it', () => {
    const bar = () =>
      within(screen.getByText('Session A').closest('tr')!).getByTestId('utilization-bar')
        .parentElement
    show([s('Session A', 30)])
    expect(bar()).toHaveClass('flex-1')
    expect(bar()).not.toHaveClass('max-w-[420px]')
    cleanup()
    render(
      <SessionDetailsTable
        current={[s('Session A', 30)]}
        prior={[s('Session A', 8)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={LINEAGES}
      />
    )
    expect(bar()).toHaveClass('max-w-[420px]')
  })

  it('marks what is over capacity on the bar, as Today does, and draws none with no capacity to fill', () => {
    show([s('Session A', 50), unset('Session B', 5)])
    expect(barsIn('Session A')).toEqual([['100%', '25%']])
    expect(barsIn('Session B')).toEqual([])
  })

  it('a bar fills to the percent beside it where one capacity holds two sessions', () => {
    show([{ ...s('Session A', 30), utilization: 90, max_with: ['Session B'] }])
    expect(barsIn('Session A')).toEqual([['90%']])
  })

  it('heads the columns with Capacity, the word for what the page is about (owner, 2026-12-26)', () => {
    show([s('Session A', 10)])
    expect(
      screen.getAllByRole('columnheader').map((h) => h.textContent.replace(/[↑↓↕]/g, ''))
    ).toEqual(['Session', 'Enrolled', 'Capacity', 'Utilization'])
  })

  it('says "not set" and gives no percent when none is typed, naming the cabin it waits on', () => {
    const cells = show([
      unset('Session A', 10),
      unset('Session B', 5, { max_missing: ['Session C'] }),
    ])
    expect(cells('Session A')).toEqual(['10', 'not set', '—'])
    expect(cells('Session B')).toEqual(['5', 'not set for Session C'])
    // No session has one, so the total has none either: not a 0
    expect(cells('Total placements')).toEqual(['15', 'not set', '—'])
  })

  it('words in place of a capacity run on over the empty Utilization, so they never widen the column', () => {
    show([unset('Session A', 10), unset('Session B', 6, { max_with: ['Session A'] })])
    const words = screen.getByText('counted with Session A').closest('td')
    expect(words).toHaveAttribute('colspan', '2')
    expect(words).not.toHaveClass('text-right')
    expect(screen.getAllByText('not set')[0]?.closest('td')).not.toHaveAttribute('colspan')
  })

  it("the total's percent counts only the sessions with a Max, and says how many campers that is", () => {
    const cells = show([s('Session A', 30), unset('Session B', 5)])
    expect(cells('Total placements')).toEqual(['35', '40', '75.0%30 compared'])
  })

  it('a teen program has one Max: its first session shows it, the others say whose row counts them', () => {
    const cells = show([
      { ...s('Session A', 30), utilization: 90, max_with: ['Session B'] },
      unset('Session B', 6, { max_with: ['Session A'] }),
    ])
    expect(cells('Session A')).toEqual(['30', '40', '90.0%with Session B'])
    expect(cells('Session B')).toEqual(['6', 'counted with Session A'])
    expect(cells('Total placements')).toEqual(['36', '40', '90.0%'])
  })

  it('the file says what the screen says: no Max, whose row counts it, and how many campers a percent compares', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    show([
      { ...s('Session A', 30), utilization: 90, max_with: ['Session B'] },
      unset('Session B', 6, { max_with: ['Session A'] }),
      unset('Session C', 5),
    ])
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0]?.[0]).split('\n').slice(1)).toEqual([
      'Session A (capacity with Session B)\t30\t40\t90',
      'Session B\t6\tcounted with Session A\t',
      'Session C\t5\tnot set\t',
      'Total placements (capacity: 36 compared)\t41\t40\t90',
    ])
  })

  it('says nothing of a Max on a session nobody is in', () => {
    expect(show([unset('Session A', 0), s('Session B', 5)])('Session A')).toEqual(['0', '—', '—'])
  })
})
