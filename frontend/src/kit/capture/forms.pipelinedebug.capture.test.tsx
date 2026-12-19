// Kit capture 09a (checkbox): NewTraceModal's three amber boxes (browse header, browse rows,
// per-camper request list). Harness follows NewTraceModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

const ITEMS = vi.hoisted(() => [
  {
    id: 'orig_1',
    requester_name: 'Emma Johnson',
    requester_cm_id: 100,
    source_field: 'bunk_request_form',
    original_text: 'Bunk with Liam Garcia',
    year: 2025,
    processed: true,
  },
  {
    id: 'orig_2',
    requester_name: 'Emma Johnson',
    requester_cm_id: 100,
    source_field: 'bunking_notes',
    original_text: 'Please keep with Olivia Chen',
    year: 2025,
    processed: false,
  },
])

vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
// Stable result objects: the modal resets its selection in an effect keyed on `data`.
const LOADED = vi.hoisted(() => ({
  data: { items: ITEMS, total: ITEMS.length },
  isLoading: false,
  isError: false,
}))
const EMPTY = vi.hoisted(() => ({ data: undefined, isLoading: false, isError: false }))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: (cmId: number | null) => {
    return cmId ? LOADED : EMPTY
  },
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../services/pipelineDebug', () => ({
  pipelineDebugService: {
    fetchOriginalRequests: vi.fn().mockResolvedValue({ items: ITEMS, total: ITEMS.length }),
  },
}))

function renderModal() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NewTraceModal isOpen onClose={vi.fn()} onRunTrace={vi.fn()} isRunning={false} year={2025} />
    </QueryClientProvider>
  )
}

describe('checkbox capture: pipeline debug', () => {
  it('NewTraceModal.options', async () => {
    renderModal()
    await userEvent.click(screen.getByText(/paste cm id/i))
    await userEvent.type(screen.getByPlaceholderText(/enter a campminder id/i), '100')
    await userEvent.click(screen.getByRole('button', { name: 'Load' }))
    expectFixture('checkbox', 'new-trace-modal-options', boxSites(document.body))
  })

  it('NewTraceModal.browse', async () => {
    renderModal()
    await userEvent.click(screen.getByText(/browse/i))
    await screen.findByLabelText('Select all', undefined, CAPTURE_WAIT)
    expectFixture('checkbox', 'new-trace-modal-browse', boxSites(document.body))
  })
})
