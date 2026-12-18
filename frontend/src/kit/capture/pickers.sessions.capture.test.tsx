// Commit A for plan 05, SessionConfigTable's grade cells. Mocks follow SessionConfigTable.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SessionConfigTable } from '../../components/admin/SessionConfigTable'
import { around, capture } from './pickerHelpers'
import { CAPTURE_WAIT } from './wait'

const { mockGetFullList, mockFetchWithAuth } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  mockFetchWithAuth: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: mockGetFullList, update: vi.fn(), create: vi.fn() }),
    authStore: { token: '' },
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (...args: unknown[]) => mockFetchWithAuth(...args),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: '1' }, isLoading: false }),
}))

describe('plan 05 capture: SessionConfigTable', () => {
  it('captures session-config-grades', async () => {
    mockFetchWithAuth.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            year: 2026,
            application_deadline: null,
            locked: false,
            prices: [
              {
                cm_id: 1001,
                price: 3500,
                family_rate_standard: null,
                family_rate_infant: null,
                not_running: false,
                placeholder: false,
                cancelled: false,
              },
            ],
          }),
      } as Response)
    )
    mockGetFullList
      .mockResolvedValueOnce([
        {
          cm_id: 1001,
          name: 'Starter Camp',
          session_type: 'main',
          start_date: '2026-06-10',
          year: 2026,
          parent_id: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'cfg1',
          category: 'session_availability',
          subcategory: '2026',
          config_key: '1001',
          value: { min_grade: 2, max_grade: 6, capacity_override: null },
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
    render(
      <QueryClientProvider client={client}>
        <SessionConfigTable />
      </QueryClientProvider>
    )
    await waitFor(() => screen.getByText('Starter Camp'), CAPTURE_WAIT)
    const selects = screen.getAllByRole('combobox').slice(0, 2)
    await capture('session-config-grades', around(...selects))
  })
})
