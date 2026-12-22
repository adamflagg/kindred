import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WeeklyDeltaTable } from './WeeklyDeltaTable'
import type { WeeklyDataPoint } from '../../types/velocity'

function makeWeek(overrides: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint {
  return {
    week_start: '2026-01-05',
    week_end: '2026-01-11',
    week_label: 'Jan 5 - Jan 11',
    week_number: 1,
    enrolled: 50,
    delta: 5,
    data_source: 'snapshot',
    gross_enrolled: 55,
    weekly_new: 10,
    weekly_cancelled: 5,
    is_partial: false,
    days_in_week: 7,
    enrolled_boys: null,
    enrolled_girls: null,
    gross_enrolled_boys: null,
    gross_enrolled_girls: null,
    weekly_new_boys: null,
    weekly_new_girls: null,
    weekly_cancelled_boys: null,
    weekly_cancelled_girls: null,
    ...overrides,
  }
}

describe('WeeklyDeltaTable', () => {
  const defaultColumns = [
    {
      header: 'Change',
      accessor: (week: WeeklyDataPoint) => week.delta,
      className: 'text-right',
    },
    {
      header: 'Total',
      accessor: (week: WeeklyDataPoint) => week.enrolled,
      className: 'text-right',
    },
  ]

  const defaultProps = {
    weeks: [makeWeek()],
    priorWeekMap: null as Map<number, WeeklyDataPoint> | null,
    columns: defaultColumns,
  }

  it('renders table headers from columns prop', () => {
    render(<WeeklyDeltaTable {...defaultProps} />)
    expect(screen.getByText('Week')).toBeInTheDocument()
    expect(screen.getByText('Change')).toBeInTheDocument()
    expect(screen.getByText('Total')).toBeInTheDocument()
  })

  it('renders one row per week', () => {
    const weeks = [
      makeWeek({ week_number: 1, week_label: 'Week One' }),
      makeWeek({ week_number: 2, week_label: 'Week Two', week_start: '2026-01-12' }),
    ]
    render(<WeeklyDeltaTable {...defaultProps} weeks={weeks} />)
    expect(screen.getByText('Week One')).toBeInTheDocument()
    expect(screen.getByText('Week Two')).toBeInTheDocument()
  })

  it('shows week label from week data', () => {
    const weeks = [makeWeek({ week_label: 'Jan 5 - Jan 11' })]
    render(<WeeklyDeltaTable {...defaultProps} weeks={weeks} />)
    expect(screen.getByText('Jan 5 - Jan 11')).toBeInTheDocument()
  })

  it('highlights partial weeks with amber background', () => {
    const weeks = [makeWeek({ is_partial: true, days_in_week: 4 })]
    render(<WeeklyDeltaTable {...defaultProps} weeks={weeks} />)
    const row = screen.getByText('Jan 5 - Jan 11').closest('tr')
    expect(row).toHaveClass('bg-amber-50/50')
  })

  it('shows partial week indicator text', () => {
    const weeks = [makeWeek({ is_partial: true, days_in_week: 4 })]
    render(<WeeklyDeltaTable {...defaultProps} weeks={weeks} />)
    expect(screen.getByText('(4/7 days)')).toBeInTheDocument()
  })

  it('renders phase badge when phaseByWeek provided', () => {
    const phaseByWeek = new Map([[1, [{ phase: 'priority', label: 'Priority Registration' }]]])
    render(<WeeklyDeltaTable {...defaultProps} phaseByWeek={phaseByWeek} />)
    expect(screen.getByText('Priority')).toBeInTheDocument()
  })

  it('shows every opening that fell in a week', () => {
    const phaseByWeek = new Map([
      [
        1,
        [
          { phase: 'priority', label: 'Priority Registration' },
          { phase: 'early', label: 'Early Registration' },
        ],
      ],
    ])
    render(<WeeklyDeltaTable {...defaultProps} phaseByWeek={phaseByWeek} />)
    expect(screen.getByText('Priority')).toBeInTheDocument()
    expect(screen.getByText('Early')).toBeInTheDocument()
  })

  it('shows empty message when no weeks', () => {
    render(<WeeklyDeltaTable {...defaultProps} weeks={[]} />)
    expect(screen.getByText('No weekly data available')).toBeInTheDocument()
  })

  it('calls column accessors with week data', () => {
    const accessor = vi.fn(() => 'computed-value')
    const columns = [{ header: 'Custom', accessor }]
    const week = makeWeek()
    render(<WeeklyDeltaTable {...defaultProps} weeks={[week]} columns={columns} />)
    expect(accessor).toHaveBeenCalledWith(week, undefined)
    expect(screen.getByText('computed-value')).toBeInTheDocument()
  })

  it('passes prior week data to column accessors when available', () => {
    const accessor = vi.fn(
      (_week: WeeklyDataPoint, priorWeek?: WeeklyDataPoint) =>
        priorWeek?.enrolled.toString() ?? 'no-prior'
    )
    const columns = [{ header: 'Prior', accessor }]
    const week = makeWeek({ week_number: 1 })
    const priorWeek = makeWeek({ week_number: 1, enrolled: 42 })
    const priorWeekMap = new Map<number, WeeklyDataPoint>([[1, priorWeek]])
    render(
      <WeeklyDeltaTable
        {...defaultProps}
        weeks={[week]}
        columns={columns}
        priorWeekMap={priorWeekMap}
      />
    )
    expect(screen.getByText('42')).toBeInTheDocument()
  })

  it('applies className from column definitions', () => {
    const columns = [
      {
        header: 'Value',
        accessor: () => '99',
        className: 'text-right',
      },
    ]
    render(<WeeklyDeltaTable {...defaultProps} columns={columns} />)
    const cell = screen.getByText('99')
    expect(cell.closest('td')).toHaveClass('text-right')
  })
})

describe('WeeklyDeltaTable CSV (#3207 PR 10)', () => {
  it('offers Copy and Download CSV when given a file name, and keeps the weeks in time order', () => {
    render(
      <WeeklyDeltaTable
        weeks={[
          makeWeek({ week_label: 'Wk 1' }),
          makeWeek({ week_label: 'Wk 2', week_start: '2026-01-12' }),
        ]}
        priorWeekMap={null}
        columns={[{ header: 'Change', accessor: (w) => w.delta, value: (w) => w.delta }]}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Change/ })).not.toBeInTheDocument()
  })
})

describe('WeeklyDeltaTable first weeks', () => {
  const weeks = Array.from({ length: 14 }, (_, i) =>
    makeWeek({ week_number: i + 1, week_label: `Wk ${i + 1}`, week_start: `week-${i + 1}` })
  )
  const props = {
    weeks,
    priorWeekMap: null,
    columns: [
      {
        header: 'Total',
        accessor: (w: WeeklyDataPoint) => w.enrolled,
        value: (w: WeeklyDataPoint) => w.enrolled,
      },
    ],
  }

  it('shows the first weeks and opens the rest with one click', () => {
    render(<WeeklyDeltaTable {...props} firstWeeks={12} />)
    expect(screen.getByText('Wk 12')).toBeInTheDocument()
    expect(screen.queryByText('Wk 13')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show all 14 weeks' }))
    expect(screen.getByText('Wk 14')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show the first 12 weeks' }))
    expect(screen.queryByText('Wk 13')).not.toBeInTheDocument()
  })

  it('shows every week, and no button, without a limit or within it', () => {
    const { rerender } = render(<WeeklyDeltaTable {...props} />)
    expect(screen.getByText('Wk 14')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    rerender(<WeeklyDeltaTable {...props} firstWeeks={14} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('copies every week, shown or not', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    render(<WeeklyDeltaTable {...props} firstWeeks={12} exportFile="x.csv" />)
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
    expect(tsv.trim().split('\n')).toHaveLength(15)
  })
})

describe('WeeklyDeltaTable keeps the current week in view', () => {
  const make = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeWeek({ week_number: i, week_label: `Wk ${i}`, week_start: `week-${i}` })
    )
  const columns = [{ header: 'Total', accessor: (w: WeeklyDataPoint) => w.enrolled }]
  const labels = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.textContent ?? '')

  it('past week 11: weeks 0-11, the Show all row, then the current week', () => {
    render(
      <WeeklyDeltaTable
        weeks={make(16)}
        priorWeekMap={null}
        columns={columns}
        firstWeeks={12}
        currentWeek={15}
      />
    )
    const rows = labels()
    expect(rows).toHaveLength(14)
    expect(rows[0]).toContain('Wk 0')
    expect(rows[11]).toContain('Wk 11')
    expect(rows[12]).toContain('Show all 16 weeks')
    expect(rows[13]).toContain('Wk 15')
    fireEvent.click(screen.getByRole('button', { name: 'Show all 16 weeks' }))
    expect(labels().filter((r) => r.startsWith('Wk '))).toHaveLength(16)
    expect(labels()[15]).toContain('Wk 15')
    expect(screen.getByRole('button', { name: 'Show the first 12 weeks' })).toBeInTheDocument()
  })

  it('in week 7 nothing changes: the first 12 weeks and the button below the table', () => {
    render(
      <WeeklyDeltaTable
        weeks={make(8)}
        priorWeekMap={null}
        columns={columns}
        firstWeeks={12}
        currentWeek={7}
      />
    )
    expect(labels()).toHaveLength(8)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('a finished season has no current week, so it collapses as before', () => {
    render(
      <WeeklyDeltaTable weeks={make(16)} priorWeekMap={null} columns={columns} firstWeeks={12} />
    )
    expect(labels()).toHaveLength(12)
    expect(screen.queryByText('Wk 15')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show all 16 weeks' })).toBeInTheDocument()
  })
})
