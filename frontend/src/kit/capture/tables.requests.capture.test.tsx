// Commit A for plan 04 (tables): the request review panel's div grid (head band, rows, expanded detail).
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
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

describe('RequestReviewPanel', () => {
  it('request-review-panel', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => {
      if (document.querySelectorAll('[data-request-row-id]').length !== 2) throw new Error('rows')
    }, CAPTURE_WAIT)
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-request-row-id]'))
    fireEvent.click(rows[0]!.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
    fireEvent.click(rows[1]!.querySelector<HTMLButtonElement>('button[aria-expanded]')!)
    await screen.findByTestId('request-row-expanded-content', undefined, CAPTURE_WAIT)

    const head = document.querySelector('.request-table-grid')!.parentElement!
    const holder = document.createElement('div')
    holder.appendChild(head.cloneNode(true))
    const parts = [normalisedHtml(holder)]
    for (const row of Array.from(document.querySelectorAll('[data-request-row-id]'))) {
      const rowHolder = document.createElement('div')
      rowHolder.appendChild(row.cloneNode(true))
      parts.push(normalisedHtml(rowHolder))
    }
    expectFixture('table', 'request-review-panel', parts.join('\n\n'))
  })
})
