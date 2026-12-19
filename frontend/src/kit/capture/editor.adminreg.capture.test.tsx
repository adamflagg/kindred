// Kit capture 09c (editor): the registration date fields. Harness follows
// RegistrationDatesConfig.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { RegistrationDatesConfig } from '../../components/admin/RegistrationDatesConfig'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { captionSites } from './captionSites'
import { expectFixture } from './fixture'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: () => ({
      getFullList: () => Promise.resolve([]),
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
        json: () => Promise.resolve({ year: 2026, application_deadline: null, locked: false }),
      }),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

describe('editor capture: registration dates', () => {
  it('RegistrationDatesConfig.dates', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <CurrentYearContext
          value={{
            currentYear: 2026,
            setCurrentYear: vi.fn(),
            availableYears: [2026],
            isTransitioning: false,
            isYearReady: true,
          }}
        >
          <RegistrationDatesConfig />
        </CurrentYearContext>
      </QueryClientProvider>
    )
    await screen.findByLabelText(/priority/i, undefined, CAPTURE_WAIT)
    expectFixture('editor', 'registration-dates-config-dates', captionSites(container))
  })
})
