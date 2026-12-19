// Kit capture 09c (editor): the pipeline-debug and solver-debug fields. Harnesses follow
// NewTraceModal.test.tsx, PipelineBatchList.test.tsx and SweepPanel.test.tsx.
// Table 3's `muted` caption rows are captured by plan 06, not here: PipelineBatchList's five filter
// captions and the VelocityPage / CancellationVelocityPage zoom captions are already
// <ToolbarText variant="controlLabelXs">, the same label face. Their fixture below pins them unchanged.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, describe, it, vi } from 'vitest'

import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import { expectFixture } from './fixture'
import { captionSites } from './captionSites'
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

// The virtualizer needs non-zero dimensions to render (as in PipelineBatchList.test).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1024 })
})

describe('editor capture: pipeline debug', () => {
  it('NewTraceModal.search', () => {
    renderModal()
    expectFixture('editor', 'new-trace-modal-search', captionSites(document.body))
  })

  it('NewTraceModal.options', async () => {
    renderModal()
    await userEvent.click(screen.getByText(/paste cm id/i))
    await userEvent.type(screen.getByPlaceholderText(/enter a campminder id/i), '100')
    await userEvent.click(screen.getByRole('button', { name: 'Load' }))
    expectFixture('editor', 'new-trace-modal-options', captionSites(document.body))
  })

  it('NewTraceModal.browse', async () => {
    renderModal()
    await userEvent.click(screen.getByText(/browse/i))
    await screen.findByLabelText('Select all', undefined, CAPTURE_WAIT)
    expectFixture('editor', 'new-trace-modal-browse', captionSites(document.body))
  })

  it('PipelineBatchList.filters', () => {
    render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    expectFixture('editor', 'pipeline-batch-list-filters', captionSites(document.body))
  })

  it('SweepPanel.default', () => {
    render(
      <SweepPanel
        sessions={[
          { id: '1', cm_id: 1, name: 'Session 1', year: 2026 },
          { id: '2', cm_id: 2, name: 'Session 2', year: 2026 },
        ]}
        scenarios={[{ id: 's1', name: 'what-if-strict-grades', session_id: 2 }]}
        onRunSweep={vi.fn()}
        onCancelSweep={vi.fn()}
        inFlightSweep={null}
      />
    )
    expectFixture('editor', 'sweep-panel-default', captionSites(document.body))
  })
})
