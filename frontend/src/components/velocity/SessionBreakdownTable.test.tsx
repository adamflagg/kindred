import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SessionBreakdownTable } from './SessionBreakdownTable'
import type { VelocityCurve, PriorYearSessionSummary } from '../../types/velocity'

// Minimal VelocityCurve data for testing
function makeSession(overrides: Partial<VelocityCurve> = {}): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: 1000001,
    session_name: 'Session 1',
    gender: null,
    daily: [],
    weekly: [
      {
        week_start: '2026-01-05',
        week_end: '2026-01-11',
        week_label: 'Wk 1',
        week_number: 1,
        enrolled: 50,
        delta: 5,
        gross_enrolled: 55,
        weekly_new: 10,
        weekly_enrolled: 10,
        weekly_cancelled: 5,
        is_partial: false,
        days_in_week: 7,
      },
    ],
    ...overrides,
  }
}

describe('SessionBreakdownTable', () => {
  const defaultColumns = [
    {
      header: 'Session',
      accessor: (session: VelocityCurve) =>
        session.session_name ?? `Session ${session.session_cm_id}`,
    },
    {
      header: 'Enrolled',
      accessor: (session: VelocityCurve) => {
        const last = session.weekly[session.weekly.length - 1]
        return last?.enrolled.toLocaleString() ?? '-'
      },
      className: 'text-right',
    },
    {
      header: 'Weeks',
      accessor: (session: VelocityCurve) => session.weekly.length,
      className: 'text-right',
    },
  ]

  const defaultProps = {
    title: 'By session',
    sortedBySession: [makeSession()],
    priorSessionMap: new Map<number, PriorYearSessionSummary>(),
    columns: defaultColumns,
  }

  it('renders table headers from columns prop', () => {
    render(<SessionBreakdownTable {...defaultProps} />)
    expect(screen.getByText('Session')).toBeInTheDocument()
    expect(screen.getByText('Enrolled')).toBeInTheDocument()
    expect(screen.getByText('Weeks')).toBeInTheDocument()
  })

  it('has its title, the chips beside it and its buttons in one bar, on the edge of its card', () => {
    render(
      <SessionBreakdownTable {...defaultProps} exportFile="x.csv" beside={<span>2 ahead</span>} />
    )
    const bar = screen.getByRole('heading', { name: 'By session' }).closest('.border-b')
    expect(bar).toHaveClass('px-4')
    expect(bar).toContainElement(screen.getByText('2 ahead'))
    expect(bar).toContainElement(screen.getByRole('button', { name: 'Copy' }))
  })

  it('says what its figures compare under the last row, with one line between, and none without words', () => {
    const { rerender } = render(<SessionBreakdownTable {...defaultProps} notes={<p>a note</p>} />)
    expect(screen.getByRole('table').querySelector('tbody')).toHaveClass(
      '[&>tr:last-child>*]:border-b-0'
    )
    expect(screen.getByText('a note').parentElement).toHaveClass('border-t', 'px-4')
    rerender(<SessionBreakdownTable {...defaultProps} />)
    expect(screen.getByRole('table').parentElement?.nextElementSibling).toBeNull()
  })

  it('a column of bars stands 32px clear of the figures before it, its head too', () => {
    const bars = { header: 'vs 2025', accessor: () => '+3', className: 'text-left w-[250px]' }
    for (const exportFile of [undefined, 'x.csv']) {
      const { unmount } = render(
        <SessionBreakdownTable
          {...defaultProps}
          columns={[...defaultColumns, { ...bars, value: () => 3 }]}
          {...(exportFile === undefined ? {} : { exportFile })}
        />
      )
      const heads = screen.getAllByRole('columnheader')
      const cells = within(screen.getByText('+3').closest('tr')!).getAllByRole('cell')
      for (const row of [heads, cells]) {
        expect(row.at(-1)).toHaveClass('pl-8')
        for (const other of row.slice(0, -1)) expect(other).not.toHaveClass('pl-8')
      }
      unmount()
    }
  })

  it('renders one row per session', () => {
    const sessions = [
      makeSession({ session_cm_id: 1, session_name: 'Camp A' }),
      makeSession({ session_cm_id: 2, session_name: 'Camp B' }),
    ]
    render(<SessionBreakdownTable {...defaultProps} sortedBySession={sessions} />)
    expect(screen.getByText('Camp A')).toBeInTheDocument()
    expect(screen.getByText('Camp B')).toBeInTheDocument()
  })

  it('calls column accessors with correct data', () => {
    const accessor = vi.fn(() => 'test-value')
    const columns = [{ header: 'Test', accessor }]
    const session = makeSession()
    render(
      <SessionBreakdownTable {...defaultProps} sortedBySession={[session]} columns={columns} />
    )
    expect(accessor).toHaveBeenCalledWith(session, undefined)
    expect(screen.getByText('test-value')).toBeInTheDocument()
  })

  it('passes prior session data to column accessors', () => {
    const accessor = vi.fn(
      (_session: VelocityCurve, prior?: PriorYearSessionSummary) =>
        prior?.final_enrolled.toString() ?? 'no-prior'
    )
    const columns = [{ header: 'Prior', accessor }]
    const session = makeSession({ session_cm_id: 9100011, session_name: 'Session 1' })
    const priorSessionMap = new Map<number, PriorYearSessionSummary>([
      [
        9100011,
        {
          year: 2025,
          session_name: 'Session 1',
          session_cm_id: 1000001,
          enrolled_at_current_week: 40,
          final_enrolled: 48,
        },
      ],
    ])
    render(
      <SessionBreakdownTable
        {...defaultProps}
        sortedBySession={[session]}
        columns={columns}
        priorSessionMap={priorSessionMap}
      />
    )
    expect(screen.getByText('48')).toBeInTheDocument()
  })

  it('looks the prior session up by the row session_cm_id only, never by its name', () => {
    const accessor = (_session: VelocityCurve, prior?: PriorYearSessionSummary) =>
      prior ? `prior-${prior.final_enrolled}` : 'no-prior'
    const priorSessionMap = new Map<number, PriorYearSessionSummary>([
      [
        9100012,
        {
          year: 2025,
          session_name: 'Session 1',
          session_cm_id: 9100001,
          current_session_cm_id: 9100012,
          enrolled_at_current_week: 40,
          final_enrolled: 48,
        },
      ],
    ])
    render(
      <SessionBreakdownTable
        {...defaultProps}
        sortedBySession={[
          makeSession({ session_cm_id: 9100012, session_name: 'Session 2' }),
          makeSession({ session_cm_id: 9100013, session_name: 'Session 1' }),
        ]}
        columns={[{ header: 'Prior', accessor }]}
        priorSessionMap={priorSessionMap}
      />
    )
    expect(screen.getByText('prior-48')).toBeInTheDocument()
    expect(screen.getByText('no-prior')).toBeInTheDocument()
  })

  it('shows empty message when sortedBySession is empty', () => {
    render(<SessionBreakdownTable {...defaultProps} sortedBySession={[]} />)
    expect(screen.getByText('No session data available')).toBeInTheDocument()
  })

  it('applies className from column definitions', () => {
    const columns = [
      {
        header: 'Value',
        accessor: () => '42',
        className: 'text-right',
      },
    ]
    render(<SessionBreakdownTable {...defaultProps} columns={columns} />)
    const cell = screen.getByText('42')
    expect(cell.closest('td')).toHaveClass('text-right')
  })
})

describe('SessionBreakdownTable sort and CSV (#3207 PR 10)', () => {
  const week = makeSession().weekly[0]!
  const mk = (id: number, name: string, enrolled: number) =>
    makeSession({
      session_cm_id: id,
      session_name: name,
      weekly: [{ ...week, enrolled }],
    })
  const columns = [
    {
      header: 'Session',
      accessor: (s: VelocityCurve) => s.session_name,
      value: (s: VelocityCurve) => s.session_name,
    },
    {
      header: 'Enrolled',
      accessor: (s: VelocityCurve) => s.weekly.at(-1)?.enrolled,
      value: (s: VelocityCurve) => s.weekly.at(-1)?.enrolled ?? null,
      className: 'text-right',
    },
  ]
  const sessions = [mk(1, 'Session A', 10), mk(2, 'Session B', 30), mk(3, 'Session C', 20)]
  const names = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.querySelector('td')?.textContent)

  it('keeps date order until a click, then sorts a number column high to low and flips', () => {
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions}
        priorSessionMap={new Map()}
        columns={columns}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    expect(names()).toEqual(['Session A', 'Session B', 'Session C'])
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    expect(names()).toEqual(['Session B', 'Session C', 'Session A'])
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    expect(names()).toEqual(['Session A', 'Session C', 'Session B'])
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
  })

  it('a column that asks for its lowest first gets it on the first click, and flips', () => {
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions}
        priorSessionMap={new Map()}
        columns={[columns[0]!, { ...columns[1]!, lowestFirst: true }]}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    expect(names()).toEqual(['Session A', 'Session C', 'Session B'])
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    expect(names()).toEqual(['Session B', 'Session C', 'Session A'])
  })

  it('a column can be in the copy and the CSV alone', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions.slice(0, 1)}
        priorSessionMap={new Map()}
        columns={[
          { ...columns[0]!, total: { cell: 'All', value: 'All' } },
          {
            header: '2025',
            accessor: () => null,
            exportOnly: true,
            total: { cell: null, value: 7 },
          },
          columns[1]!,
        ]}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    expect(screen.getAllByRole('columnheader')).toHaveLength(2)
    expect(screen.getAllByRole('cell')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0]![0]).split(/\r?\n/)).toEqual([
      'Session\t2025\tEnrolled',
      'Session A\t\t10',
      'All\t7\t',
    ])
  })

  it('a sort stays with its column when the columns change, and goes when it does', () => {
    const table = (cols: typeof columns) => (
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions}
        priorSessionMap={new Map()}
        columns={cols}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    const weeks = { header: 'Weeks', accessor: () => 1, value: () => 1, className: 'text-right' }
    const { rerender } = render(table([columns[0]!, weeks, columns[1]!]))
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    rerender(table([columns[0]!, columns[1]!, weeks]))
    expect(names()).toEqual(['Session B', 'Session C', 'Session A'])
    expect(screen.getByRole('columnheader', { name: /^Enrolled/ })).toHaveAttribute(
      'aria-sort',
      'descending'
    )
    rerender(table([columns[0]!, weeks]))
    expect(names()).toEqual(['Session A', 'Session B', 'Session C'])
    expect(screen.getByRole('columnheader', { name: /^Session/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    )
  })

  it('with no session but a total to show, it is the total row and not the empty message', () => {
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={[]}
        priorSessionMap={new Map()}
        columns={[{ ...columns[0]!, total: { cell: 'All 2-week sessions', value: 'All' } }]}
      />
    )
    expect(screen.getByRole('cell', { name: 'All 2-week sessions' })).toBeInTheDocument()
    expect(screen.queryByText('No session data available')).toBeNull()
  })

  it('has no sort or export without a file name', () => {
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions}
        priorSessionMap={new Map()}
        columns={columns}
      />
    )
    expect(screen.queryByRole('button', { name: /download csv/i })).not.toBeInTheDocument()
  })

  it('a total row stays last whatever the sort, and is in the CSV', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(
      <SessionBreakdownTable
        title="By session"
        sortedBySession={sessions}
        priorSessionMap={new Map()}
        columns={[
          { ...columns[0]!, total: { cell: <b>All sessions</b>, value: 'All sessions' } },
          { ...columns[1]!, total: { cell: 55, value: 55 } },
          { header: 'Weeks', accessor: () => 1, value: () => 1 },
        ]}
        exportFile="2026-x-2026-10-15.csv"
      />
    )
    expect(names()).toEqual(['Session A', 'Session B', 'Session C', 'All sessions'])
    fireEvent.click(screen.getByRole('button', { name: /^Enrolled/ }))
    expect(names()).toEqual(['Session B', 'Session C', 'Session A', 'All sessions'])
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0]?.[0]).trim().split('\n').at(-1)?.trim()).toBe(
      'All sessions\t55'
    )
  })
})
