import { render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

const mockGetFullList = vi.fn((_collection: string, _options?: { filter?: string }) =>
  Promise.resolve([])
)
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

// PERSON-RETIRE (OD-08 "the mix"): the sessions dashboard is where staff choose a session to open, so one
// CampMinder no longer returns is not listed. A link to it still opens it (the board resolves URLs unfiltered).
describe('SessionList retired sessions', () => {
  it('lists only sessions with no retired_at stamp', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() =>
      expect(mockGetFullList.mock.calls.some(([c]) => c === 'camp_sessions')).toBe(true)
    )
    const [, options] = mockGetFullList.mock.calls.find(([c]) => c === 'camp_sessions') ?? []
    expect(options?.filter).toContain('year = 2026')
    expect(options?.filter).toContain('retired_at = ""')
  })
})
