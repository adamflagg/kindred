import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { YearMetrics } from '../../types/metrics'
import { YearByYearTable } from './YearByYearTable'
import { buildYearRows } from './yearByYearRows'
import { downloadCsv } from '../../utils/csvExport'

vi.mock('../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

function y(year: number, total: number, extra: Partial<YearMetrics> = {}): YearMetrics {
  return {
    year,
    total_enrolled: total,
    by_gender: [
      { gender: 'M', count: 40, percentage: 40 },
      { gender: 'F', count: total - 40, percentage: 60 },
    ],
    new_vs_returning: { new_count: 10, returning_count: total - 10, new_percentage: 10 },
    total_cancelled: 5,
    cancellation_rate: 1.2,
    has_cancellation_data: true,
    ...extra,
  } as YearMetrics
}

/** The table's year rows, top to bottom, without its two heading rows. */
const yearRows = () => screen.getAllByRole('row').filter((r) => r.querySelector('td') !== null)

const YEARS = [y(2023, 1600), y(2024, 1640), y(2025, 1680), y(2026, 1530)]
const LIVE = { year: 2026, priorYear: 2025, priorTotal: 1550, asOf: '2026-10-15' }

describe('buildYearRows (#66, #67)', () => {
  it('compares every row final to final, the first row with nothing', () => {
    const rows = buildYearRows(YEARS, null)
    expect(rows.map((r) => r.change)).toEqual([null, 40, 40, -150])
    expect(rows.every((r) => r.basis !== 'same point')).toBe(true)
  })

  it('compares the live season with last year at the same registration day, others final to final', () => {
    const rows = buildYearRows(YEARS, LIVE)
    const live = rows.find((r) => r.year === 2026)!
    expect(live.change).toBe(1530 - 1550)
    expect(live.basis).toBe('same point')
    expect(rows.find((r) => r.year === 2025)!.change).toBe(40)
  })
})

describe('YearByYearTable', () => {
  it('shows number and percent in the change column, e.g. ▲ +40 (+2.5%)', () => {
    render(<YearByYearTable years={YEARS} live={null} />)
    const row = screen.getByText('2024').closest('tr')!
    expect(within(row).getByText(/▲ \+40 \(\+2\.5%\)/)).toBeInTheDocument()
  })

  it('numbers the notes in order, and marks the live row with the note stated in the brief', () => {
    render(<YearByYearTable years={YEARS} live={LIVE} />)
    const note = screen.getByText(
      /2026 is still registering, so it is compared with 2025 at the same registration day \(Oct 15\)\. Earlier rows compare final to final\./
    )
    expect(note.closest('li')).toHaveTextContent(/^4\./)
    const liveRow = screen.getByText('2026').closest('tr')!
    expect(within(liveRow).getByText('4', { selector: 'sup' })).toBeInTheDocument()
  })

  it('has no live note when every row is a final', () => {
    render(<YearByYearTable years={YEARS} live={null} />)
    expect(screen.queryByText(/still registering/)).not.toBeInTheDocument()
  })

  it('sorts a number column high to low first, then flips; the year column runs oldest first', () => {
    render(<YearByYearTable years={YEARS} live={null} />)
    const order = () => yearRows().map((r) => r.querySelector('td')?.textContent)
    expect(order()).toEqual(['2023', '2024', '2025', '2026'])
    fireEvent.click(screen.getByRole('button', { name: /^Total/ }))
    expect(order()).toEqual(['2025', '2024', '2023', '2026'])
    fireEvent.click(screen.getByRole('button', { name: /^Total/ }))
    expect(order()).toEqual(['2026', '2023', '2024', '2025'])
  })

  it('offers Copy and Download CSV', () => {
    render(<YearByYearTable years={YEARS} live={null} />)
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
  })
})

describe('YearByYearTable gender identity (#2898)', () => {
  const identity = (fallback: number) =>
    y(2024, 100, {
      gender_fallback_count: fallback,
      by_gender: [
        { gender: 'Girl/woman', count: 60, percentage: 60 },
        { gender: 'Boy/man', count: 40, percentage: 40 },
      ],
    })

  it('heads the table with the identity groups, not Male and Female', () => {
    render(<YearByYearTable years={[identity(0)]} live={null} />)
    expect(screen.getByRole('button', { name: /^Girl\/woman/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Male/ })).not.toBeInTheDocument()
  })

  it('numbers the Gender note after the column notes, and after the live row note', () => {
    const { unmount } = render(<YearByYearTable years={[identity(7)]} live={null} />)
    expect(screen.getByText(/gender identity from CampMinder/).closest('li')?.textContent).toMatch(
      /^4/
    )
    unmount()
    render(<YearByYearTable years={[identity(7), y(2026, 100)]} live={LIVE} />)
    expect(screen.getByText(/gender identity from CampMinder/).closest('li')?.textContent).toMatch(
      /^5/
    )
  })

  it('adds no Gender note when every camper answered', () => {
    render(<YearByYearTable years={[identity(0)]} live={null} />)
    expect(screen.queryByText(/gender identity from CampMinder/)).not.toBeInTheDocument()
  })
})

describe('YearByYearTable — a year with nobody enrolled', () => {
  const noCamp = y(2020, 0, {
    by_gender: [],
    new_vs_returning: {
      new_count: 0,
      returning_count: 0,
      new_percentage: 0,
      returning_percentage: 0,
    },
    total_cancelled: 1250,
    cancellation_rate: null,
  })
  const YEARS_WITH_GAP = [y(2019, 2000), noCamp, y(2021, 1800)]

  it('says No camp in the rate cell, never 100%, and keeps the real cancelled count', () => {
    render(<YearByYearTable years={YEARS_WITH_GAP} live={null} />)
    const row = screen.getByText('2020').closest('tr')!
    expect(within(row).getAllByText('No camp')).toHaveLength(1)
    expect(within(row).queryByText(/^100(\.0)?%$/)).not.toBeInTheDocument()
    expect(within(row).getByText('1,250')).toBeInTheDocument()
  })

  it('uses plainer words when the view is a single session or duration', () => {
    render(<YearByYearTable years={YEARS_WITH_GAP} live={null} scoped />)
    const row = screen.getByText('2020').closest('tr')!
    expect(within(row).getAllByText('None enrolled')).toHaveLength(1)
    expect(within(row).queryByText('No camp')).not.toBeInTheDocument()
  })

  // On one line it is 97px wide: fifteen columns then scroll sideways at 1280 and at 1440
  it('lets "None enrolled" wrap, so the table still fits its card', () => {
    render(<YearByYearTable years={YEARS_WITH_GAP} live={null} scoped />)
    const row = screen.getByText('2020').closest('tr')!
    expect(within(row).getByText('None enrolled').closest('td')).toHaveClass('whitespace-normal')
    expect(screen.getByText('2021').closest('tr')!.querySelector('.whitespace-normal')).toBeNull()
  })

  it('leaves every other year as it was', () => {
    render(<YearByYearTable years={YEARS_WITH_GAP} live={null} />)
    const row = screen.getByText('2021').closest('tr')!
    expect(within(row).getByText('5')).toBeInTheDocument()
    expect(within(row).getByText('1.2%')).toBeInTheDocument()
    expect(within(row).queryByText('No camp')).not.toBeInTheDocument()
  })

  it('flags the row for the builder, with its cancelled count and no rate', () => {
    const rows = buildYearRows(YEARS_WITH_GAP, null)
    const row = rows.find((r) => r.year === 2020)!
    expect(row.noEnrollment).toBe(true)
    expect(row.cancelled).toBe(1250)
    expect(row.cancelPct).toBeNull()
    expect(rows.find((r) => r.year === 2021)!.noEnrollment).toBe(false)
  })
})

describe('YearByYearTable: one line per row, under four group headings', () => {
  const answered = (year: number) =>
    y(year, 100, {
      by_gender: [
        { gender: 'Girl/woman', count: 50, percentage: 50 },
        { gender: 'Boy/man', count: 40, percentage: 40 },
        { gender: 'Self-described', count: 6, percentage: 6 },
        { gender: 'Prefer not to answer', count: 3, percentage: 3 },
        { gender: 'not given', count: 1, percentage: 1 },
      ],
    })
  const heads = (row: number) =>
    within(screen.getAllByRole('row')[row]!)
      .getAllByRole('columnheader')
      .map((h) => h.textContent.replace(/[↕↑↓\d]/g, '').trim())

  it('groups the columns, with short names under each group', () => {
    render(<YearByYearTable years={[answered(2024)]} live={null} />)
    expect(heads(0)).toEqual(['Enrollment', 'Gender identity', 'Cancelled'])
    expect(heads(1)).toEqual([
      'Year',
      'Total',
      'vs final',
      'New',
      'Returning',
      'New %',
      'Girl/woman',
      'Boy/man',
      'Another',
      'No answer',
      'Count',
      '%',
    ])
  })

  it('leaves the gender heading out when no year has a gender split', () => {
    render(<YearByYearTable years={[y(2024, 0, { by_gender: [] })]} live={null} />)
    expect(heads(0)).toEqual(['Enrollment', 'Cancelled'])
  })

  it('says who is in Another identity, not the names of the groups', () => {
    render(<YearByYearTable years={[answered(2024), answered(2025)]} live={null} />)
    const note = screen.getByText(/Every label stays separate/)
    expect(note).toHaveTextContent(
      'Another identity = Self-described 12. No answer = Prefer not to answer + Not given.'
    )
  })

  it('keeps the full column names in the download', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    render(<YearByYearTable years={[answered(2024)]} live={null} />)
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const head = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0].split('\n')[0]!
    expect(head.split('\t').slice(-4)).toEqual([
      'Another identity',
      'No answer',
      'Cancelled',
      'Cancel %',
    ])
  })
})

describe('a year whose neighbour cancelled a session (owner, Jan 1, 2027)', () => {
  const taste = { cm_id: 1000401, name: 'Taste of Camp', session_type: 'embedded', campers: null }
  // Taste of Camp 90, cancelled, 100; the rest 900, 950, 1,000
  const CAMP = [
    y(2023, 990),
    y(2024, 950, {
      not_compared: { prior: [taste] },
      beside_last: { this_year: 950, last_year: 900 },
    }),
    y(2025, 1100, {
      not_compared: { this_year: [taste] },
      beside_last: { this_year: 1000, last_year: 950 },
    }),
  ]

  it('keeps each total, and compares the sessions both years ran', () => {
    const rows = buildYearRows(CAMP, null)
    expect(rows.map((r) => r.total)).toEqual([990, 950, 1100])
    expect(rows.map((r) => r.change)).toEqual([null, 50, 50])
  })

  it('does the same on the live row, whose last year already leaves it out', () => {
    const rows = buildYearRows(CAMP, {
      year: 2025,
      priorYear: 2024,
      priorTotal: 940,
      asOf: '2024-12-31',
    })
    expect(rows.at(-1)!.change).toBe(60)
  })

  it('says so under the table', () => {
    const { container } = render(<YearByYearTable years={CAMP} live={null} />)
    expect(container).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2024, so it is in no change next to that year.'
    )
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    expect(vi.mocked(downloadCsv).mock.lastCall![0]).toMatch(
      /\n"Not compared: Taste of Camp was cancelled in 2024, [^\n]*"$/
    )
  })

  it('shows dashes for a year camp cancelled whole, and no change on either side of it', () => {
    const years = [
      y(2019, 900),
      y(2020, 0, {
        cancelled_in_view: true,
        not_compared: { cancelled_seasons: [2020], nothing_left: true },
      }),
      y(2021, 800, { not_compared: { cancelled_seasons: [2020], nothing_left: true } }),
    ]
    expect(buildYearRows(years, null).map((r) => r.change)).toEqual([null, null, null])
    const { container } = render(<YearByYearTable years={years} live={null} />)
    const cells = within(screen.getByText('2020').closest('tr')!)
      .getAllByRole('cell')
      .map((c) => c.textContent)
    expect(new Set(cells.slice(1))).toEqual(new Set(['—']))
    expect(container.textContent.match(/2020 is not compared/g)).toHaveLength(1)
  })
})
