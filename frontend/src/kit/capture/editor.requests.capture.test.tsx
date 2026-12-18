// Kit capture 09c (editor): the merge and split request modals' captions. Harnesses are the
// ones forms.summer.capture.test.tsx (09a) uses for the same modals. The split modal's caption
// renders only for a selected source; opening the modal selects every non-primary source.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import MergeRequestsModal from '../../components/MergeRequestsModal'
import SplitRequestModal from '../../components/SplitRequestModal'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { captionSites } from './captionSites'
import { expectFixture } from './fixture'

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({ getFullList: vi.fn(() => Promise.resolve([])) })),
    authStore: {
      isValid: true,
      model: { id: 'test-user' },
      onChange: vi.fn(),
      record: { id: 'test-user', email: 'test@example.com' },
    },
  },
  isAuthenticated: vi.fn(() => true),
  getCurrentUser: vi.fn(() => ({ id: 'test-user', email: 'test@example.com' })),
}))

function withQuery(ui: React.ReactElement) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>
  )
}

function request(id: string): BunkRequestsResponse {
  return {
    id,
    collectionId: 'bunk_requests',
    collectionName: 'bunk_requests',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
    requester_id: 12345,
    requestee_id: 67890,
    request_type: 'bunk_with',
    session_id: 1000001,
    confidence_score: 0.95,
    source_field: 'share_bunk_with',
    source_fields: ['share_bunk_with', 'bunking_notes'],
    status: 'pending',
    year: 2025,
    metadata: { merged_from: ['req_original_1', 'req_original_2'] },
  } as unknown as BunkRequestsResponse
}

describe('editor capture: request modals', () => {
  it('MergeRequestsModal.open', () => {
    render(
      withQuery(
        <MergeRequestsModal
          isOpen
          onClose={() => {}}
          requests={[request('req_1'), request('req_2')]}
          onMergeComplete={() => {}}
        />
      )
    )
    expectFixture('editor', 'merge-requests-modal-open', captionSites(document.body))
  })

  it('SplitRequestModal.mixed', () => {
    render(
      withQuery(
        <SplitRequestModal
          isOpen
          onClose={() => {}}
          request={request('req_merged')}
          sourceLinks={[
            { original_request_id: 'orig_1', source_field: 'share_bunk_with', is_primary: true },
            { original_request_id: 'orig_2', source_field: 'bunking_notes' },
          ]}
          onSplitComplete={() => {}}
        />
      )
    )
    expectFixture('editor', 'split-request-modal-mixed', captionSites(document.body))
  })
})
