import { render, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'

const PRIOR_RETIRED = {
  id: 'p1',
  cm_id: 1000002,
  name: 'Session 2',
  session_type: 'main',
  year: 2025,
  retired_at: '2025-11-30 00:00:00.000Z',
}
const PRIOR_REG = {
  id: 'c1',
  category: 'registration',
  subcategory: '2025',
  config_key: 'registration_open',
  value: '2025-01-15',
}
const mockGetFullList = vi.fn((collection: string, options?: { filter?: string }) => {
  const filter = options?.filter ?? ''
  // Honours a live-only filter the way PocketBase would.
  if (collection === 'camp_sessions' && filter.includes('year = 2025'))
    return Promise.resolve(filter.includes('retired_at = ""') ? [] : [PRIOR_RETIRED])
  if (
    collection === 'config' &&
    filter.includes('category = "registration"') &&
    filter.includes('"2025"')
  )
    return Promise.resolve([PRIOR_REG])
  return Promise.resolve([])
})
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
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ year: 0, locked: false, prices: [] }),
      }),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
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

// PERSON-RETIRE (OD-08 "the mix"): last year's sessions are a SOURCE to copy config from, not a choice, so a
// retired one still matches and still counts toward "there is prior data". Only this year's destinations hide a
// retired session, and that is done where the preview is built, not in the read (scan on #3431).
describe('PopulateFromPreviousYear retired sessions', () => {
  it('reads every session for both years', async () => {
    render(<PopulateFromPreviousYear />, { wrapper })
    await waitFor(() =>
      // Summer and teen sessions, for both years: prices live on every session.
      expect(mockGetFullList.mock.calls.filter(([c]) => c === 'camp_sessions')).toHaveLength(4)
    )
    for (const [, options] of mockGetFullList.mock.calls.filter(([c]) => c === 'camp_sessions')) {
      expect(options?.filter).not.toContain('retired_at')
    }
  })

  it('still offers the panel when last year has config but its only session is retired', async () => {
    const { container } = render(<PopulateFromPreviousYear />, { wrapper })
    await waitFor(() => expect(container).not.toBeEmptyDOMElement())
  })
})
