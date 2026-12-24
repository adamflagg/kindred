import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SheetsTab } from './SheetsTab'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: () => Promise.reject(new Error('offline')) }),
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

describe('SheetsTab', () => {
  it('says the workbooks failed to load, not that there are none', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <SheetsTab />
      </QueryClientProvider>
    )

    expect(await screen.findByText(/Failed to load workbooks: offline/)).toBeInTheDocument()
    expect(screen.queryByText('No workbooks yet')).not.toBeInTheDocument()
  })
})
