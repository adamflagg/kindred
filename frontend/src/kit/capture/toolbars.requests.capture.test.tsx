// Commit A for plan 06 (toolbars): the request review panel's head band, filter band and bulk bar,
// pinned on the unmigrated code. Mocks follow components/RequestReviewPanel.test.tsx and
// kit/capture/tables.requests.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
import { CAPTURE_WAIT } from './wait'

const requests = [
  {
    id: 'req-1',
    requester_id: 9100,
    requestee_id: 9101,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.9,
  },
  {
    id: 'req-2',
    requester_id: 9101,
    requestee_id: 9100,
    session_id: 1001,
    year: 2025,
    status: 'resolved',
    request_type: 'bunk_with',
    confidence_score: 0.6,
  },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi.fn().mockResolvedValue(name === 'bunk_requests' ? requests : []),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
      update: vi.fn().mockResolvedValue({}),
    })),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))

const seedPersons = [
  { cm_id: 9100, first_name: 'Emma', last_name: 'Johnson', year: 2025 },
  { cm_id: 9101, first_name: 'Liam', last_name: 'Garcia', year: 2025 },
] as unknown as PersonsResponse[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

async function renderPanel(): Promise<void> {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await waitFor(() => {
    if (document.querySelectorAll('[data-request-row-id]').length !== 2) throw new Error('rows')
  }, CAPTURE_WAIT)
}

describe('plan 06 capture: RequestReviewPanel toolbars', () => {
  it('requests: head, filters and the empty bulk bar', async () => {
    await renderPanel()
    const search = screen.getByPlaceholderText('Search...')
    expectFixture(
      'toolbar',
      'requests-head',
      outer(need(search.closest('[class~="sm:p-4"]'), 'head'))
    )
    const status = screen.getByText('Status:')
    expectFixture(
      'toolbar',
      'requests-filters',
      outer(need(status.closest('[class~="px-4"][class~="py-2"]'), 'filters'))
    )
    expectFixture('toolbar', 'requests-bulk-empty', outer(screen.getByRole('toolbar')))
  })

  it('requests: the bulk bar with two rows ticked', async () => {
    await renderPanel()
    for (const row of Array.from(document.querySelectorAll<HTMLElement>('[data-request-row-id]'))) {
      fireEvent.click(row.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
    }
    await screen.findByText('2 selected', undefined, CAPTURE_WAIT)
    expectFixture('toolbar', 'requests-bulk-two', outer(screen.getByRole('toolbar')))
  })
})
