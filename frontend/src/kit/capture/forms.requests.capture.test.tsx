// Kit capture 09a (checkbox): the request review list, its header box and its desktop row.
// Harness follows RequestReviewPanel.test.tsx (renderPanelWithRequest).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import RequestReviewPanel from '../../components/RequestReviewPanel'
import RequestRowDesktop from '../../components/RequestRowDesktop'
import type { BunkRequestsResponse, PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

const REQUEST = {
  id: 'req_1',
  collectionId: 'bunk_requests',
  collectionName: 'bunk_requests',
  created: '2025-01-01T00:00:00Z',
  updated: '2025-01-01T00:00:00Z',
  requester_id: 100,
  requestee_id: 101,
  request_type: 'bunk_with',
  session_id: 1001,
  confidence_score: 0.9,
  source_field: 'share_bunk_with',
  status: 'pending',
  year: 2025,
  metadata: {},
} as unknown as BunkRequestsResponse

const EMMA = { cm_id: 100, first_name: 'Emma', last_name: 'Johnson', grade: 5 } as PersonsResponse
const LIAM = { cm_id: 101, first_name: 'Liam', last_name: 'Garcia', grade: 3 } as PersonsResponse

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi.fn().mockResolvedValue(name === 'bunk_requests' ? [REQUEST] : []),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
      update: vi.fn().mockResolvedValue({}),
    })),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))

function providers(ui: React.ReactElement) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}
    >
      <BrowserRouter>{ui}</BrowserRouter>
    </QueryClientProvider>
  )
}

describe('checkbox capture: requests', () => {
  it('RequestRowDesktop.default', () => {
    const { container } = render(
      providers(
        <RequestRowDesktop
          request={REQUEST}
          requester={EMMA}
          requestee={LIAM}
          isSelected={false}
          isExpanded={false}
          sessionId={1001}
          year={2025}
          personMap={
            new Map([
              [100, EMMA],
              [101, LIAM],
            ])
          }
          hasMultipleSources={false}
          onToggleSelection={vi.fn()}
          onSelectCamper={vi.fn()}
          onValidatedUpdate={vi.fn()}
          onSplit={vi.fn()}
          onConfirmAction={vi.fn()}
          onExpandRow={vi.fn()}
        />
      )
    )
    expectFixture('checkbox', 'request-row-desktop-default', boxSites(container))
  })

  it('RequestReviewPanel.list', async () => {
    const { container } = render(providers(<RequestReviewPanel sessionId={1001} year={2025} />))
    await waitFor(() => {
      if (container.querySelectorAll('input[type="checkbox"]').length < 2) {
        throw new Error('header and row boxes not rendered yet')
      }
    }, CAPTURE_WAIT)
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThanOrEqual(2)
    expectFixture('checkbox', 'request-review-panel-list', boxSites(container))
  })
})
