import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import ProcessRequestOptions from './ProcessRequestOptions'
import { aidPicker } from '../../test/aidPicker'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn().mockReturnValue({
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb2',
          cm_id: 1000003,
          name: 'Session 2',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-15',
          retired_at: '',
        },
        {
          id: 'pb3',
          cm_id: 1000008,
          name: 'Session 3b',
          session_type: 'embedded',
          year: 2025,
          start_date: '2025-07-10',
          retired_at: '2025-09-14 10:00:00.000Z',
        },
      ]),
    }),
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

// PERSON-RETIRE (OD-08 "the mix"): the process-requests session picker offers sessions to choose, so one CampMinder
// no longer returns is not offered. Filtered here, not in the read, because the read's cache key is shared with
// Post-check's URL resolver, which must still find it.
describe('ProcessRequestOptions retired sessions', () => {
  it('offers no retired session', async () => {
    render(
      <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />,
      {
        wrapper,
      }
    )
    fireEvent.click(aidPicker('Session'))
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /^session 2$/i })).toBeInTheDocument()
    )
    expect(screen.queryByRole('option', { name: /session 3b/i })).toBeNull()
  })
})
