/**
 * `wrap` (design-language rule 28; Form intake B3, owner 2026-12-08: "text wraps instead of truncating"): a column
 * whose words are read, not scanned, wraps inside its width, so its row grows. Every other column stays one line.
 * Fictional rows (tests/CLAUDE.md).
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { DataTable, type DataColumn } from './DataTable'

interface Row {
  id: string
  name: string
  todo: string
}
const ROWS: Row[] = [
  {
    id: 'a',
    name: 'Emma Johnson',
    todo: 'New request from the $900 entered at registration. Check it.',
  },
]
const COLUMNS: Array<DataColumn<Row>> = [
  { key: 'name', header: 'Name', width: 150, value: (r) => r.name },
  { key: 'todo', header: 'What to do', width: 300, wrap: true, value: (r) => r.todo },
]

function renderTable() {
  return render(
    <MemoryRouter>
      <DataTable<Row>
        rows={ROWS}
        columns={COLUMNS}
        rowKey={(r) => r.id}
        csvFilename="x.csv"
        footerLabel={(rows) => `${String(rows.length)} rows`}
      />
    </MemoryRouter>
  )
}

describe('DataTable wrap', () => {
  it('wraps a wrap column and keeps every other column on one line', () => {
    renderTable()
    const todo = screen.getByText(/New request from/).closest('td')
    const name = screen.getByText('Emma Johnson').closest('td')
    expect(todo).toHaveClass('whitespace-normal')
    expect(todo).not.toHaveClass('whitespace-nowrap')
    expect(name).toHaveClass('whitespace-nowrap')
  })
})
