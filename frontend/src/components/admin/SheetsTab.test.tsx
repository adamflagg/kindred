import { everyReadIn } from '../../test/everyReadIn'
import { AIRY_FIGURES_SHAPE, litRows, shapeOfTable } from '../../test/tableShape'
import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ClientResponseError } from 'pocketbase'
import { queryKeys } from '../../utils/queryKeys'
import { SheetsTab } from './SheetsTab'

const { getFullList, send, toastError } = vi.hoisted(() => ({
  getFullList: vi.fn(),
  send: vi.fn(),
  toastError: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }), send } }))
vi.mock('../../kit/toast', () => ({ default: { error: toastError } }))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SheetsTab />
    </QueryClientProvider>
  )
  return client
}

const globals = {
  id: 'wb1',
  spreadsheet_id: 's1',
  workbook_type: 'globals',
  year: 0,
  title: 'Globals',
  url: 'https://example.test/globals',
  tab_count: 4,
  total_records: 1234,
  status: 'ok',
  error_message: '',
  created: '',
  last_sync: '2026-06-01 12:00:00.000Z',
}

describe('SheetsTab', () => {
  it('says the workbooks failed to load, not that there are none', async () => {
    getFullList.mockRejectedValue(new Error('offline'))
    const client = renderTab()
    await everyReadIn(client)

    expect(screen.getByText(/Failed to load workbooks: offline/)).toBeInTheDocument()
    expect(screen.queryByText('No workbooks yet')).not.toBeInTheDocument()

    getFullList.mockResolvedValue([globals])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await everyReadIn(client)
    expect(screen.getByRole('table')).toHaveTextContent('1,234')
  })

  it('is the sheet with air, and its rows light up: a click opens the workbook', async () => {
    getFullList.mockResolvedValue([globals])
    await everyReadIn(renderTab())
    const table = screen.getByRole('table')
    expect(shapeOfTable(table)).toEqual(AIRY_FIGURES_SHAPE)
    expect(litRows([...table.querySelectorAll('tbody tr')])).toHaveLength(1)
  })

  // The list refreshes every 30 seconds: one failed refresh must not take the loaded table away.
  it('keeps the loaded table when a refresh fails, and says it failed', async () => {
    getFullList.mockResolvedValue([globals])
    const client = renderTab()
    await everyReadIn(client)
    expect(screen.getByRole('table')).toBeInTheDocument()

    getFullList.mockRejectedValue(new Error('offline'))
    await act(() => client.refetchQueries({ queryKey: queryKeys.sheetsWorkbooks() }))
    await everyReadIn(client)

    const note = screen.getByText(/The last refresh failed/)
    expect(note.closest('[data-kit-state]')).toBeNull() // one line over the table, not the large failed note
    expect(screen.getByRole('table')).toHaveTextContent('1,234')
    expect(screen.getByRole('button', { name: 'Full Export' })).toBeInTheDocument()

    getFullList.mockResolvedValue([globals])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await everyReadIn(client)
    expect(screen.queryByText(/last refresh failed/)).not.toBeInTheDocument()
  })

  // The server's answer to a press while an export runs (handleMultiWorkbookExport's 409), as the
  // PocketBase client raises it: the client reads `message` only.
  it('says the export is already running when a second press is refused', async () => {
    getFullList.mockResolvedValue([globals])
    const running = 'Multi-workbook export already in progress'
    send.mockRejectedValue(
      new ClientResponseError({
        status: 409,
        data: { error: running, message: running, status: 'running' },
      })
    )
    await everyReadIn(renderTab())
    await userEvent.click(screen.getByRole('button', { name: 'Full Export' }))

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith('Sheets Export sync is already running.')
    })
  })

  // The server's no-years branch exports Globals and the current season; an older season's data
  // is written only by that season's own export.
  it('says which workbooks Full Export writes', () => {
    getFullList.mockResolvedValue([])
    renderTab()

    expect(
      screen.getByText(/updates Globals and the current season.s workbook\./)
    ).toBeInTheDocument()
    expect(screen.queryByText(/all workbooks/)).not.toBeInTheDocument()
  })
})
