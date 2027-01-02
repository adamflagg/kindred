/**
 * Tests for ComparisonSummaryTable component.
 *
 * TDD: Tests written first to define expected rendering behavior.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { WaitingScope } from '../../kit/WaitingLine'
import { ComparisonSummaryTable } from './ComparisonSummaryTable'

describe('ComparisonSummaryTable', () => {
  it('renders title and year headers', () => {
    render(
      <ComparisonSummaryTable
        title="Gender Breakdown"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[{ name: 'Male', value: 50 }]}
        compareData={[{ name: 'Male', value: 45 }]}
      />
    )

    expect(screen.getByText('Gender Breakdown')).toBeInTheDocument()
    expect(screen.getByText('2025')).toBeInTheDocument()
    expect(screen.getByText('2024')).toBeInTheDocument()
    expect(screen.getByText('Change')).toBeInTheDocument()
  })

  it('renders merged rows with delta values', () => {
    render(
      <ComparisonSummaryTable
        title="Test"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[
          { name: 'Male', value: 50 },
          { name: 'Female', value: 60 },
        ]}
        compareData={[
          { name: 'Male', value: 45 },
          { name: 'Female', value: 70 },
        ]}
      />
    )

    // Row labels
    expect(screen.getByText('Male')).toBeInTheDocument()
    expect(screen.getByText('Female')).toBeInTheDocument()

    // Values
    expect(screen.getByText('50')).toBeInTheDocument()
    expect(screen.getByText('45')).toBeInTheDocument()
    expect(screen.getByText('60')).toBeInTheDocument()
    expect(screen.getByText('70')).toBeInTheDocument()
  })

  it('renders NEW indicator for items only in primary year', () => {
    render(
      <ComparisonSummaryTable
        title="Test"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[{ name: 'New Grade', value: 10 }]}
        compareData={[]}
      />
    )

    expect(screen.getByText('New Grade')).toBeInTheDocument()
    expect(screen.getByText('NEW')).toBeInTheDocument()
  })

  it('renders GONE indicator for items only in comparison year', () => {
    render(
      <ComparisonSummaryTable
        title="Test"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[]}
        compareData={[{ name: 'Old Grade', value: 5 }]}
      />
    )

    expect(screen.getByText('Old Grade')).toBeInTheDocument()
    expect(screen.getByText('GONE')).toBeInTheDocument()
  })

  it('renders empty state when both datasets are empty', () => {
    render(
      <ComparisonSummaryTable
        title="Test"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[]}
        compareData={[]}
      />
    )

    expect(screen.getByText('No data to compare')).toBeInTheDocument()
  })

  describe('sentiment prop', () => {
    it('should use green for positive change by default', () => {
      const { container } = render(
        <ComparisonSummaryTable
          title="Test"
          primaryYear={2025}
          compareYear={2024}
          primaryData={[{ name: 'Total', value: 50 }]}
          compareData={[{ name: 'Total', value: 40 }]}
        />
      )

      // Positive change cell is the good delta token, forest (#3207 PR 8, ruling #16)
      const changeCells = container.querySelectorAll('td')
      const changeCell = Array.from(changeCells).find((td) => td.textContent.includes('+10'))
      expect(changeCell).toHaveClass('text-forest-700')
    })

    it('should swap colors with sentiment="inverse" — positive becomes red', () => {
      const { container } = render(
        <ComparisonSummaryTable
          title="Cancellations"
          primaryYear={2025}
          compareYear={2024}
          primaryData={[{ name: 'Total', value: 50 }]}
          compareData={[{ name: 'Total', value: 40 }]}
          sentiment="inverse"
        />
      )

      const changeCells = container.querySelectorAll('td')
      const changeCell = Array.from(changeCells).find((td) => td.textContent.includes('+10'))
      expect(changeCell).toHaveClass('text-red-700')
    })

    it('should swap colors with sentiment="inverse" — negative becomes forest', () => {
      const { container } = render(
        <ComparisonSummaryTable
          title="Cancellations"
          primaryYear={2025}
          compareYear={2024}
          primaryData={[{ name: 'Total', value: 30 }]}
          compareData={[{ name: 'Total', value: 40 }]}
          sentiment="inverse"
        />
      )

      const changeCells = container.querySelectorAll('td')
      const changeCell = Array.from(changeCells).find((td) => td.textContent.includes('\u221210'))
      expect(changeCell).toHaveClass('text-forest-700')
    })

    it('should use grey with sentiment="neutral" (ruling #17: New Campers goes grey)', () => {
      const { container } = render(
        <ComparisonSummaryTable
          title="New Campers"
          primaryYear={2025}
          compareYear={2024}
          primaryData={[{ name: 'Total', value: 50 }]}
          compareData={[{ name: 'Total', value: 40 }]}
          sentiment="neutral"
        />
      )

      const changeCells = container.querySelectorAll('td')
      const changeCell = Array.from(changeCells).find((td) => td.textContent.includes('+10'))
      expect(changeCell).toHaveClass('text-muted-foreground')
    })
  })

  describe('compareName display', () => {
    it('should show "(was: X)" when compareName is set via matchKey merge', () => {
      render(
        <ComparisonSummaryTable
          title="Session Enrollment"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[{ name: 'Starter Camp 1', value: 50, id: '1000001' }]}
          compareData={[{ name: 'Starter Camp', value: 45, id: '1000001' }]}
          matchKey="id"
        />
      )

      // Primary name should be shown
      expect(screen.getByText('Starter Camp 1')).toBeInTheDocument()
      // Should show the compare year's different name
      expect(screen.getByText('(was: Starter Camp)')).toBeInTheDocument()
    })

    it('should NOT show "(was: X)" when names are the same', () => {
      render(
        <ComparisonSummaryTable
          title="Session Enrollment"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[{ name: 'Session 2', value: 80, id: '1000002' }]}
          compareData={[{ name: 'Session 2', value: 75, id: '1000002' }]}
          matchKey="id"
        />
      )

      expect(screen.getByText('Session 2')).toBeInTheDocument()
      expect(screen.queryByText(/was:/)).not.toBeInTheDocument()
    })
  })

  describe('categoryLabel prop', () => {
    it('renders "Category" as default column header', () => {
      render(
        <ComparisonSummaryTable
          title="Test Table"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[{ name: 'Item A', value: 10 }]}
          compareData={[{ name: 'Item A', value: 8 }]}
        />
      )

      expect(screen.getByText('Category')).toBeInTheDocument()
    })

    it('renders custom categoryLabel as column header', () => {
      render(
        <ComparisonSummaryTable
          title="Session Enrollment Comparison"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[{ name: 'Session 2', value: 100 }]}
          compareData={[{ name: 'Session 2', value: 90 }]}
          categoryLabel="Session"
        />
      )

      expect(screen.getByText('Session')).toBeInTheDocument()
      expect(screen.queryByText('Category')).not.toBeInTheDocument()
    })
  })

  describe('NEW/GONE (0) annotations removed', () => {
    it('does NOT render (0) annotation on NEW rows', () => {
      render(
        <ComparisonSummaryTable
          title="Test"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[{ name: 'New Item', value: 50 }]}
          compareData={[]}
        />
      )

      expect(screen.getByText('NEW')).toBeInTheDocument()
      expect(screen.queryByText('(0)')).not.toBeInTheDocument()
    })

    it('does NOT render (0) annotation on GONE rows', () => {
      render(
        <ComparisonSummaryTable
          title="Test"
          primaryYear={2026}
          compareYear={2025}
          primaryData={[]}
          compareData={[{ name: 'Gone Item', value: 50 }]}
        />
      )

      expect(screen.getByText('GONE')).toBeInTheDocument()
      expect(screen.queryByText('(0)')).not.toBeInTheDocument()
    })
  })

  it('merges by matchKey when names differ between years', () => {
    render(
      <ComparisonSummaryTable
        title="Session Enrollment"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[
          { name: '2026 Starter Camp 1', value: 50, id: '1000001' },
          { name: '2026 Session 2', value: 80, id: '1000002' },
        ]}
        compareData={[
          { name: '2025 Starter Camp', value: 45, id: '1000001' },
          { name: '2025 Session 2', value: 75, id: '1000002' },
        ]}
        matchKey="id"
      />
    )

    // Should display primary year's name
    expect(screen.getByText('2026 Starter Camp 1')).toBeInTheDocument()
    expect(screen.getByText('2026 Session 2')).toBeInTheDocument()
    // Should NOT show compare year's different name as a separate row
    expect(screen.queryByText('2025 Starter Camp')).not.toBeInTheDocument()
    // Values should be present
    expect(screen.getByText('50')).toBeInTheDocument()
    expect(screen.getByText('45')).toBeInTheDocument()
  })
})

describe('ComparisonSummaryTable sortable (#3207 PR 10)', () => {
  const props = {
    title: 'Session Enrollment Comparison',
    primaryYear: 2026,
    compareYear: 2025,
    primaryData: [
      { name: 'Session A', value: 10 },
      { name: 'Session B', value: 30 },
      { name: 'Session C', value: 20 },
    ],
    compareData: [
      { name: 'Session A', value: 12 },
      { name: 'Session B', value: 25 },
      { name: 'Session C', value: 20 },
    ],
  }
  const names = () =>
    screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.querySelector('td')?.textContent)

  it('sorts a number column high to low, then flips', () => {
    render(<ComparisonSummaryTable {...props} sortable />)
    expect(names()).toEqual(['Session A', 'Session B', 'Session C'])
    fireEvent.click(screen.getByRole('button', { name: /^2026/ }))
    expect(names()).toEqual(['Session B', 'Session C', 'Session A'])
    fireEvent.click(screen.getByRole('button', { name: /^2026/ }))
    expect(names()).toEqual(['Session A', 'Session C', 'Session B'])
  })

  it('adds Copy and Download CSV only when sortable', () => {
    const { unmount } = render(<ComparisonSummaryTable {...props} sortable />)
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    unmount()
    render(<ComparisonSummaryTable {...props} />)
    expect(screen.queryByRole('button', { name: /download csv/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^2026/ })).not.toBeInTheDocument()
  })
})

describe('ComparisonSummaryTable: lines, and what closes it (owner, 2027-01-01)', () => {
  const props = {
    title: 'Gender Comparison',
    primaryYear: 2026,
    compareYear: 2025,
    primaryData: [
      { name: 'Girl/woman', value: 50 },
      { name: 'Boy/man', value: 40 },
    ],
    compareData: [
      { name: 'Girl/woman', value: 45 },
      { name: 'Boy/man', value: 44 },
    ],
  }
  const cells = (container: HTMLElement) => [...container.querySelectorAll('th, td')]
  const ruled = (container: HTMLElement) =>
    cells(container).filter((cell) => cell.classList.contains('border-l')).length

  it.each([false, true])('has no line between its columns (sortable: %s)', (sortable) => {
    // owner, 2027-01-01 (449 a)
    const { container } = render(
      <ComparisonSummaryTable {...props} sortable={sortable} totalLabel="All" />
    )
    expect(cells(container).length).toBeGreaterThan(8)
    expect(ruled(container)).toBe(0)
  })

  it('its figures stand at the same places in every comparison: 38, 16, 24 and 22% of the width', () => {
    const { container } = render(<ComparisonSummaryTable {...props} />)
    expect([...container.querySelectorAll('col')].map((col) => col.style.width)).toEqual([
      '38%',
      '16%',
      '24%',
      '22%',
    ])
  })

  const OPEN = '[&>tr:last-child>*]:border-b-0'
  it("a note under the last row brings its own line, so the row's line goes", () => {
    const { container } = render(<ComparisonSummaryTable {...props} footer={<p>a note</p>} />)
    expect(container.querySelector('tbody')).toHaveClass(OPEN)
  })

  it("ends on its card's own line, never on two", () => {
    // owner, 2027-01-01, on Trends: "a line at the bottom of the table and another line under it"
    const { container } = render(<ComparisonSummaryTable {...props} />)
    expect(container.querySelector('tbody')).toHaveClass(OPEN)
  })

  it("keeps the last row's line over a total", () => {
    const { container } = render(
      <ComparisonSummaryTable {...props} totalLabel="All" footer={<p>a note</p>} />
    )
    expect(container.querySelector('tbody')).not.toHaveClass(OPEN)
  })
})

describe('ComparisonSummaryTable footer (#2898)', () => {
  it('renders the footer under the table', () => {
    render(
      <ComparisonSummaryTable
        title="Gender Comparison"
        primaryYear={2018}
        compareYear={2017}
        primaryData={[{ name: 'Girl/woman', value: 50 }]}
        compareData={[{ name: 'Girl/woman', value: 45 }]}
        footer={<p>a note line</p>}
      />
    )
    expect(screen.getByText('a note line')).toBeInTheDocument()
  })

  it('shows a colour swatch per row when given a colour map', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="Gender Comparison"
        primaryYear={2018}
        compareYear={2017}
        primaryData={[{ name: 'Girl/woman', value: 50 }]}
        compareData={[{ name: 'Girl/woman', value: 45 }]}
        colorMap={{ 'Girl/woman': '#d9266b' }}
      />
    )
    const swatch = [...container.querySelectorAll<HTMLElement>('[style]')].find(
      (el) => el.style.backgroundColor !== ''
    )
    expect(swatch?.style.backgroundColor).toBe('rgb(217, 38, 107)')
  })

  it('tells apart two rows of one name: a session that is new, and the one of that name it no longer continues', () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const table = (value: number) => (
      <ComparisonSummaryTable
        title="Session"
        primaryYear={2027}
        compareYear={2026}
        primaryData={[{ name: 'Session A', key: '2027:9100001', value }]}
        compareData={[{ name: 'Session A', key: '2026:9100001', value: 45 }]}
        matchKey="key"
      />
    )
    const { rerender } = render(table(50))
    rerender(table(51))
    expect(screen.getAllByText('Session A')).toHaveLength(2)
    expect(warned).not.toHaveBeenCalled()
    warned.mockRestore()
  })

  // NEW and GONE on a table whose rows carry a pair key come from whether the row has a match, never from a 0.
  describe('rows paired by a key', () => {
    const paired = (primary: number | null, compare: number | null) =>
      render(
        <ComparisonSummaryTable
          title="Cancellations by Session Comparison"
          primaryYear={2027}
          compareYear={2026}
          matchKey="pairKey"
          primaryData={
            primary === null ? [] : [{ name: 'Session 2', value: primary, pairKey: 'a' }]
          }
          compareData={
            compare === null ? [] : [{ name: 'Session 2', value: compare, pairKey: 'a' }]
          }
        />
      )

    it('a pair with 0 this season reads its drop, not GONE', () => {
      paired(0, 6)
      expect(screen.queryByText('GONE')).not.toBeInTheDocument()
      expect(screen.getByText('\u22126')).toBeInTheDocument()
    })

    it('a pair with 0 last season reads its rise, not NEW', () => {
      paired(4, 0)
      expect(screen.queryByText('NEW')).not.toBeInTheDocument()
      expect(screen.getByText('+4')).toBeInTheDocument()
    })

    it('a session only one season ran is still NEW or GONE', () => {
      const { unmount } = paired(4, null)
      expect(screen.getByText('NEW')).toBeInTheDocument()
      unmount()
      paired(null, 6)
      expect(screen.getByText('GONE')).toBeInTheDocument()
    })
  })

  it("a row's own words stand in for GONE, and its place and its change in the file stay", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(
      <ComparisonSummaryTable
        title="Cancellations by Session Comparison"
        primaryYear={2027}
        compareYear={2026}
        matchKey="pairKey"
        sortable
        primaryData={[{ name: 'Session 3', value: 4, pairKey: 'a' }]}
        compareData={[
          { name: 'Session 3', value: 1, pairKey: 'a' },
          { name: 'Session 4', value: 6, pairKey: 'b', unmatched: 'another length in 2027' },
        ]}
      />
    )
    expect(screen.getByText('another length in 2027')).toBeInTheDocument()
    expect(screen.queryByText('GONE')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    const first = screen.getAllByRole('row').map((r) => r.firstElementChild?.textContent)
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0]?.[0])).toMatch(/Session 4\t0\t6\t-6/)
    expect(first.slice(1)).toEqual(['Session 4', 'Session 3'])
  })

  describe('a split carried on one row', () => {
    const renderSplit = () =>
      render(
        <ComparisonSummaryTable
          title="Session Enrollment Comparison"
          primaryYear={2027}
          compareYear={2026}
          sortable
          matchKey="pairKey"
          categoryLabel="Session"
          primaryData={[
            {
              name: 'Session 3 North',
              value: 41,
              pairKey: 'a',
              compared: 84,
              note: '84 together with Session 3 South',
            },
            {
              name: 'Session 3 South',
              value: 50,
              pairKey: 'b',
              skipChange: true,
              note: 'counted with Session 3 North',
            },
          ]}
          compareData={[{ name: 'Session 3 North', value: 63, pairKey: 'a' }]}
        />
      )

    it("reads the change from the campers together and says so in Today's words", () => {
      renderSplit()
      const north = screen.getByText('Session 3 North').closest('tr')!
      expect(north).toHaveTextContent('+21')
      expect(north).toHaveTextContent('(+33.3%)')
      expect(north).toHaveTextContent('84 together with Session 3 South')
    })

    it('shows the other part without NEW or a change', () => {
      renderSplit()
      const south = screen.getByText('Session 3 South').closest('tr')!
      expect(south).toHaveTextContent('counted with Session 3 North')
      expect(south).not.toHaveTextContent('NEW')
      expect(south).toHaveTextContent('—')
    })

    it('writes the same words and figures on the export', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      renderSplit()
      fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
      await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
      const lines = String(writeText.mock.calls[0]?.[0]).split('\n')
      expect(lines).toContain(
        'Session 3 North (84 together with Session 3 South)\t41\t63\t21\t33.3'
      )
      expect(lines).toContain('Session 3 South (counted with Session 3 North)\t50\t\t\t')
    })
  })

  it("shows the breakdown of last year's figure when sessions were added to it, as Today does", () => {
    render(
      <ComparisonSummaryTable
        title="Session Enrollment Comparison"
        primaryYear={2027}
        compareYear={2026}
        primaryData={[{ name: 'Session 2', value: 60, pairKey: 'a' }]}
        compareData={[
          {
            name: 'Session 2',
            value: 85,
            pairKey: 'a',
            priorParts: [
              { name: 'Session 2', prior: 55, folded: false },
              { name: 'Session 2a', prior: 30, folded: true },
            ],
          },
        ]}
        matchKey="pairKey"
      />
    )
    fireEvent.focus(screen.getByRole('button', { name: '85' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent('2026: Session 2 55 · 2a 30')
  })
  describe('a length table (unmatched words, sessions counted, total row)', () => {
    const lengths = (extra = {}) => (
      <ComparisonSummaryTable
        title="Length Enrollment Comparison"
        primaryYear={2027}
        compareYear={2026}
        categoryLabel="Length"
        sortable
        unmatchedWords={{ primaryOnly: 'no match', compareOnly: 'not run' }}
        totalLabel="At Camp"
        primaryData={[
          { name: '2-week', value: 142, sessions: 'Session 2 · Session 3' },
          { name: '2.5-week', value: 58, sessions: 'Session 5' },
        ]}
        compareData={[
          { name: '2-week', value: 118, sessions: 'Session 2 · Session 5' },
          { name: '3-week', value: 40, sessions: 'Session 4' },
        ]}
        {...extra}
      />
    )

    it('says "no match" and "not run" instead of NEW and GONE, with no gain or loss', () => {
      render(lengths())
      expect(screen.getByText('no match')).toBeInTheDocument()
      expect(screen.getByText('not run')).toBeInTheDocument()
      expect(screen.queryByText('NEW')).not.toBeInTheDocument()
      expect(screen.queryByText('GONE')).not.toBeInTheDocument()
    })

    it("names this year's sessions under the length and last year's under its figure", () => {
      render(lengths())
      expect(screen.getByText('Session 2 · Session 3')).toBeInTheDocument()
      expect(screen.getByText('Session 2 · Session 5')).toBeInTheDocument()
      expect(screen.getByText('Session 4')).toBeInTheDocument()
    })

    it('adds a total row that adds the rows up, with its change', () => {
      render(lengths())
      const row = screen.getByText('At Camp').closest('tr') as HTMLElement
      expect(row).toHaveTextContent('200')
      expect(row).toHaveTextContent('158')
      expect(row).toHaveTextContent('+42')
    })

    it('greys the total with its rows while sign-ups wait for approval', () => {
      const totalChange = () =>
        (screen.getByText('At Camp').closest('tr') as HTMLElement).lastElementChild
      const { unmount } = render(lengths())
      expect(totalChange()?.className).toContain('text-forest-700')
      unmount()
      render(<WaitingScope on>{lengths()}</WaitingScope>)
      expect(totalChange()?.className).not.toMatch(/text-(forest|red)-/)
      expect(totalChange()?.className).toContain('text-muted-foreground')
    })

    it('writes the sessions, the words and the total on the export', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      render(lengths())
      fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
      await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
      const lines = String(writeText.mock.calls[0]?.[0]).split('\n')
      expect(lines[0]).toBe('Length\t2027\t2026\tChange\tChange %\t2027 sessions\t2026 sessions')
      expect(lines).toContain(
        '2-week\t142\t118\t24\t20.3\tSession 2 · Session 3\tSession 2 · Session 5'
      )
      expect(lines).toContain('2.5-week\t58\t0\tno match\t\tSession 5\t')
      expect(lines).toContain('3-week\t0\t40\tnot run\t\t\tSession 4')
      expect(lines).toContain('At Camp\t200\t158\t42\t26.6\t\t')
    })
  })
})
