/**
 * DataTable's `totalFormat` (app-wide kit B): a total column was always money. A count or a percentage
 * total draws, titles and exports as that, so a non-money table has a kit option.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DataTable, type DataColumn } from './DataTable'

interface Row {
  readonly id: string
  readonly name: string
  readonly campers: number
  readonly share: number
  readonly cost: number
}
const files: string[] = []
vi.mock('../utils/csvExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/csvExport')>()),
  downloadCsv: (content: string) => {
    files.push(content)
  },
}))

const ROWS: readonly Row[] = [
  { id: 'a', name: 'Emma Johnson', campers: 2, share: 12.5, cost: 100 },
  { id: 'b', name: 'Liam Garcia', campers: 3, share: 50, cost: 200 },
  { id: 'c', name: 'Olivia Chen', campers: 5, share: 37.5, cost: 300 },
]
const sum = (rows: readonly Row[], pick: (r: Row) => number) =>
  rows.reduce((t, r) => t + pick(r), 0)
const COUNT: DataColumn<Row> = {
  key: 'campers',
  header: 'Campers',
  align: 'right',
  value: (r) => r.campers,
  total: (rows) => sum(rows, (r) => r.campers),
  totalFormat: 'count',
}
const PERCENT: DataColumn<Row> = {
  key: 'share',
  header: 'Share',
  align: 'right',
  value: (r) => r.share,
  total: (rows) => sum(rows, (r) => r.share) / rows.length,
  totalFormat: 'percent',
}
const MONEY: DataColumn<Row> = {
  key: 'cost',
  header: 'Cost',
  align: 'right',
  value: (r) => r.cost,
  total: (rows) => sum(rows, (r) => r.cost),
}
const NAME: DataColumn<Row> = { key: 'name', header: 'Name', value: (r) => r.name }

function renderTable(columns: ReadonlyArray<DataColumn<Row>>) {
  return render(
    <MemoryRouter>
      <DataTable<Row>
        rows={ROWS}
        columns={columns}
        rowKey={(r) => r.id}
        csvFilename="x.csv"
        footerLabel={() => 'Total'}
      />
    </MemoryRouter>
  )
}
const footerCells = (container: HTMLElement) => [...container.querySelectorAll('tfoot td')]

describe('DataTable totalFormat', () => {
  beforeEach(() => {
    files.length = 0
  })

  it("draws a count column's cells and footer total as counts, not money", () => {
    const { container } = renderTable([NAME, COUNT])
    const cells = [...container.querySelectorAll('tbody td')].map((td) => td.textContent)
    expect(cells).toEqual(expect.arrayContaining(['2', '3', '5']))
    expect(footerCells(container).some((td) => td.textContent === '10')).toBe(true)
    expect(container.querySelector('table')?.textContent).not.toContain('$')
  })

  it("draws a percent column's cells and footer total with one decimal and %", () => {
    const { container } = renderTable([NAME, PERCENT])
    const cells = [...container.querySelectorAll('tbody td')].map((td) => td.textContent)
    expect(cells).toEqual(expect.arrayContaining(['12.5%', '50.0%', '37.5%']))
    expect(footerCells(container).some((td) => td.textContent === '33.3%')).toBe(true)
  })

  it('writes count and percent columns to CSV as plain numbers', async () => {
    renderTable([NAME, COUNT, PERCENT])
    await userEvent.click(screen.getByRole('button', { name: /Download CSV/ }))
    const file = files[0] ?? ''
    const lines = file.split('\n')
    expect(lines[1]).toBe('Emma Johnson,2,12.5')
    expect(file).not.toContain('%')
    expect(file).not.toContain('$')
  })

  it('titles a footer count total with its count, not money', () => {
    const { container } = renderTable([NAME, COUNT])
    const cell = footerCells(container).find((td) => td.textContent === '10')
    expect(cell).toHaveAttribute('title', '10')
  })

  it('keeps money as the default', () => {
    const { container } = renderTable([NAME, MONEY])
    expect(footerCells(container).some((td) => td.textContent.includes('$600'))).toBe(true)
    expect(container.querySelector('tbody')?.textContent).toContain('$100')
  })

  const cents = (totalFormat?: 'exact-money'): DataColumn<Row> => ({
    ...MONEY,
    value: (r) => r.cost + 0.2,
    total: (rows) => sum(rows, (r) => r.cost + 0.2),
    totalFormat,
  })

  it('adds the exact figures and rounds the total once (three $.20 lines make $.60, so a dollar more)', async () => {
    const { container } = renderTable([NAME, cents()])
    expect(container.querySelector('tbody')?.textContent).toContain('$100')
    const total = footerCells(container).find((td) => td.textContent.includes('$601'))
    expect(total).toHaveAttribute('title', '$601')
    await userEvent.click(screen.getByRole('button', { name: /Download CSV/ }))
    expect(files[0]).toContain('100.20')
  })

  it("keeps an exact-money column's cents, cells, total and title (the Money tabs)", () => {
    const { container } = renderTable([NAME, cents('exact-money')])
    expect(container.querySelector('tbody')?.textContent).toContain('$100.20')
    const total = footerCells(container).find((td) => td.textContent.includes('$600.60'))
    expect(total).toHaveAttribute('title', '$600.60')
  })
})
