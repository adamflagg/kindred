/**
 * Batch 4 (owner LOCKED, grid-layout-options.html#or=i, round 6): a column frozen on the right whose
 * width fits the widest chip on screen, and the opened row's detail line, which wraps and stays put
 * while the rows scroll sideways. jsdom has no layout, so widths come from mocked rects and the
 * sticky behaviour is held by its class and style contract (Playwright is the real proof).
 * Fictional rows (tests/CLAUDE.md).
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback, useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DataTable, type DataColumn } from './DataTable'

interface Row {
  id: string
  camper: string
  chip: string
}

const ROWS: Row[] = [
  { id: 'r1', camper: 'Emma Johnson', chip: 'Placeholder income' },
  { id: 'r2', camper: 'Liam Garcia', chip: 'On hold' },
  { id: 'r3', camper: 'Olivia Chen', chip: '' },
]

const COLUMNS: Array<DataColumn<Row>> = [
  { key: 'camper', header: 'Camper', width: 130, pinned: true, value: (r) => r.camper },
  { key: 'spare', header: 'Family', width: 130, flex: true, value: () => 'x' },
  {
    key: 'chip',
    header: 'Needs attention',
    pinnedRight: true,
    fitContent: { pad: 18, min: 84 },
    value: (r) => r.chip,
    render: (r) => (r.chip === '' ? null : <span data-testid="chip">{r.chip}</span>),
  },
]

/** With a totals footer, so there are held totals to keep clear of. */
const WITH_TOTALS: Array<DataColumn<Row>> = [
  ...COLUMNS.slice(0, 2),
  { key: 'n', header: 'N', width: 60, value: () => 1, total: () => 1 },
  ...COLUMNS.slice(2),
]

function Table({
  rows = ROWS,
  detail = true,
  columns = COLUMNS,
}: {
  rows?: readonly Row[]
  detail?: boolean
  columns?: Array<DataColumn<Row>>
}) {
  const [highlighted, setHighlighted] = useState<string | null>(null)
  return (
    <MemoryRouter>
      <DataTable<Row>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        csvFilename="x.csv"
        arrowKeys
        scrollBox
        highlighted={highlighted}
        onHighlight={setHighlighted}
        {...(detail ? { renderDetail: (r: Row) => <span>Detail of {r.camper}</span> } : {})}
      />
    </MemoryRouter>
  )
}

const classesOf = (el: Element) => el.className.split(/\s+/)
const chipCol = () => screen.getByRole('table').querySelectorAll('col')[2] as HTMLElement
const rowOf = (camper: string) => screen.getByText(camper).closest('tr') as HTMLElement

// A chip is as wide as 7px a character; the scroll box is 900px wide inside.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const width = this.dataset['testid'] === 'chip' ? this.textContent.length * 7 : 0
    return { top: 0, bottom: 0, left: 0, right: width, width, height: 0, x: 0, y: 0, toJSON() {} }
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    // The screen box is found by its attribute (§23 dropped overscroll-contain, the old handle).
    return this.hasAttribute('data-aid-scroll-box') ? 900 : 0
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('DataTable: a column frozen on the right', () => {
  it('holds its header, body and footer cells at the right edge, over the scrolling cells', () => {
    render(<Table />)
    const th = screen.getByRole('columnheader', { name: 'Needs attention' })
    expect(th.style.right).toBe('0px')
    expect(classesOf(th)).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-40']))
    const td = screen.getByText('Placeholder income').closest('td') as HTMLElement
    expect(td.style.right).toBe('0px')
    expect(classesOf(td)).toEqual(expect.arrayContaining(['sticky', 'z-10']))
    // Not pinned on the left as well.
    expect(td.style.left).toBe('')
  })
})

describe('DataTable: a column that fits its widest chip on screen', () => {
  it('is the widest rendered chip plus its padding', () => {
    render(<Table />)
    // "Placeholder income" is 18 characters: 126 + 18.
    expect(chipCol().style.width).toBe('144px')
  })

  it('re-measures when the rows change, down to the floor', () => {
    const { rerender } = render(<Table />)
    expect(chipCol().style.width).toBe('144px')
    rerender(<Table rows={ROWS.filter((r) => r.id !== 'r1')} />)
    // "On hold": 49 + 18 is under the floor.
    expect(chipCol().style.width).toBe('84px')
    rerender(<Table rows={ROWS} />)
    expect(chipCol().style.width).toBe('144px')
  })

  // Design language §11: a chip is one line and truncates inside its column, so its drawn width is
  // capped by the very column being fitted. The fit reads the chip's natural width (scrollWidth),
  // or each render would refit to the capped width and the column would creep a pixel at a time.
  it('reads a truncated chip at its natural width, not the width its column cut it to', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const width =
        this.dataset['testid'] === 'chip' ? Math.min(60, this.textContent.length * 7) : 0
      return { top: 0, bottom: 0, left: 0, right: width, width, height: 0, x: 0, y: 0, toJSON() {} }
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.dataset['testid'] === 'chip' ? this.textContent.length * 7 : 0
    })
    render(<Table />)
    expect(chipCol().style.width).toBe('144px')
  })

  it('follows the search: only the rows drawn count', async () => {
    render(<Table />)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search' }), 'liam')
    expect(chipCol().style.width).toBe('84px')
  })
})

describe('DataTable: the opened row and its detail line', () => {
  it('opens a detail line under the clicked row only', async () => {
    render(<Table />)
    expect(screen.queryByText(/^Detail of/)).toBeNull()
    await userEvent.click(screen.getByText('Liam Garcia'))
    expect(screen.getAllByText(/^Detail of/)).toHaveLength(1)
    const detailRow = screen.getByText('Detail of Liam Garcia').closest('tr') as HTMLElement
    expect(detailRow.previousElementSibling).toBe(rowOf('Liam Garcia'))
    expect(detailRow).toHaveAttribute('data-aid-detail')
  })

  it('opens it with ↓ and moves it with ↑/↓, and Esc closes it', async () => {
    render(<Table />)
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByText('Detail of Emma Johnson')).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByText('Detail of Liam Garcia')).toBeInTheDocument()
    expect(screen.queryByText('Detail of Emma Johnson')).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByText(/^Detail of/)).toBeNull()
    expect(rowOf('Liam Garcia')).not.toHaveAttribute('data-highlighted')
  })

  it('two tables on one page walk as one list: the first owns the keys and goes on into the second', async () => {
    const [first, ...rest] = ROWS
    if (first === undefined) throw new Error('fixture')
    const orders: string[][] = []
    function Pair({ second }: { second: boolean }) {
      const [highlighted, setHighlighted] = useState<string | null>(null)
      const [after, setAfter] = useState<readonly string[]>([])
      const report = useCallback((keys: readonly string[]) => {
        orders.push([...keys])
        setAfter(keys)
      }, [])
      const shared = {
        columns: COLUMNS,
        rowKey: (r: Row) => r.id,
        csvFilename: 'x.csv',
        highlighted,
        onHighlight: setHighlighted,
        renderDetail: (r: Row) => <span>Detail of {r.camper}</span>,
      }
      return (
        <MemoryRouter>
          <DataTable<Row> {...shared} rows={[first as Row]} arrowKeys arrowKeysAfter={after} />
          {second && (
            <DataTable<Row> {...shared} rows={rest} urlPrefix="b_" onRowOrderChange={report} />
          )}
        </MemoryRouter>
      )
    }
    const { rerender } = render(<Pair second />)
    expect(orders.at(-1)).toEqual(rest.map((r) => r.id))
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getAllByText(/^Detail of/)).toHaveLength(1)
    expect(screen.getByText(`Detail of ${rest[0]?.camper ?? ''}`)).toBeInTheDocument()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByText(`Detail of ${first.camper}`)).toBeInTheDocument()
    // The second table gone, its rows leave the walk.
    rerender(<Pair second={false} />)
    expect(orders.at(-1)).toEqual([])
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByText(`Detail of ${first.camper}`)).toBeInTheDocument()
  })

  it('leaves Esc to the search box while you type in it', async () => {
    render(<Table />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    await userEvent.click(screen.getByRole('searchbox', { name: 'Search' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText('Detail of Liam Garcia')).toBeInTheDocument()
  })

  it('stays put on a sideways scroll: its cell does not clip, and the line sticks at the left as wide as the box', async () => {
    render(<Table />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    const line = screen.getByText('Detail of Liam Garcia').parentElement as HTMLElement
    const cell = line.closest('td') as HTMLTableCellElement
    expect(cell.colSpan).toBe(3)
    expect(classesOf(cell)).toEqual(expect.arrayContaining(['overflow-visible', 'px-0']))
    expect(classesOf(cell)).not.toContain('overflow-hidden')
    expect(classesOf(line)).toEqual(
      expect.arrayContaining(['sticky', 'left-0', 'whitespace-normal'])
    )
    expect(line.style.width).toBe('900px')
  })

  it('follows the box when the window resizes', async () => {
    render(<Table />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.hasAttribute('data-aid-scroll-box') ? 700 : 0
    })
    act(() => {
      fireEvent(window, new Event('resize'))
    })
    const line = screen.getByText('Detail of Liam Garcia').parentElement as HTMLElement
    expect(line.style.width).toBe('700px')
  })

  it('is not a row click: clicking inside it keeps the row open', async () => {
    render(<Table />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    await userEvent.click(screen.getByText('Detail of Liam Garcia'))
    expect(rowOf('Liam Garcia')).toHaveAttribute('data-highlighted', 'true')
    expect(within(screen.getByRole('table')).getAllByText(/^Detail of/)).toHaveLength(1)
  })

  // Owner fast-follow (10-03, arrangement 3): the editor sits inside the detail line, so the line
  // is handed the same row moves the editor row was (save-and-move, close).
  it("hands renderDetail the table's row moves, so an editor inside it can walk and close", async () => {
    function WithNav() {
      const [highlighted, setHighlighted] = useState<string | null>(null)
      return (
        <MemoryRouter>
          <DataTable<Row>
            rows={ROWS}
            columns={COLUMNS}
            rowKey={(r) => r.id}
            csvFilename="x.csv"
            scrollBox
            highlighted={highlighted}
            onHighlight={setHighlighted}
            renderDetail={(r: Row, nav) => (
              <span>
                Detail of {r.camper}
                <button type="button" onClick={nav.next}>
                  Next
                </button>
                <button type="button" onClick={nav.close}>
                  Close
                </button>
              </span>
            )}
          />
        </MemoryRouter>
      )
    }
    render(<WithNav />)
    await userEvent.click(screen.getByText('Emma Johnson'))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText(/^Detail of Liam Garcia/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(document.querySelector('[data-aid-detail]')).toBeNull()
  })

  it('draws no detail line without renderDetail', async () => {
    render(<Table detail={false} />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    expect(document.querySelector('[data-aid-detail]')).toBeNull()
  })
})

// Playwright, batch 4: an opened row near the bottom of the box left its detail line under the held
// totals, and a row restored from ?row= scrolled before the held header and totals were measured.
describe('DataTable: the opened row and its detail line are brought into view together', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const height = this.tagName === 'THEAD' ? 44 : this.tagName === 'TFOOT' ? 33 : 0
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height, x: 0, y: 0, toJSON() {} }
    })
  })

  it('scrolls the detail line into view, then the row, both clear of the held header and totals', async () => {
    const scrolled: Element[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this)
    })
    render(<Table columns={WITH_TOTALS} />)
    await userEvent.click(screen.getByText('Liam Garcia'))
    const row = rowOf('Liam Garcia')
    const detailRow = screen.getByText('Detail of Liam Garcia').closest('tr') as HTMLElement
    const last = scrolled.slice(-2)
    expect(last).toEqual([detailRow, row])
    expect(detailRow.style.scrollMarginBottom).toBe('33px')
    expect(detailRow.style.scrollMarginTop).toBe('44px')
  })

  it('scrolls a row opened before the held header and totals were measured again once they are', () => {
    const margins: string[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      if ((this as HTMLElement).dataset['rowKey'] === 'r2')
        margins.push((this as HTMLElement).style.scrollMarginBottom)
    })
    function Opened() {
      const [highlighted, setHighlighted] = useState<string | null>('r2')
      return (
        <MemoryRouter>
          <DataTable<Row>
            rows={ROWS}
            columns={WITH_TOTALS}
            rowKey={(r) => r.id}
            csvFilename="x.csv"
            scrollBox
            highlighted={highlighted}
            onHighlight={setHighlighted}
          />
        </MemoryRouter>
      )
    }
    render(<Opened />)
    expect(margins.at(-1)).toBe('33px')
  })
})

/** A cell's z layer from its class (`z-10`, `z-[15]`); 0 for none, i.e. `auto`. */
const zOf = (el: Element) => {
  for (const c of classesOf(el)) {
    const m = /^z-(?:\[(\d+)\]|(\d+))$/.exec(c)
    if (m) return Number(m[1] ?? m[2])
  }
  return 0
}

// The opened line is sticky, so it is its own stacking context: a picker opened inside it (Money ›
// Funders' funder picker) can rise no higher than the line itself. Without a layer of its own the line
// paints under the pinned cells of every row below, and the picker's list drops behind the green
// group bands (owner, 2026-12-07). It must sit above those cells and under the held header.
describe('DataTable: the opened detail line lies above the rows below it', () => {
  it('is layered over the pinned body cells and under the held header', async () => {
    render(<Table />)
    await userEvent.click(screen.getByText('Emma Johnson'))
    const line = screen.getByText('Detail of Emma Johnson').closest('[data-aid-detail] td > div')
    expect(line).not.toBeNull()
    const pinnedBelow = screen.getByText('Liam Garcia').closest('td') as HTMLElement
    const pinnedHeader = screen.getByRole('columnheader', { name: 'Camper' })
    expect(zOf(line as Element)).toBeGreaterThan(zOf(pinnedBelow))
    expect(zOf(line as Element)).toBeLessThan(zOf(pinnedHeader))
  })
})
