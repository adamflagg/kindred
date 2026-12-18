// Capture proof for family `state` (07b fix wave, commit A2): the debug tools' empty boxes the
// first re-inventory missed (pipeline run prompt, run selector with no runs, parse analysis detail
// with no camper). Written on the unmigrated code. Mocks follow chrome.debug-title.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
const idleQuery = { data: undefined, isLoading: false, error: null, isError: false }
vi.mock('../../hooks/usePipelineRuns', () => ({
  usePipelineRuns: () => ({
    data: {
      items: [
        {
          id: 'rec1',
          run_id: 'run-abc-123',
          year: 2026,
          session: 'all',
          source_fields: ['bunk_with'],
          limit_param: 0,
          force: false,
          trace_count: 3,
          status_breakdown: { resolved: 2, pending: 1, declined: 0, skipped: 0 },
          pinned: false,
          created: '2026-03-15T10:30:00Z',
        },
      ],
    },
    isLoading: false,
    error: null,
    isError: false,
  }),
  useToggleRunPin: () => ({ mutate: vi.fn() }),
}))
vi.mock('../../hooks/usePipelineSummary', () => ({ usePipelineSummary: () => idleQuery }))
vi.mock('../../hooks/usePipelineTrace', () => ({ usePipelineTrace: () => idleQuery }))
vi.mock('../../hooks/useRunPhase', () => ({
  useRunFromPhase: () => ({ mutate: vi.fn(), isPending: false }),
  useRunFullTrace: () => ({ mutate: vi.fn(), isPending: false, isError: false, error: null }),
}))
vi.mock('../../components/pipeline-debug', () => ({
  PipelineRunSelector: () => null,
  PipelineBatchList: () => null,
  PipelineSidebar: () => null,
  PipelineDetailPanel: () => null,
  NewTraceModal: () => null,
}))

const { default: PipelineDebugPage } = await import('../../pages/summer/PipelineDebugPage')

const noop = () => {}

describe('state capture (07b residue): debug tools', () => {
  it('PipelineDebugPage select-run prompt is unchanged', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/summer/debug/pipeline']}>
          <Routes>
            <Route path="/summer/debug/pipeline" element={<PipelineDebugPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
    const words = screen.getByText('Select a pipeline run above to view the batch summary.')
    expectFixture(
      'state',
      'pipeline-debug-page-select-run',
      normalisedOuterHtml(words.parentElement!)
    )
  })

  it('PipelineRunSelector no runs is unchanged', () => {
    const { container } = render(
      <PipelineRunSelector
        runs={[]}
        selectedRunId={null}
        onSelectRun={noop}
        onTogglePin={noop}
        isPinning={false}
      />
    )
    expectFixture(
      'state',
      'pipeline-run-selector-no-runs',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })

  it('ParseAnalysisDetail no camper is unchanged', () => {
    render(
      <ParseAnalysisDetail
        camperName={null}
        camperCmId={null}
        fields={[]}
        parseResults={[]}
        onReparse={noop}
      />
    )
    const words = screen.getByText('Select a camper to view their fields')
    const box = words.closest('div.card-lodge')
    if (!box) throw new Error('empty box not found')
    expectFixture('state', 'parse-analysis-detail-no-camper', normalisedOuterHtml(box))
  })

  it('ParseAnalysisDetail no intents is unchanged', () => {
    render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1001}
        fields={[
          {
            original_request_id: 'req-1',
            source_field: 'bunk_request_form',
            original_text: 'Please bunk with Olivia',
            has_debug_result: true,
            has_production_result: true,
          },
        ]}
        parseResults={[null]}
        onReparse={noop}
      />
    )
    expectFixture(
      'state',
      'parse-analysis-detail-no-intents',
      normalisedOuterHtml(screen.getByText('No intents parsed'))
    )
  })
})
