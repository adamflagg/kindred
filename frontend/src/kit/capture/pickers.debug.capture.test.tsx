// Commit A for plan 05, debug surfaces: select looks pinned on the unmigrated code.
// Setups follow SolverFiltersBar.test, SweepPanel.test, NewTraceModal.test, PipelineBatchList.test and
// PipelineRunSelector.test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, it, vi } from 'vitest'

import { ParseAnalysisFilters } from '../../components/debug/ParseAnalysisFilters'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import type { PipelineRun } from '../../components/pipeline-debug/types'
import { SolverFiltersBar } from '../../pages/summer/SolverDebugPage/SolverFiltersBar'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import { around, capture, must } from './pickerHelpers'

vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

// The virtualizer needs non-zero dimensions to render (as in PipelineBatchList.test).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1024 })
})

const originalTz = process.env['TZ']

beforeEach(() => {
  // pipeline-run-selector formats 10:30Z as 03:30 AM, so the zone is part of the fixture; CI runs in UTC.
  process.env['TZ'] = 'America/Los_Angeles'
})
afterEach(() => {
  if (originalTz === undefined) delete process.env['TZ']
  else process.env['TZ'] = originalTz
})

const q = (sel: string) => document.querySelector(sel)

describe('plan 05 capture: debug selects', () => {
  it('captures solver-filters-bar', async () => {
    const view = render(
      <SolverFiltersBar
        filters={{}}
        onFiltersChange={vi.fn()}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        onColumnsChange={vi.fn()}
        sessions={[
          { cm_id: 1000001, name: 'Session 1', year: 2026 },
          { cm_id: 1000002, name: 'Session 2', year: 2026 },
        ]}
        onExport={vi.fn()}
      />
    )
    await capture('solver-filters-bar', view.container.firstElementChild)
  })

  it('captures sweep-panel-selects', async () => {
    render(
      <SweepPanel
        sessions={[
          { id: '1', cm_id: 1, name: 'Session 1', year: 2026 },
          { id: '2', cm_id: 2, name: 'Session 2', year: 2026 },
        ]}
        scenarios={[
          { id: 's1', name: 'what-if-strict-grades', session_id: 2 },
          { id: 's2', name: 'balanced-cabins-v3', session_id: 2 },
        ]}
        onRunSweep={vi.fn()}
        onCancelSweep={vi.fn()}
        inFlightSweep={null}
      />
    )
    await capture(
      'sweep-panel-selects',
      around(
        screen.getByLabelText<HTMLSelectElement>(/^Session$/i),
        screen.getByLabelText<HTMLSelectElement>(/^Source$/i)
      )
    )
  })

  it('captures parse-analysis-filters', async () => {
    const view = render(
      <ParseAnalysisFilters
        sessions={[
          { id: 'a', cm_id: 1000001, name: 'Session 1' },
          { id: 'b', cm_id: 1000002, name: 'Session 2' },
        ]}
        selectedSessionCmId={null}
        onSessionChange={vi.fn()}
        selectedSourceField={null}
        onSourceFieldChange={vi.fn()}
        searchQuery=""
        onSearchChange={vi.fn()}
        onReparseSelected={vi.fn()}
        onClearAll={vi.fn()}
        isReparsing={false}
        isClearing={false}
        selectedCount={0}
      />
    )
    await capture('parse-analysis-filters', view.container.firstElementChild)
  })

  function renderTrace() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <NewTraceModal
          isOpen
          onClose={vi.fn()}
          onRunTrace={vi.fn()}
          isRunning={false}
          year={2025}
        />
      </QueryClientProvider>
    )
  }

  it('captures new-trace-browse-filters', async () => {
    renderTrace()
    await userEvent.click(screen.getByText(/browse/i))
    await capture(
      'new-trace-browse-filters',
      around(
        must(q('select[aria-label="Source field filter"]'), 'field filter'),
        must(q('select[aria-label="Processed status filter"]'), 'processed filter')
      )
    )
  })

  it('captures new-trace-run-options', async () => {
    renderTrace()
    await capture(
      'new-trace-run-options',
      around(must(q('#session-select'), '#session-select'), must(q('#stop-after-phase'), 'stop'))
    )
  })

  it('captures pipeline-batch-filters', async () => {
    render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    await capture(
      'pipeline-batch-filters',
      around(
        must(q('#filter-status'), '#filter-status'),
        must(q('#filter-source'), '#filter-source'),
        must(q('#filter-method'), '#filter-method'),
        must(q('#filter-phase3'), '#filter-phase3')
      )
    )
  })

  it('captures pipeline-run-selector', async () => {
    const runs: PipelineRun[] = [
      {
        id: 'rec1',
        run_id: 'run-abc-123',
        year: 2026,
        session: 'all',
        source_fields: ['bunk_with', 'not_bunk_with'],
        limit_param: 0,
        force: false,
        trace_count: 42,
        status_breakdown: { resolved: 30, pending: 8, declined: 4, skipped: 0 },
        pinned: false,
        created: '2026-03-15T10:30:00Z',
      },
      {
        id: 'rec2',
        run_id: 'run-def-456',
        year: 2026,
        session: '1',
        source_fields: ['bunk_with'],
        limit_param: 10,
        force: true,
        trace_count: 10,
        status_breakdown: { resolved: 7, pending: 2, declined: 1, skipped: 0 },
        pinned: true,
        created: '2026-03-14T08:15:00Z',
      },
    ]
    const view = render(
      <PipelineRunSelector
        runs={runs}
        selectedRunId={null}
        onSelectRun={vi.fn()}
        onTogglePin={vi.fn()}
        isPinning={false}
      />
    )
    await capture('pipeline-run-selector', view.container.firstElementChild)
  })
})
