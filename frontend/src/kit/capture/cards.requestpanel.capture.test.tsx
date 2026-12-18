// Kit capture 02b (cards): the request review panel's card surface, drawn with two pending rows.
// Mocks follow tables.requests.capture.test.tsx.
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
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

describe('card surfaces: request review panel', () => {
  it('card-request-review-panel', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => {
      if (document.querySelectorAll('[data-request-row-id]').length !== 2) throw new Error('rows')
    }, CAPTURE_WAIT)
    const card = container.querySelector('div.card-lodge.overflow-hidden')
    if (!card) throw new Error('request review card not found')
    expectFixture('card', 'request-review-panel-982', normalisedOuterHtml(card))
  })
})
