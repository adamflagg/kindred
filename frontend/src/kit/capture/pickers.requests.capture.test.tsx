// Commit A for plan 05, request dialogs: select and search-result looks pinned on the unmigrated code.
// Mocks follow CreateRequestModal.test.tsx, MergeRequestsModal.test.tsx and SplitRequestModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { around, capture, must } from './pickerHelpers'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: vi.fn(() => Promise.resolve([])),
    })),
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
vi.mock('react-hot-toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../hooks/useSessionCamperPersons', () => ({
  useSessionCamperPersons: () => ({
    data: [
      { id: 'p1', cm_id: 1000001, first_name: 'Emma', last_name: 'Johnson' },
      { id: 'p2', cm_id: 1000002, first_name: 'Liam', last_name: 'Garcia' },
      { id: 'p3', cm_id: 1000003, first_name: 'Olivia', last_name: 'Chen' },
    ],
    isLoading: false,
    isError: false,
  }),
}))

const { default: CreateRequestModal } = await import('../../components/CreateRequestModal')
const { default: MergeRequestsModal } = await import('../../components/MergeRequestsModal')
const { default: SplitRequestModal } = await import('../../components/SplitRequestModal')

function withClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function createModal() {
  return withClient(<CreateRequestModal sessionId={1000001} year={2026} onClose={vi.fn()} isOpen />)
}

const q = (sel: string) => document.querySelector(sel)

describe('plan 05 capture: Summer request dialogs', () => {
  it('captures create-request-type', async () => {
    createModal()
    await capture('create-request-type', q('#create-request-type')?.parentElement)
  })

  it('captures create-request-age', async () => {
    createModal()
    await userEvent.selectOptions(screen.getByLabelText(/Request Type/i), 'age_preference')
    await capture('create-request-age', q('#create-request-age-preference')?.parentElement)
  })

  it('captures create-request-requester-results', async () => {
    createModal()
    const input = must(q('#create-request-requester'), 'requester input')
    await userEvent.type(input, 'Em')
    await userEvent.click(await screen.findByRole('button', { name: 'Emma Johnson' }, CAPTURE_WAIT))
    const list = must(
      screen.getByRole('button', { name: 'Emma Johnson' }).parentElement,
      'requester results'
    )
    await capture('create-request-requester-results', around(input, list))
  })

  it('captures create-request-target-results', async () => {
    createModal()
    const input = must(q('#create-request-target'), 'target input')
    await userEvent.type(input, 'Li')
    const row = await screen.findByRole('button', { name: 'Liam Garcia' }, CAPTURE_WAIT)
    await capture(
      'create-request-target-results',
      around(input, must(row.parentElement, 'results'))
    )
  })

  it('captures merge-final-type', async () => {
    const mk = (id: string, source_field: string) => ({
      id,
      collectionId: 'bunk_requests',
      collectionName: 'bunk_requests',
      created: '2025-01-01T00:00:00Z',
      updated: '2025-01-01T00:00:00Z',
      requester_id: 1000001,
      requestee_id: 1000002,
      request_type: 'bunk_with',
      session_id: 1000001,
      confidence_score: 0.95,
      source_field,
      status: 'pending',
      year: 2025,
      metadata: {},
    })
    withClient(
      <MergeRequestsModal
        isOpen
        onClose={() => {}}
        requests={[mk('req_1', 'share_bunk_with'), mk('req_2', 'bunking_notes')] as never}
        onMergeComplete={() => {}}
      />
    )
    await capture('merge-final-type', q('#final-type')?.parentElement)
  })

  it('captures split-source-type', async () => {
    withClient(
      <SplitRequestModal
        isOpen
        onClose={() => {}}
        request={
          {
            id: 'req_merged',
            collectionId: 'bunk_requests',
            collectionName: 'bunk_requests',
            created: '2025-01-01T00:00:00Z',
            updated: '2025-01-01T00:00:00Z',
            requester_id: 1000001,
            requestee_id: 1000002,
            request_type: 'bunk_with',
            session_id: 1000001,
            confidence_score: 0.95,
            source_field: 'share_bunk_with',
            source_fields: ['share_bunk_with', 'bunking_notes'],
            status: 'pending',
            year: 2025,
            metadata: { merged_from: ['orig_1', 'orig_2'] },
          } as never
        }
        sourceLinks={[
          { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
          { original_request_id: 'orig_2', source_field: 'bunking_notes' },
        ]}
        onSplitComplete={() => {}}
      />
    )
    await userEvent.click(screen.getAllByRole('checkbox')[0]!)
    await capture('split-source-type', q('select[aria-label="New request type"]')?.parentElement)
  })
})
