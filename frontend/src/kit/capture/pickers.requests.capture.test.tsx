// Commit A for plan 05, request dialogs: select and search-result looks pinned on the unmigrated code.
// Mocks follow CreateRequestModal.test.tsx and MergeRequestsModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { around, capture, must } from './pickerHelpers'
import { CAPTURE_WAIT } from './wait'
import { aidPicker, chooseAid } from '../../test/aidPicker'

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
    await capture('create-request-type', aidPicker('Request Type').parentElement?.parentElement)
  })

  it('captures create-request-age', async () => {
    createModal()
    await chooseAid('Request Type', 'Age Preference')
    await capture('create-request-age', aidPicker('Age Preference').parentElement?.parentElement)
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
    await capture('merge-final-type', aidPicker('Final request type').parentElement?.parentElement)
  })
})
