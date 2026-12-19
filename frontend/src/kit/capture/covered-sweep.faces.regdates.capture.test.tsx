// Capture proof for family `button` (12b, commit A): the Save face of the registration dates card
// (forestSave), drawn from the UNMIGRATED code. Harness follows fields.adminreg.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { RegistrationDatesConfig } from '../../components/admin/RegistrationDatesConfig'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { snip } from './snip'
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

describe('button capture 12b: registration dates', () => {
  it('RegistrationDatesConfig.tsx:213 save (forestSave)', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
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
    const priority = await screen.findByLabelText(/priority/i, undefined, CAPTURE_WAIT)
    await userEvent.setup().type(priority, '2025-11-10')
    expectFixture(
      'button',
      'registration-dates-config-213',
      snip([screen.getByRole('button', { name: /save/i })])
    )
  })
})
