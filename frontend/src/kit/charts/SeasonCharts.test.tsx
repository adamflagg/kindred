import { act, fireEvent, render, screen } from '@testing-library/react'
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { SeasonTotalChart, SeasonWeekChart } from './SeasonCharts'
import type { SeasonLine } from './seasonChartTypes'

// Recharts draws for real; jsdom has no size, so the container gives it one
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: ReactNode; height: number }) => (
      <div>
        {Children.map(children, (c) =>
          isValidElement(c)
            ? cloneElement(c as ReactElement<{ width?: number; height?: number }>, {
                width: 800,
                height,
              })
            : c
        )}
      </div>
    ),
  }
})

const NOW: SeasonLine = {
  key: 'n',
  year: 2027,
  label: '2027',
  color: 'rgb(1, 1, 1)',
  now: true,
}
const THEN: SeasonLine = {
  key: 'n_2026',
  year: 2026,
  label: '2026',
  color: 'rgb(2, 2, 2)',
  now: false,
  lead: true,
}
/** Ten weeks; this season has reached day 20. */
const DAYS = Array.from({ length: 78 }, (_, i) => ({
  day_offset: i - 7,
  n: i - 7 <= 20 ? 100 + i : null,
  n_2026: 90 + i,
}))
const words = () => [...document.querySelectorAll('svg text')].map((t) => t.textContent)
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 30))
  })

describe('SeasonTotalChart', () => {
  const props = { rows: DAYS, lines: [NOW, THEN], start: '2026-11-04', marks: [] }

  it('dates every week shown, with its number under it', () => {
    render(<SeasonTotalChart {...props} range={[-7, 34]} />)
    for (const date of ['Oct 28', 'Nov 4', 'Nov 11', 'Nov 18', 'Nov 25', 'Dec 2'])
      expect(words()).toContain(date)
    for (const week of ['Wk 0', 'Wk 1', 'Wk 5']) expect(words()).toContain(week)
  })

  it('dates every day of a zoom too short to hold the start of a week', () => {
    render(<SeasonTotalChart {...props} range={[1, 5]} />)
    for (const date of ['Nov 5', 'Nov 6', 'Nov 7', 'Nov 8', 'Nov 9'])
      expect(words()).toContain(date)
  })

  it('names each season at the end of its line, in its own colour', () => {
    render(<SeasonTotalChart {...props} range={[-7, 70]} />)
    expect(words()).toEqual(expect.arrayContaining(['2027', '2026']))
    const strokes = [...document.querySelectorAll('.recharts-line-curve')].map((p) => [
      p.getAttribute('stroke'),
      p.getAttribute('stroke-width'),
    ])
    // The season on screen last, so it is drawn over the others
    expect(strokes).toEqual([
      ['rgb(2, 2, 2)', '2'],
      ['rgb(1, 1, 1)', '3'],
    ])
  })

  it('flags each opening and today, and leaves out one that is not in view', () => {
    const marks = [
      { at: 0, text: 'Priority', color: 'purple' },
      { at: 20, text: 'Today', color: 'black', today: true },
      { at: 60, text: 'Open to all', color: 'green' },
    ]
    render(<SeasonTotalChart {...props} marks={marks} range={[-7, 34]} />)
    expect(words()).toEqual(expect.arrayContaining(['Priority', 'Today']))
    expect(words()).not.toContain('Open to all')
    // A dash means an earlier season (PM-10 B), so today and the openings are solid
    expect(document.querySelectorAll('[data-mark]')).toHaveLength(2)
    expect(document.querySelectorAll('[data-mark] line[stroke-dasharray]')).toHaveLength(0)
  })

  it('takes no focus, so a drag leaves no frame round the chart', () => {
    render(<SeasonTotalChart {...props} range={[-7, 34]} />)
    expect(document.querySelectorAll('svg[tabindex]')).toHaveLength(0)
  })

  it('puts the words beside a ring', () => {
    const rings = [{ at: 10, y: 107, color: 'blue', text: '2026 opens to all, day 12' }]
    render(<SeasonTotalChart {...props} rings={rings} range={[-7, 34]} />)
    expect(words()).toContain('2026 opens to all, day 12')
  })

  it('draws a ring that has no words, and explains nothing at it', () => {
    const rings = [
      { at: 10, y: 107, color: 'blue', text: '2026 opens to all, day 11' },
      { at: 12, y: 109, color: 'red' },
      { at: 60, y: 157, color: 'green' },
    ]
    render(<SeasonTotalChart {...props} rings={rings} range={[-7, 34]} />)
    // The third is outside the days shown
    expect(
      [...document.querySelectorAll('[data-ring] circle')]
        .map((c) => c.getAttribute('stroke'))
        .sort()
    ).toEqual(['blue', 'red'])
    expect(words().filter((w) => w?.includes('opens to all'))).toHaveLength(1)
  })

  it('never lays the words of a ring over a line, a flag or a name', () => {
    // Six seasons close together: below and beside the ring there is a line everywhere
    const many = Array.from({ length: 6 }, (_, i) => ({
      ...THEN,
      key: `s${String(i)}`,
      label: `20${String(20 + i)}`,
    }))
    const rows = DAYS.map((row) => ({
      ...row,
      ...Object.fromEntries(
        many.map((line, i) => [line.key, (row.day_offset + 7) * (2 + i * 0.35)])
      ),
    }))
    for (const at of [3, 14, 21, 30]) {
      const text = `2025 opens to all, day ${String(at + 1)}`
      const y = (at + 7) * (2 + 5 * 0.35)
      const { unmount } = render(
        <SeasonTotalChart
          {...props}
          rows={rows}
          lines={[NOW, ...many]}
          marks={[{ at: at + 2, text: 'Today', color: 'black', today: true }]}
          rings={[{ at, y, color: 'blue', text }]}
          range={[-7, 40]}
        />
      )
      const words = [...document.querySelectorAll('svg text')].find((t) => t.textContent === text)
      expect(words).toBeDefined()
      const [left, base] = [Number(words?.getAttribute('x')), Number(words?.getAttribute('y'))]
      const [right, top] = [left + text.length * 6, base - 9]
      const inside = (x: number, py: number) => x > left && x < right && py > top && py < base + 2
      for (const path of document.querySelectorAll('.recharts-line-curve')) {
        const points = [...(path.getAttribute('d') ?? '').matchAll(/([\d.]+),([\d.]+)/g)].map(
          (m) => [Number(m[1]), Number(m[2])] as const
        )
        points.slice(1).forEach(([x2, y2], i) => {
          const [x1, y1] = points[i]!
          for (let k = 0; k <= 10; k += 1)
            expect(inside(x1 + ((x2 - x1) * k) / 10, y1 + ((y2 - y1) * k) / 10)).toBe(false)
        })
      }
      const flag = Number(document.querySelector('[data-mark] line')?.getAttribute('x1'))
      expect(flag > left && flag < right).toBe(false)
      unmount()
    }
  })

  it('leaves a name at the height of its own line when others crowd at the bottom', () => {
    const low = Array.from({ length: 5 }, (_, i) => ({
      ...THEN,
      key: `low_${String(i)}`,
      label: `Low ${String(i)}`,
    }))
    const rows = DAYS.map((row) => ({
      ...row,
      ...Object.fromEntries(low.map((line, i) => [line.key, i])),
    }))
    render(<SeasonTotalChart {...props} rows={rows} lines={[NOW, THEN, ...low]} range={[-7, 70]} />)
    const nameAt = (label: string) =>
      Number(
        [...document.querySelectorAll('svg text')]
          .find((t) => t.textContent === label)
          ?.getAttribute('y')
      )
    const names = low.map((line) => nameAt(line.label)).sort((a, b) => a - b)
    // The crowd is a name apart each, and reaches no higher than it has to
    names.slice(1).forEach((y, i) => expect(y - (names[i] ?? 0)).toBeGreaterThanOrEqual(14))
    const top = [...document.querySelectorAll('.recharts-line-curve')]
      .map((p) => /,([\d.]+)$/.exec(p.getAttribute('d') ?? '')?.[1])
      .map(Number)
      .sort((a, b) => a - b)[0]
    expect(Math.abs(nameAt('2026') - 4 - (top ?? 0))).toBeLessThan(1)
  })

  it('says which day the pointer is on, and a drag across picks the days', async () => {
    const onDay = vi.fn()
    const onRange = vi.fn()
    render(<SeasonTotalChart {...props} range={[-7, 70]} onDay={onDay} onRange={onRange} />)
    const chart = document.querySelector('.recharts-wrapper')!
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 200 })
    await settle()
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 200 })
    await settle()
    const day = onDay.mock.lastCall?.[0] as number
    expect(day).toBeGreaterThan(0)
    fireEvent.mouseDown(chart, { clientX: 300, clientY: 200 })
    fireEvent.mouseMove(chart, { clientX: 500, clientY: 200 })
    await settle()
    fireEvent.mouseMove(chart, { clientX: 500, clientY: 200 })
    await settle()
    fireEvent.mouseUp(chart, { clientX: 500, clientY: 200 })
    await settle()
    const [from, to] = onRange.mock.lastCall?.[0] as [number, number]
    expect(from).toBe(day)
    expect(to).toBeGreaterThan(from + 10)
    fireEvent.mouseLeave(chart)
    await settle()
    expect(onDay.mock.lastCall?.[0]).toBeNull()
  })

  it('lets go of the day when the pointer moves off the days, onto the dates or a name', async () => {
    const onDay = vi.fn()
    render(<SeasonTotalChart {...props} range={[-7, 70]} onDay={onDay} />)
    const chart = document.querySelector('.recharts-wrapper')!
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 200 })
    await settle()
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 200 })
    await settle()
    expect(onDay.mock.lastCall?.[0]).toBeGreaterThan(0)
    // Under the plot, still inside the chart
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 425 })
    await settle()
    fireEvent.mouseMove(chart, { clientX: 300, clientY: 425 })
    await settle()
    expect(onDay.mock.lastCall?.[0]).toBeNull()
  })

  it('"Ahead or behind" draws one bar a day, up in one colour and down in the other', () => {
    const rows = DAYS.map((row, i) => ({ ...row, gap: i < 20 ? 5 : i < 28 ? -5 : null }))
    render(
      <SeasonTotalChart
        {...props}
        rows={rows}
        lines={[]}
        gap={{ color: 'blue' }}
        range={[-7, 34]}
      />
    )
    const fills = [...document.querySelectorAll('[data-gap-bar]')].map((r) =>
      r.getAttribute('fill')
    )
    expect(fills).toHaveLength(28)
    expect(new Set(fills).size).toBe(2)
    // The axis is signed, so up reads as ahead
    expect(words()).toEqual(expect.arrayContaining(['+3', '−3', '0']))
  })

  it('turns the two colours round where up is bad', () => {
    const rows = DAYS.map((row, i) => ({ ...row, gap: i < 20 ? 5 : -5 }))
    const upAndDown = (gap: { color: string; upIsBad?: boolean }) => {
      const { unmount } = render(
        <SeasonTotalChart {...props} rows={rows} lines={[]} gap={gap} range={[-7, 34]} />
      )
      const bars = [...document.querySelectorAll('[data-gap-bar]')]
      const inks = [bars[0], bars.at(-1)].map((bar) => bar?.getAttribute('fill'))
      unmount()
      return inks
    }
    const [up, down] = upAndDown({ color: 'blue' })
    expect(up).not.toBe(down)
    expect(upAndDown({ color: 'blue', upIsBad: true })).toEqual([down, up])
  })

  it.each([60, -89])('"Ahead or behind" keeps its line at 0 when every day is from %i', (from) => {
    const rows = DAYS.map((row, i) => ({ ...row, gap: from + (i % 30) }))
    render(
      <SeasonTotalChart
        {...props}
        rows={rows}
        lines={[]}
        gap={{ color: 'blue' }}
        range={[10, 34]}
      />
    )
    expect(words()).toContain('0')
    expect(document.querySelectorAll('.recharts-reference-line-line')).toHaveLength(1)
  })
})

describe('SeasonWeekChart', () => {
  const weeks = Array.from({ length: 10 }, (_, i) => ({
    week_number: i,
    is_partial: i === 3,
    w: i <= 3 ? 20 + i : null,
    w_2026: 15 + i,
    c: i <= 3 ? 4 : null,
    c_2026: 3,
  }))
  const props = {
    rows: weeks,
    now: [{ ...NOW, key: 'w' }],
    priors: [{ ...THEN, key: 'w_2026' }],
    start: '2026-11-04',
    marks: [],
    range: [0, 9] as const,
  }

  it("dates every week as this season's, the ones it has not reached included", () => {
    render(<SeasonWeekChart {...props} />)
    // Week 9 begins 56 days after Nov 4
    expect(words()).toEqual(expect.arrayContaining(['Oct 28', 'Nov 4', 'Dec 30', 'Wk 0', 'Wk 9']))
  })

  it('draws this season as columns, pale while its week runs, and the others as ticks', () => {
    render(<SeasonWeekChart {...props} />)
    const columns = [...document.querySelectorAll('[data-week-column]')]
    expect(columns).toHaveLength(4)
    expect(columns.map((c) => c.getAttribute('opacity'))).toEqual(['1', '1', '1', '0.55'])
    expect(document.querySelectorAll('[data-week-tick]')).toHaveLength(10)
  })

  it('hangs what was cancelled under the line, for the compared seasons too', () => {
    render(
      <SeasonWeekChart
        {...props}
        nowCancelled={[{ ...NOW, key: 'c', color: 'red' }]}
        priorsCancelled={[{ ...THEN, key: 'c_2026' }]}
      />
    )
    expect(document.querySelectorAll('[data-week-tick]')).toHaveLength(20)
    expect(document.querySelectorAll('path[fill="red"], rect[fill="red"]').length).toBeGreaterThan(
      0
    )
    // The axis counts down from 0 without a minus: they are cancellations
    expect(words().filter((w) => w === '5')).toHaveLength(2)
    expect(screen.queryByText('−5')).toBeNull()
  })

  it('keeps its axis to a few numbers when far more was cancelled than came in', () => {
    const rows = weeks.map((row) => ({ ...row, w: 1, w_2026: 1, c: 60 }))
    render(<SeasonWeekChart {...props} rows={rows} nowCancelled={[{ ...NOW, key: 'c' }]} />)
    expect(words().filter((w) => /^\d+$/.test(w ?? '')).length).toBeLessThan(12)
  })
})
