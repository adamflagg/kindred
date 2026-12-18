// Commit A for plan 10 (page chrome): the amber debug titles and their decorative trees, pinned on
// the unmigrated Parse Analysis, Prompt Editor, Solver Debug and Pipeline Debug pages. Tab bodies
// and data hooks are stubbed; mocks follow each page's own test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../components/debug', () => ({
  ParseAnalysisTab: () => null,
  PromptEditorTab: () => null,
}))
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
vi.mock('../../hooks/useSolverRuns', () => ({
  useSolverRuns: () => ({
    data: { pages: [{ items: [], totalItems: 0 }] },
    isLoading: false,
    isError: false,
    isSuccess: true,
    error: null,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    isFetchingNextPage: false,
  }),
}))
vi.mock('../../hooks/useSessionList', () => ({
  useSessionList: () => ({ data: [], isLoading: false, isError: false }),
}))
vi.mock('../../hooks/useScenarioList', () => ({
  useScenarioList: () => ({ data: [], isLoading: false, isError: false }),
}))
vi.mock('../../hooks/useRunSweep', () => ({
  useRunSweep: () => ({ mutateAsync: vi.fn() }),
  useCancelSweep: () => ({ mutate: vi.fn() }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
const idleQuery = { data: undefined, isLoading: false, error: null, isError: false }
vi.mock('../../hooks/usePipelineRuns', () => ({
  usePipelineRuns: () => idleQuery,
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

const { default: ParseAnalysisPage } = await import('../../pages/summer/ParseAnalysisPage')
const { default: PromptEditorPage } = await import('../../pages/summer/PromptEditorPage')
const { default: SolverDebugPage } = await import('../../pages/summer/SolverDebugPage')
const { default: PipelineDebugPage } = await import('../../pages/summer/PipelineDebugPage')

function renderAt(path: string, route: string, page: React.ReactElement): HTMLElement {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={page} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  ).container
}

function header(container: HTMLElement): string {
  const el = container.querySelector('[data-tour="debug-header"]')
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

function trees(container: HTMLElement): string {
  const el = container.firstElementChild?.firstElementChild
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

describe('plan 10 capture: debug titles', () => {
  it('debug-parse + debug-trees-parse', () => {
    const c = renderAt('/p', '/p', <ParseAnalysisPage />)
    expectFixture('page-head', 'debug-parse', header(c))
    expectFixture('page-head', 'debug-trees-parse', trees(c))
  })

  it('debug-prompt + debug-trees-prompt', () => {
    const c = renderAt('/p', '/p', <PromptEditorPage />)
    expectFixture('page-head', 'debug-prompt', header(c))
    expectFixture('page-head', 'debug-trees-prompt', trees(c))
  })

  it('debug-solver + debug-trees-solver', () => {
    const c = renderAt('/p', '/p', <SolverDebugPage />)
    expectFixture('page-head', 'debug-solver', header(c))
    expectFixture('page-head', 'debug-trees-solver', trees(c))
  })

  it('debug-pipeline-batch', () => {
    const c = renderAt('/p', '/p', <PipelineDebugPage />)
    expectFixture('page-head', 'debug-pipeline-batch', header(c))
  })

  it('debug-pipeline-trace', () => {
    const c = renderAt('/p/trace-1', '/p/:traceId', <PipelineDebugPage />)
    expectFixture('page-head', 'debug-pipeline-trace', header(c))
  })
})
