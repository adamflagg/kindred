import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SheetsTab } from './SheetsTab'

const { getFullList } = vi.hoisted(() => ({ getFullList: vi.fn() }))
vi.mock('../../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SheetsTab />
    </QueryClientProvider>
  )
}

describe('SheetsTab', () => {
  it('says the workbooks failed to load, not that there are none', async () => {
    getFullList.mockRejectedValue(new Error('offline'))
    renderTab()

    expect(await screen.findByText(/Failed to load workbooks: offline/)).toBeInTheDocument()
    expect(screen.queryByText('No workbooks yet')).not.toBeInTheDocument()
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
