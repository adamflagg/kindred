/**
 * TDD tests for SessionBunkHeatmap component.
 *
 * Tests written FIRST before implementation.
 * The heatmap renders split sub-tables by gender area (Boys, Girls, AG).
 * Sessions sorted by date when sessionDateLookup provided.
 * Cells show retention percentages, color-coded by rate.
 * Missing session-bunk combos show "—".
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { act, render, screen, within, fireEvent } from '@testing-library/react'
import { bunkFile } from './bunkGrid'
import { csvFilename } from './exportFilename'
import { SessionBunkHeatmap } from './SessionBunkHeatmap'
import type { RetentionBySessionBunk } from '../../types/metrics'
import type { SessionDateLookup } from '../../utils/sessionUtils'
import type { BunkStaffInfo } from '../../hooks/useBunkStaff'

const sampleData: RetentionBySessionBunk[] = [
  { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
  { session: 'Session 1', bunk: 'B-2', base_count: 12, returned_count: 3, retention_rate: 0.25 },
  { session: 'Session 1', bunk: 'G-1', base_count: 10, returned_count: 5, retention_rate: 0.5 },
  { session: 'Session 2', bunk: 'B-1', base_count: 8, returned_count: 6, retention_rate: 0.75 },
  { session: 'Session 2', bunk: 'G-2', base_count: 9, returned_count: 1, retention_rate: 0.111 },
]

/**
 * Helper: get all tables within a specific section heading.
 * Sections are identified by their heading text (e.g., "Boys Cabins").
 */
function getTableInSection(sectionHeading: string) {
  const heading = screen.getByText(sectionHeading)
  // The table is the next sibling element after the heading within the section wrapper
  const section = heading.closest('[data-section]') as HTMLElement
  return within(section).getByRole('table')
}

function getRowHeaders(table: HTMLElement): string[] {
  const rows = within(table).getAllByRole('row')
  return rows.slice(1).map((row) => within(row).getByRole('rowheader').textContent)
}

function getColumnHeaders(table: HTMLElement): string[] {
  const headerRow = within(table).getAllByRole('row')[0]!
  return within(headerRow)
    .getAllByRole('columnheader')
    .map((th) => th.textContent)
}

describe('SessionBunkHeatmap CSV (#3207 PR 10)', () => {
  it('leaves Copy and Download CSV to the page, whose title names all three tables (463 a)', () => {
    render(<SessionBunkHeatmap data={sampleData} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('the file holds one row per session and bunk with data: boys, girls, all-gender, in cabin order', () => {
    const agBunk = { session: 'AG 2', bunk: 'AG-8', base_count: 3, returned_count: 1 }
    const file = bunkFile([{ ...agBunk, retention_rate: 1 / 3 }, ...sampleData], {}, 2026)
    expect(file).toEqual({
      filename: csvFilename(2026, 'Returning campers by bunk'),
      headers: ['Session', 'Bunk', 'Campers', 'Returned', 'Retention %'],
      rows: [
        ['Session 1', 'B-1', 10, 8, 80],
        ['Session 1', 'B-2', 12, 3, 25],
        ['Session 2', 'B-1', 8, 6, 75],
        ['Session 1', 'G-1', 10, 5, 50],
        ['Session 2', 'G-2', 9, 1, 11.1],
        ['AG 2', 'AG-8', 3, 1, 33.3],
      ],
    })
  })
})

describe('SessionBunkHeatmap', () => {
  it('renders session names as row headers in each section', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rowHeaders = getRowHeaders(boysTable)
    expect(rowHeaders).toContain('Session 1')
    expect(rowHeaders).toContain('Session 2')
  })

  it('renders bunk names as column headers within correct sections', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const boysTable = getTableInSection('Boys Cabins')
    const boysHeaders = getColumnHeaders(boysTable)
    expect(boysHeaders).toContain('B-1')
    expect(boysHeaders).toContain('B-2')
    expect(boysHeaders).not.toContain('G-1')
    expect(boysHeaders).not.toContain('G-2')

    const girlsTable = getTableInSection('Girls Cabins')
    const girlsHeaders = getColumnHeaders(girlsTable)
    expect(girlsHeaders).toContain('G-1')
    expect(girlsHeaders).toContain('G-2')
    expect(girlsHeaders).not.toContain('B-1')
  })

  it('sorts bunk columns naturally (numeric)', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-10', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 1', bunk: 'B-2', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
    ]
    render(<SessionBunkHeatmap data={data} />)

    const boysTable = getTableInSection('Boys Cabins')
    const bunkHeaders = getColumnHeaders(boysTable).filter((h) => h.startsWith('B-'))
    expect(bunkHeaders).toEqual(['B-1', 'B-2', 'B-10'])
  })

  it('shows retention percentages in correct cells', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')

    // Session 1 row in boys table: B-1=80.0%, B-2=25.0%
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    expect(session1Row).toBeDefined()

    const session1Cells = within(session1Row!).getAllByRole('cell')
    const session1Text = session1Cells.map((c) => c.textContent)
    expect(session1Text).toContain('80.0%')
    expect(session1Text).toContain('25.0%')
  })

  it('shows "—" for missing session-bunk combos', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const girlsTable = getTableInSection('Girls Cabins')
    const rows = within(girlsTable).getAllByRole('row')

    // Session 1 doesn't have G-2, Session 2 doesn't have G-1
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    expect(session1Row).toBeDefined()
    const session1Cells = within(session1Row!).getAllByRole('cell')
    expect(session1Cells.map((c) => c.textContent)).toContain('—')

    const session2Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 2'
    )
    expect(session2Row).toBeDefined()
    const session2Cells = within(session2Row!).getAllByRole('cell')
    expect(session2Cells.map((c) => c.textContent)).toContain('—')
  })

  it('shows retention stats in tooltip on cell hover', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    const cells = within(session1Row!).getAllByRole('cell')
    const b1Cell = cells.find((c) => c.textContent === '80.0%')

    fireEvent.mouseEnter(b1Cell!)

    // Portal tooltip shows retention stats
    expect(screen.getByText(/8 of 10 returned/)).toBeInTheDocument()
  })

  it('renders nothing when data is empty', () => {
    const { container } = render(<SessionBunkHeatmap data={[]} />)
    expect(container.firstChild).toBeNull()
  })

  it('renders a legend', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    expect(screen.getByText(/high/i)).toBeInTheDocument()
    expect(screen.getByText(/low/i)).toBeInTheDocument()
  })

  it('sorts sessions naturally by default', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 2', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 2a', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
    ]
    render(<SessionBunkHeatmap data={data} />)

    const boysTable = getTableInSection('Boys Cabins')
    const sessionNames = getRowHeaders(boysTable)
    expect(sessionNames).toEqual(['Session 1', 'Session 2', 'Session 2a'])
  })

  // ============================================================================
  // New tests: date-based sorting
  // ============================================================================

  it('sorts sessions by date when sessionDateLookup provided', () => {
    // Session 2a starts before Session 2 in this mock (date-wise)
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 2', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 2a', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
    ]
    const dateLookup: SessionDateLookup = {
      'Session 1': '2025-06-15',
      'Session 2': '2025-07-20',
      'Session 2a': '2025-07-10', // Starts before Session 2
    }
    render(<SessionBunkHeatmap data={data} sessionDateLookup={dateLookup} />)

    const boysTable = getTableInSection('Boys Cabins')
    const sessionNames = getRowHeaders(boysTable)
    expect(sessionNames).toEqual(['Session 1', 'Session 2a', 'Session 2'])
  })

  it('falls back to name-based sort when sessionDateLookup is empty', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 2', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 2a', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
    ]
    render(<SessionBunkHeatmap data={data} sessionDateLookup={{}} />)

    const boysTable = getTableInSection('Boys Cabins')
    const sessionNames = getRowHeaders(boysTable)
    expect(sessionNames).toEqual(['Session 1', 'Session 2', 'Session 2a'])
  })

  // ============================================================================
  // New tests: gender area splitting
  // ============================================================================

  it('splits bunks into Boys, Girls, and AG sections', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
      { session: 'Session 1', bunk: 'G-1', base_count: 10, returned_count: 5, retention_rate: 0.5 },
      {
        session: 'Session 1',
        bunk: 'AG-8',
        base_count: 10,
        returned_count: 7,
        retention_rate: 0.7,
      },
    ]
    render(<SessionBunkHeatmap data={data} />)

    // All three section headings should be present
    expect(screen.getByText('Boys Cabins')).toBeInTheDocument()
    expect(screen.getByText('Girls Cabins')).toBeInTheDocument()
    expect(screen.getByText('All-Gender Cabins')).toBeInTheDocument()

    // Three tables, one per section
    const tables = screen.getAllByRole('table')
    expect(tables).toHaveLength(3)

    // Each table has only its bunks
    const boysTable = getTableInSection('Boys Cabins')
    const boysHeaders = getColumnHeaders(boysTable)
    expect(boysHeaders).toContain('B-1')
    expect(boysHeaders).not.toContain('G-1')
    expect(boysHeaders).not.toContain('AG-8')

    const girlsTable = getTableInSection('Girls Cabins')
    const girlsHeaders = getColumnHeaders(girlsTable)
    expect(girlsHeaders).toContain('G-1')

    const agTable = getTableInSection('All-Gender Cabins')
    const agHeaders = getColumnHeaders(agTable)
    expect(agHeaders).toContain('AG-8')
  })

  it('never renders an Other Cabins section', () => {
    // Even if data contains bunks with non-standard prefixes, "Other Cabins"
    // should not appear. The backend filters to main/embedded/ag sessions,
    // and all valid bunks use B-*/G-*/AG-* naming.
    const dataWithOddBunk: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
      {
        session: 'Session 1',
        bunk: 'Staff-1',
        base_count: 5,
        returned_count: 3,
        retention_rate: 0.6,
      },
    ]
    render(<SessionBunkHeatmap data={dataWithOddBunk} />)

    expect(screen.queryByText('Other Cabins')).not.toBeInTheDocument()
  })

  it('omits AG section when no AG bunks', () => {
    // sampleData only has B-* and G-* bunks
    render(<SessionBunkHeatmap data={sampleData} />)

    expect(screen.getByText('Boys Cabins')).toBeInTheDocument()
    expect(screen.getByText('Girls Cabins')).toBeInTheDocument()
    expect(screen.queryByText('All-Gender Cabins')).not.toBeInTheDocument()
  })

  it('renders only one section when all bunks same prefix', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      { session: 'Session 1', bunk: 'B-2', base_count: 5, returned_count: 4, retention_rate: 0.8 },
      { session: 'Session 2', bunk: 'B-1', base_count: 5, returned_count: 2, retention_rate: 0.4 },
    ]
    render(<SessionBunkHeatmap data={data} />)

    expect(screen.getByText('Boys Cabins')).toBeInTheDocument()
    expect(screen.queryByText('Girls Cabins')).not.toBeInTheDocument()
    expect(screen.queryByText('All-Gender Cabins')).not.toBeInTheDocument()

    const tables = screen.getAllByRole('table')
    expect(tables).toHaveLength(1)
  })

  it('only shows sessions that have data in each section', () => {
    // Session 1 has boys and girls bunks, Session 2 only has boys
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
      { session: 'Session 1', bunk: 'G-1', base_count: 10, returned_count: 5, retention_rate: 0.5 },
      { session: 'Session 2', bunk: 'B-1', base_count: 8, returned_count: 6, retention_rate: 0.75 },
    ]
    render(<SessionBunkHeatmap data={data} />)

    // Boys table should show both sessions (both have boys data)
    const boysTable = getTableInSection('Boys Cabins')
    const boysRowHeaders = getRowHeaders(boysTable)
    expect(boysRowHeaders).toContain('Session 1')
    expect(boysRowHeaders).toContain('Session 2')

    // Girls table should only show Session 1 (Session 2 has no girls data)
    const girlsTable = getTableInSection('Girls Cabins')
    const girlsRowHeaders = getRowHeaders(girlsTable)
    expect(girlsRowHeaders).toContain('Session 1')
    expect(girlsRowHeaders).not.toContain('Session 2')
  })

  it('AG section shows only sessions with AG bunks', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
      { session: 'Session 2', bunk: 'B-1', base_count: 8, returned_count: 6, retention_rate: 0.75 },
      {
        session: 'Session 2',
        bunk: 'AG-8',
        base_count: 6,
        returned_count: 4,
        retention_rate: 0.67,
      },
      {
        session: 'Session 4',
        bunk: 'AG-8',
        base_count: 7,
        returned_count: 5,
        retention_rate: 0.71,
      },
      {
        session: 'Session 4',
        bunk: 'AG-10',
        base_count: 5,
        returned_count: 3,
        retention_rate: 0.6,
      },
    ]
    render(<SessionBunkHeatmap data={data} />)

    // AG section should only have Session 2 and Session 4 (not Session 1)
    const agTable = getTableInSection('All-Gender Cabins')
    const agRowHeaders = getRowHeaders(agTable)
    expect(agRowHeaders).toContain('Session 2')
    expect(agRowHeaders).toContain('Session 4')
    expect(agRowHeaders).not.toContain('Session 1')
  })

  // ============================================================================
  // Bunk column sort: Aleph/Bet before numbers
  // ============================================================================

  it('sorts Aleph before numbered bunks', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      {
        session: 'Session 1',
        bunk: 'B-Aleph',
        base_count: 5,
        returned_count: 4,
        retention_rate: 0.8,
      },
      { session: 'Session 1', bunk: 'B-2', base_count: 5, returned_count: 2, retention_rate: 0.4 },
    ]
    render(<SessionBunkHeatmap data={data} />)

    const boysTable = getTableInSection('Boys Cabins')
    const bunkHeaders = getColumnHeaders(boysTable).filter((h) => h.startsWith('B-'))
    expect(bunkHeaders).toEqual(['B-Aleph', 'B-1', 'B-2'])
  })

  it('sorts Bet after Aleph but before numbers', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'G-3', base_count: 5, returned_count: 3, retention_rate: 0.6 },
      {
        session: 'Session 1',
        bunk: 'G-Bet',
        base_count: 5,
        returned_count: 4,
        retention_rate: 0.8,
      },
      { session: 'Session 1', bunk: 'G-1', base_count: 5, returned_count: 2, retention_rate: 0.4 },
      {
        session: 'Session 1',
        bunk: 'G-Aleph',
        base_count: 5,
        returned_count: 3,
        retention_rate: 0.6,
      },
    ]
    render(<SessionBunkHeatmap data={data} />)

    const girlsTable = getTableInSection('Girls Cabins')
    const bunkHeaders = getColumnHeaders(girlsTable).filter((h) => h.startsWith('G-'))
    expect(bunkHeaders).toEqual(['G-Aleph', 'G-Bet', 'G-1', 'G-3'])
  })

  // ============================================================================
  // Cell-level staff hover tooltip (v3)
  // ============================================================================

  it('shows cursor-help on cells that have staff data', () => {
    const staffMap = new Map<string, BunkStaffInfo[]>()
    staffMap.set('Session 1|B-1', [{ name: 'Emma Johnson', personId: '12345' }])

    render(<SessionBunkHeatmap data={sampleData} bunkStaff={staffMap} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    expect(session1Row).toBeDefined()

    // The B-1 cell in Session 1 should have cursor-help (staff data exists)
    const cells = within(session1Row!).getAllByRole('cell')
    const b1Cell = cells.find((c) => c.textContent === '80.0%')
    expect(b1Cell).toBeDefined()
    expect(b1Cell!.className).toContain('cursor-help')
  })

  it('does not show cursor-help on cells without staff data', () => {
    const staffMap = new Map<string, BunkStaffInfo[]>()
    staffMap.set('Session 1|B-1', [{ name: 'Emma Johnson', personId: '12345' }])

    render(<SessionBunkHeatmap data={sampleData} bunkStaff={staffMap} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    expect(session1Row).toBeDefined()

    // The B-2 cell in Session 1 should NOT have cursor-help (no staff data)
    const cells = within(session1Row!).getAllByRole('cell')
    const b2Cell = cells.find((c) => c.textContent === '25.0%')
    expect(b2Cell).toBeDefined()
    expect(b2Cell!.className).not.toContain('cursor-help')
  })

  it('shows tooltip with staff on cell hover when staff data exists', () => {
    const staffMap = new Map<string, BunkStaffInfo[]>()
    staffMap.set('Session 1|B-1', [
      { name: 'Emma Johnson', personId: '12345' },
      { name: 'Liam Garcia', personId: '67890' },
    ])

    render(<SessionBunkHeatmap data={sampleData} bunkStaff={staffMap} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    const cells = within(session1Row!).getAllByRole('cell')
    const b1Cell = cells.find((c) => c.textContent === '80.0%')

    fireEvent.mouseEnter(b1Cell!)

    // Tooltip should show retention stats AND staff names
    expect(screen.getByText(/8 of 10 returned/)).toBeInTheDocument()
    expect(screen.getByText('Emma Johnson')).toBeInTheDocument()
    expect(screen.getByText('Liam Garcia')).toBeInTheDocument()
  })

  it('hides tooltip when mouse leaves cell', () => {
    render(<SessionBunkHeatmap data={sampleData} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    const cells = within(session1Row!).getAllByRole('cell')
    const b1Cell = cells.find((c) => c.textContent === '80.0%')

    fireEvent.mouseEnter(b1Cell!)
    expect(screen.getByText(/8 of 10 returned/)).toBeInTheDocument()

    fireEvent.mouseLeave(b1Cell!)
    expect(screen.queryByText(/8 of 10 returned/)).not.toBeInTheDocument()
  })

  it('shows retention-only tooltip on cells without staff', () => {
    const staffMap = new Map<string, BunkStaffInfo[]>()
    staffMap.set('Session 1|B-1', [{ name: 'Emma Johnson', personId: '12345' }])

    render(<SessionBunkHeatmap data={sampleData} bunkStaff={staffMap} />)

    const boysTable = getTableInSection('Boys Cabins')
    const rows = within(boysTable).getAllByRole('row')
    const session1Row = rows.find(
      (row) => within(row).queryByRole('rowheader')?.textContent === 'Session 1'
    )
    const cells = within(session1Row!).getAllByRole('cell')
    const b2Cell = cells.find((c) => c.textContent === '25.0%')

    fireEvent.mouseEnter(b2Cell!)

    // Retention stats shown, but no staff section
    expect(screen.getByText(/3 of 12 returned/)).toBeInTheDocument()
    expect(screen.queryByText('Emma Johnson')).not.toBeInTheDocument()
    expect(screen.queryByText('Staff')).not.toBeInTheDocument()
  })
})

describe('every cabin in view (464 a)', () => {
  const cabins = (prefix: string, count: number): RetentionBySessionBunk[] =>
    Array.from({ length: count }, (_, i) => ({
      session: 'Session 2',
      bunk: `${prefix}-${i + 1}`,
      base_count: 10,
      returned_count: 6,
      retention_rate: 0.6,
    }))
  /** A cabin takes 54px with the usual sides and 43 with the narrow ones, a session's name 110. */
  let boxWidth = 1200
  let resized: () => void = () => {}
  beforeEach(() => {
    boxWidth = 1200
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => boxWidth)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      const cells = [...this.querySelectorAll('tbody tr:first-child td')]
      const each = cells[0]?.classList.contains('px-[2.5px]') ? 43 : 54
      return Math.max(boxWidth, 110 + cells.length * each)
    })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          const before = resized
          resized = () => {
            before()
            callback()
          }
        }
        observe() {}
        disconnect() {}
      }
    )
  })
  afterEach(() => {
    resized = () => {}
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const cellsOf = (title: string) => [
    ...getTableInSection(title).querySelectorAll('td, th:not(:first-child)'),
  ]
  const narrow = (title: string) =>
    cellsOf(title).map((cell) =>
      cell.classList.contains(cell.tagName === 'TH' ? 'px-px' : 'px-[2.5px]')
    )

  it('the table whose cabins do not fit gets narrow cells, the others keep theirs', () => {
    render(<SessionBunkHeatmap data={[...cabins('B', 12), ...cabins('G', 25)]} />)
    expect(new Set(narrow('Girls Cabins'))).toEqual(new Set([true]))
    expect(new Set(narrow('Boys Cabins'))).toEqual(new Set([false]))
    for (const cell of cellsOf('Girls Cabins')) expect(cell).not.toHaveClass('px-2')
  })

  it('the names of the sessions keep their room', () => {
    render(<SessionBunkHeatmap data={cabins('G', 25)} />)
    for (const name of getTableInSection('Girls Cabins').querySelectorAll('th:first-child'))
      expect(name).toHaveClass('px-2', 'first:pl-4')
  })

  it('takes its usual cells back when the page gets wider', () => {
    render(<SessionBunkHeatmap data={cabins('G', 25)} />)
    boxWidth = 1500
    act(() => resized())
    expect(new Set(narrow('Girls Cabins'))).toEqual(new Set([false]))
    boxWidth = 1200
    act(() => resized())
    expect(new Set(narrow('Girls Cabins'))).toEqual(new Set([true]))
  })

  it('looks again when another season brings fewer cabins', () => {
    const { rerender } = render(<SessionBunkHeatmap data={cabins('G', 25)} />)
    rerender(<SessionBunkHeatmap data={cabins('G', 15)} />)
    expect(new Set(narrow('Girls Cabins'))).toEqual(new Set([false]))
  })
})
