// Capture proof for family `button` (12b, commit A): the Save faces of the session config grid
// (KIT_BTN since C2), drawn from the UNMIGRATED code. Harness follows tables.session-config.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { SessionConfigTable } from '../../components/admin/SessionConfigTable'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const { mockGetFullList, mockUpdate, mockCreate, mockCollection } = vi.hoisted(() => ({
  mockGetFullList: vi.fn(),
  mockUpdate: vi.fn(),
  mockCreate: vi.fn(),
  mockCollection: vi.fn(),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: mockCollection, authStore: { token: '' } },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
const { mockFetchWithAuth } = vi.hoisted(() => ({ mockFetchWithAuth: vi.fn() }))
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

const sessions = [
  {
    cm_id: 1001,
    name: 'Starter Camp',
    session_type: 'main',
    start_date: '2026-06-10',
    end_date: '2026-07-01',
    year: 2026,
    parent_id: null,
  },
]

beforeEach(() => {
  vi.clearAllMocks()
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
  mockCollection.mockReturnValue({
    getFullList: mockGetFullList,
    update: mockUpdate,
    create: mockCreate,
  })
})

describe('button capture 12b: session config grid', () => {
  it('SessionConfigTable.tsx:781 save changes (KIT_BTN since C2)', async () => {
    mockGetFullList
      .mockResolvedValueOnce(sessions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <SessionConfigTable />
      </QueryClientProvider>
    )
    await screen.findByText('Starter Camp', undefined, CAPTURE_WAIT)
    await userEvent.setup().selectOptions(screen.getAllByRole('combobox')[0]!, '3')
    expectFixture(
      'button',
      'session-config-table-781',
      snip([screen.getByText(/save/i).closest('button')!])
    )
  })
})
