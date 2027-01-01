/**
 * Trends › Year-by-Year gains Retention and Retention change (#3207 PR 11, ruling #90): after the
 * existing columns, in the sort and the CSV; the live row reads "to date" against the year before
 * at the same registration day; every other row final to final.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { RetentionTrendsResponse, YearMetrics } from '../../types/metrics'
import { YearByYearTable } from './YearByYearTable'
import { buildYearRows } from './yearByYearRows'

function y(year: number, total: number): YearMetrics {
  return {
    year,
    total_enrolled: total,
    by_gender: [{ gender: 'Girl/woman', count: total, percentage: 100 }],
    new_vs_returning: { new_count: 10, returning_count: total - 10, new_percentage: 10 },
    total_cancelled: 5,
    cancellation_rate: 1.2,
    has_cancellation_data: true,
  } as YearMetrics
}

const YEARS = [y(2023, 1600), y(2024, 1640), y(2025, 1680), y(2026, 1530)]
const LIVE = { year: 2026, priorYear: 2025, priorTotal: 1550, asOf: '2025-10-16' }

const t = (from: number, rate: number, samePoint: number | null = null) => ({
  from_year: from,
  to_year: from + 1,
  retention_rate: rate,
  base_count: 1000,
  returned_count: Math.round(rate * 1000),
  by_gender: [],
  by_grade: [],
  same_point_rate: samePoint,
})

const RETENTION_LIVE: RetentionTrendsResponse = {
  years: [
    t(2022, 0.54, 0.441),
    t(2023, 0.552, 0.457),
    t(2024, 0.561, 0.468),
    t(2025, 0.502, 0.502),
  ],
  prior_basis: 'same_point',
  as_of_date: '2025-10-16',
  day_offset: -27,
}
const RETENTION_FINAL: RetentionTrendsResponse = {
  years: [t(2022, 0.54), t(2023, 0.552), t(2024, 0.561), t(2025, 0.577)],
  prior_basis: 'final',
}

describe('buildYearRows retention (#90)', () => {
  it('reads each year final against the year before, the oldest with nothing to compare', () => {
    const rows = buildYearRows(YEARS, null, RETENTION_FINAL)
    expect(rows.map((r) => r.retention)).toEqual(
      [54, 55.2, 56.1, 57.7].map((v) => expect.closeTo(v, 5))
    )
    expect(rows[0]!.retentionChange).toBeNull()
    expect(rows[1]!.retentionChange).toBeCloseTo(1.2, 5)
    expect(rows[3]!.retentionChange).toBeCloseTo(1.6, 5)
  })

  it('reads the live year against the year before at the same registration day', () => {
    const rows = buildYearRows(YEARS, LIVE, RETENTION_LIVE)
    const live = rows.find((r) => r.year === 2026)!
    expect(live.retention).toBeCloseTo(50.2, 5)
    expect(live.retentionChange).toBeCloseTo(50.2 - 46.8, 5)
    expect(live.retentionBasis).toBe('same point')
    expect(rows.find((r) => r.year === 2025)!.retentionChange).toBeCloseTo(0.9, 5)
  })

  it('leaves a year with no transition blank', () => {
    const rows = buildYearRows([y(2021, 1900), ...YEARS], null, RETENTION_FINAL)
    expect(rows[0]!.retention).toBeNull()
  })
})

describe('YearByYearTable retention columns', () => {
  it('heads them % and Change under Retention, after the existing columns', () => {
    render(<YearByYearTable years={YEARS} live={null} retention={RETENTION_FINAL} />)
    const headers = screen
      .getAllByRole('columnheader')
      .map((h) => h.textContent.replace(/[↕↑↓]/g, ''))
    expect(headers.slice(0, 4)).toEqual(['Enrollment', 'Gender identity', 'Cancelled', 'Retention'])
    expect(headers.slice(-4)).toEqual(['Count2', '%3', '%4', 'Change'])
    const row = screen.getByText('2024').closest('tr')!
    expect(within(row).getByText('55.2%')).toBeInTheDocument()
    expect(within(row).getByText('▲ +1.2 pts')).toBeInTheDocument()
  })

  it('says Retention is not the Returning column', () => {
    render(<YearByYearTable years={YEARS} live={null} retention={RETENTION_FINAL} />)
    const note = screen.getByText(/Not the Returning column/)
    expect(note.closest('li')).toHaveTextContent(/^4\./)
  })

  it('marks the live row "to date", with the live note after the Retention note', () => {
    render(<YearByYearTable years={YEARS} live={LIVE} retention={RETENTION_LIVE} />)
    const liveRow = screen.getByText('2026').closest('tr')!
    expect(within(liveRow).getByText('to date')).toBeInTheDocument()
    expect(within(liveRow).getByText('▲ +3.4 pts')).toBeInTheDocument()
    expect(within(liveRow).getAllByText('5', { selector: 'sup' }).length).toBeGreaterThan(0)
    const note = screen.getByText(/2026 is still registering/)
    expect(note.closest('li')).toHaveTextContent(/^5\./)
    expect(note.textContent).toContain(
      "Its retention is today's, against 2025's on that day (46.8%) rather than 2025's final (56.1%)."
    )
  })

  it('sorts by Retention and writes both columns into the CSV', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    render(<YearByYearTable years={YEARS} live={LIVE} retention={RETENTION_LIVE} />)
    const order = () =>
      screen
        .getAllByRole('row')
        .filter((r) => r.querySelector('td') !== null)
        .map((r) => r.querySelector('td')?.firstChild?.textContent)
    fireEvent.click(screen.getByRole('button', { name: /^%4/ }))
    expect(order()).toEqual(['2025', '2024', '2023', '2026'])

    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
    const [head, ...lines] = tsv.split('\n')
    expect(head!.split('\t').slice(-2)).toEqual(['Retention %', 'Retention change pts'])
    const live = lines.find((l) => l.startsWith('2026'))!.split('\t')
    expect(live.slice(-2)).toEqual(['50.2', '3.4'])
    const y2024 = lines.find((l) => l.startsWith('2024'))!.split('\t')
    expect(y2024.slice(-2)).toEqual(['55.2', '1.2'])
  })
})

// PM-4 A (owner, 2026-10-25; coordinator ruling on the #3304 scan): 2020 reads 'no camp' and is left off
// lines. Retention into a season nobody attended, and out of it (no base), is not a real 0%.
describe('Retention around a year with nobody enrolled', () => {
  const noCamp = {
    ...y(2020, 0),
    by_gender: [],
    new_vs_returning: {
      new_count: 0,
      returning_count: 0,
      new_percentage: 0,
      returning_percentage: 0,
    },
    total_cancelled: 1250,
    cancellation_rate: null,
  } as YearMetrics
  const GAP_YEARS = [y(2019, 2000), noCamp, y(2021, 1800), y(2022, 2000)]
  const GAP_RETENTION: RetentionTrendsResponse = {
    years: [
      { ...t(2019, 0), retention_rate: null, returned_count: 0 },
      { ...t(2020, 0), retention_rate: null, base_count: 0, returned_count: 0 },
      t(2021, 0.7),
    ],
    prior_basis: 'final',
  }

  it('has no retention, and no retention change, into or out of that year', () => {
    const rows = buildYearRows(GAP_YEARS, null, GAP_RETENTION)
    const at = (year: number) => rows.find((r) => r.year === year)!
    expect(at(2020).retention).toBeNull()
    expect(at(2020).retentionChange).toBeNull()
    expect(at(2021).retention).toBeNull()
    expect(at(2021).retentionChange).toBeNull()
    expect(at(2022).retention).toBeCloseTo(70, 5)
    expect(at(2022).retentionChange).toBeNull()
  })

  it("reads No camp in 2020's Retention cell, never 0.0%, and a dash the year after", () => {
    render(<YearByYearTable years={GAP_YEARS} live={null} retention={GAP_RETENTION} />)
    // Retention and Retention change are the last two cells
    const tail = (year: string) =>
      Array.from(screen.getByText(year).closest('tr')!.querySelectorAll('td'))
        .slice(-2)
        .map((td) => td.textContent)
    expect(tail('2020')).toEqual(['No camp', '—'])
    expect(tail('2021')).toEqual(['—', '—'])
    expect(tail('2022')).toEqual(['70.0%', '—'])
  })
})

describe('buildYearRows with one session or length picked', () => {
  const NEW = [y(2025, 0), y(2026, 48)]

  it('has no change for the first season it ran: a gain from nothing is no change', () => {
    const rows = buildYearRows(NEW, null, undefined, null, null, true)
    expect(rows[1]).toMatchObject({ total: 48, change: null, basis: null })
  })

  it('nor while that season is live and last year had nobody on the same day', () => {
    const live = { year: 2026, priorYear: 2025, priorTotal: 0, asOf: '2025-12-23' }
    expect(buildYearRows(NEW, live, undefined, null, null, true)[1]?.change).toBeNull()
  })

  it('with neither picked reads as before', () => {
    expect(buildYearRows(NEW, null)[1]?.change).toBe(48)
  })
})

describe('buildYearRows with a withheld year (MG-8)', () => {
  it("blanks the withheld row's change and retention change, never reading them against a final", () => {
    const rows = buildYearRows(YEARS, null, RETENTION_FINAL, 2026)
    const newest = rows.find((r) => r.year === 2026)!
    expect(newest.change).toBeNull()
    expect(newest.changePct).toBeNull()
    expect(newest.basis).toBeNull()
    expect(newest.retentionChange).toBeNull()
    expect(newest.retentionBasis).toBeNull()
    // The row's own figures stay
    expect(newest.total).toBe(1530)
  })

  it("keeps the live row's change when only retention has no comparison", () => {
    const rows = buildYearRows(YEARS, LIVE, { ...RETENTION_LIVE, prior_basis: 'unavailable' })
    const newest = rows.find((r) => r.year === 2026)!
    expect(newest.change).toBe(-20)
    expect(newest.retention).toBeCloseTo(50.2, 5)
    expect(newest.retentionChange).toBeNull()
    expect(rows.find((r) => r.year === 2025)!.retentionChange).toBeCloseTo(0.9, 5)
  })

  it('leaves every other row final to final', () => {
    const rows = buildYearRows(YEARS, null, RETENTION_FINAL, 2026)
    const earlier = rows.find((r) => r.year === 2025)!
    expect(earlier.change).toBe(40)
    expect(earlier.basis).toBe('final')
  })

  it('withholds nothing by default', () => {
    const rows = buildYearRows(YEARS, null, RETENTION_FINAL)
    expect(rows.find((r) => r.year === 2026)!.change).toBe(-150)
  })
})

describe('YearByYearTable alignment', () => {
  it('centres every figure column: header and value share one centre line, the Year column stays left', () => {
    render(<YearByYearTable years={YEARS} live={null} retention={RETENTION_LIVE} />)
    const headers = screen
      .getAllByRole('columnheader')
      .filter((h) => h.querySelector('button') !== null)
    const row = screen.getByText('2024').closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells).toHaveLength(headers.length)
    headers.forEach((h, i) => {
      const left = i === 0
      expect(h.className).toContain(left ? 'text-left' : 'text-center')
      expect(h.querySelector('button')!.className).toContain(
        left ? 'justify-start' : 'justify-center'
      )
      expect(cells[i]!.className).toContain(left ? 'font-medium' : 'text-center')
      expect(cells[i]!.className).not.toContain('text-right')
    })
  })
})
