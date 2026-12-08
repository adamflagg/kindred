import { render, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'

const mockGetFullList = vi.fn((_collection: string, _options?: { filter?: string }) =>
  Promise.resolve([])
)
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
      create: vi.fn(),
      update: vi.fn(),
    }),
    autoCancellation: vi.fn(),
  },
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

import { PopulateFromPreviousYear } from './PopulateFromPreviousYear'

function wrapper({ children }: { children: ReactNode }) {
  const year: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025],
    isTransitioning: false,
    isYearReady: true,
  }
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CurrentYearContext value={year}>{children}</CurrentYearContext>
    </QueryClientProvider>
  )
}

// PERSON-RETIRE (OD-08 "the mix"): populating config chooses which sessions to copy from and into, so a session
// CampMinder no longer returns is left out of both years' lists.
describe('PopulateFromPreviousYear retired sessions', () => {
  it('reads only live sessions for both years', async () => {
    render(<PopulateFromPreviousYear />, { wrapper })
    await waitFor(() =>
      expect(mockGetFullList.mock.calls.filter(([c]) => c === 'camp_sessions')).toHaveLength(2)
    )
    for (const [, options] of mockGetFullList.mock.calls.filter(([c]) => c === 'camp_sessions')) {
      expect(options?.filter).toContain('retired_at = ""')
    }
  })
})
