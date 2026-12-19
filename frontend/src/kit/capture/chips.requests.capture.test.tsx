// Capture proof for family `chip` (03a, commit A): the request review panel and its row chips.
// Mocks follow tables.requests.capture.test.tsx and components/RequestReviewPanel.test.tsx.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const base = { session_id: 1001, year: 2025, request_type: 'bunk_with' }
const requests = [
  {
    ...base,
    id: 'req-1',
    requester_id: 9100,
    requestee_id: 9101,
    status: 'pending',
    confidence_score: 0.97,
    is_reciprocal: true,
  },
  {
    ...base,
    id: 'req-2',
    requester_id: 9101,
    requestee_id: 9100,
    status: 'resolved',
    confidence_score: 0.9,
  },
  {
    ...base,
    id: 'req-3',
    requester_id: 9102,
    requestee_id: 9100,
    status: 'declined',
    confidence_score: 0.6,
  },
  {
    ...base,
    id: 'req-4',
    requester_id: 9102,
    requestee_id: 9101,
    status: 'archived',
    confidence_score: 0.3,
  },
  {
    ...base,
    id: 'req-5',
    requester_id: 9100,
    requestee_id: 9102,
    status: 'pending',
    confidence_score: 0.8,
    source_fields: ['bunk_request_form', 'bunking_notes'],
  },
]
const sources = [
  {
    original_request: 'orig-1',
    source_field: 'bunk_request_form',
    parse_notes: 'Matched by name',
    is_primary: true,
    expand: { original_request: { content: 'Liam Garcia', created: '2025-01-01T00:00:00Z' } },
  },
  {
    original_request: 'orig-2',
    source_field: 'bunking_notes',
    parse_notes: '',
    is_primary: false,
    expand: { original_request: { content: 'with Liam', created: '2025-01-02T00:00:00Z' } },
  },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi
        .fn()
        .mockResolvedValue(
          name === 'bunk_requests' ? requests : name === 'bunk_request_sources' ? sources : []
        ),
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
  { cm_id: 9102, first_name: 'Olivia', last_name: 'Chen', year: 2025 },
] as unknown as PersonsResponse[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('chip capture 03a: request review panel', () => {
  it('components/RequestReviewPanel.tsx:989 review count, rows, primary source, legend', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => {
      if (document.querySelectorAll('[data-request-row-id]').length < 5) throw new Error('rows')
    }, CAPTURE_WAIT)
    const merged = document.querySelector<HTMLElement>('[data-request-row-id="req-5"]')!
    fireEvent.click(merged.querySelector<HTMLButtonElement>('button[aria-expanded]')!)
    await screen.findByText('Primary', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'request-review-panel-rows', normalisedHtml(document.body))
  })
})
