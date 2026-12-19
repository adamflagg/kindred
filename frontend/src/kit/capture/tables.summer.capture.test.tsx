// Commit A for plan 04 (tables, Summer debug and solver surfaces): rendered DOM of each table,
// pinned on the unmigrated code. Later commits migrate and these must still pass unchanged.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import SolverDebugImpossibilityModal from '../../components/SolverDebugImpossibilityModal'
import SolverDiagnosticsModal from '../../components/SolverDiagnosticsModal'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { DispositionDetail } from '../../components/pipeline-debug/panels/DispositionDetail'
import type { DispositionTrace } from '../../components/pipeline-debug/types'
import type { SolverRun } from '../../hooks/useSolverRuns'
import { PinnedComparisonPanel } from '../../pages/summer/SolverDebugPage/PinnedComparisonPanel'
import { SolverRunsTable } from '../../pages/summer/SolverDebugPage/SolverRunsTable'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import type { ImpossibilityReport, SolverDiagnostics } from '../../services/solver'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { tablesOf } from './tablesOf'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../../components/impossibility/LazyCamperDetailsPanel', () => ({
  LazyCamperDetailsPanel: ({ camperId }: { camperId: string }) => (
    <div data-testid="camper-details-panel">camper:{camperId}</div>
  ),
}))
vi.mock('../../hooks/useSearchPersons', () => ({
  useSearchPersons: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../services/pipelineDebug', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/pipelineDebug')>()
  return {
    ...actual,
    pipelineDebugService: {
      ...actual.pipelineDebugService,
      fetchOriginalRequests: vi.fn().mockResolvedValue({
        total: 3,
        items: [
          {
            id: 'o1',
            requester_name: 'Emma Johnson',
            requester_cm_id: 1000001,
            source_field: 'bunk_request_form',
            original_text: 'Liam Garcia',
            year: 2026,
            processed: true,
          },
          {
            id: 'o2',
            requester_name: 'Olivia Chen',
            requester_cm_id: 1000002,
            source_field: 'bunking_notes',
            original_text: '',
            year: 2026,
            processed: false,
          },
        ],
      }),
    },
  }
})

const run1: SolverRun = {
  id: 'a',
  run_id: 'run_1',
  status: 'success',
  created: '2026-05-08T10:14:00Z',
  stats: {
    status: 'OPTIMAL',
    walltime_seconds: 23.1,
    deterministic_time: 4.3e8,
    optimality_gap: 0,
    num_branches: 3210,
    num_conflicts: 147,
    model_num_variables: 14801,
    model_num_constraints: 46719,
    time_budget_seconds: 60,
  },
  details: {
    git_sha: '8c9d2e7',
    source_label: '2 · CM',
    source_kind: 'production',
    sweep_id: 'sw_1',
    sweep_label: 'post-cleanup',
  },
}
const run2: SolverRun = {
  ...run1,
  id: 'b',
  run_id: 'run_2',
  created: '2026-05-08T09:00:00Z',
  details: { ...(run1.details ?? {}), git_sha: '4a2b1f3', sweep_id: null, sweep_label: null },
}

const pinA: SolverRun = {
  id: 'a',
  run_id: 'a',
  status: 'success',
  created: '2026-05-07T16:42:00Z',
  stats: { walltime_seconds: 45.2, optimality_gap: 0.023, num_branches: 8421 },
  details: { git_sha: '4a2b1f3', source_label: '2 · CM' },
}
const pinB: SolverRun = {
  id: 'b',
  run_id: 'b',
  status: 'success',
  created: '2026-05-08T10:14:00Z',
  stats: { walltime_seconds: 23.1, optimality_gap: 0, num_branches: 3210 },
  details: { git_sha: '8c9d2e7', source_label: '2 · CM' },
}

const diagnostics: SolverDiagnostics = {
  infeasibilityCause: 'The parent_paramount constraint is causing infeasibility',
  localization: {
    approach: 'singleton',
    candidate_count: 2,
    campers: [
      { cm_id: 1000001, name: 'Emma Johnson', grade: 5, gender: 'F' },
      { cm_id: 1000002, name: 'Liam Garcia', grade: 6, gender: 'M' },
    ],
    notes: 'Each listed camper alone restores feasibility.',
  },
  impossibilityReport: {
    total_impossible: 1,
    affected_campers: 1,
    by_reason: {},
    flat: [
      {
        request_id: 'r1',
        reason_code: 'cross_session',
        reason_message: 'Cross-session request',
        request_type: 'bunk_with',
        requester: { cm_id: 1000003, name: 'Olivia Chen', grade: 4, gender: 'F' },
        requestee: null,
        detail: {},
        bucket: 'material_parent',
      },
    ],
  },
}

function makeReport(): ImpossibilityReport {
  const flat: ImpossibilityReport['flat'] = [
    {
      request_id: 'r1',
      reason_code: 'cross_session',
      reason_message: '',
      request_type: 'bunk_with',
      requester: { cm_id: 1000123, name: 'Emma Johnson', grade: 8, gender: 'F' },
      requestee: { cm_id: 1000456, name: 'Liam Garcia', grade: 9, gender: 'M' },
      detail: { req_sess: 12, target_sess: 13 },
      bucket: 'material_parent',
    },
    {
      request_id: 'r4',
      reason_code: 'target_not_in_solver',
      reason_message: '',
      request_type: 'socialize_with',
      requester: { cm_id: 1000345, name: 'Samuel Johnson', grade: 8, gender: 'M' },
      requestee: { cm_id: 1000891, name: 'Riley Sam', grade: 8, gender: 'F' },
      detail: { target_cm_id: 1000891, in_roster: false },
      bucket: 'immaterial_parent',
    },
    {
      request_id: 'r5',
      reason_code: 'malformed',
      reason_message: '',
      request_type: 'note',
      requester: { cm_id: 1000678, name: 'Olivia Chen', grade: 9, gender: 'F' },
      requestee: null,
      detail: { field: 'internal_notes', parsed: null },
      bucket: 'staff',
    },
  ]
  const by_reason: ImpossibilityReport['by_reason'] = {}
  for (const item of flat) (by_reason[item.reason_code] ??= []).push(item)
  return {
    total_impossible: 3,
    affected_campers: 3,
    by_reason,
    flat,
    by_bucket_count: { material_parent: 1, immaterial_parent: 1, staff: 1 },
  }
}

const disposition: DispositionTrace = {
  final_bunk_requests: [
    {
      bunk_request_id: 'req1',
      requester_cm_id: 12345,
      requested_cm_id: 67890,
      requested_name: 'Emma Johnson',
      request_type: 'BUNK_WITH',
      status: 'RESOLVED',
      confidence: 0.95,
      resolution_method: 'exact_match',
      declined_reason: null,
      disposition_reason: 'exact_match',
      is_reciprocal: true,
    },
    {
      bunk_request_id: 'req2',
      requester_cm_id: 12345,
      requested_cm_id: 67891,
      requested_name: 'Liam Garcia',
      request_type: 'BUNK_WITH',
      status: 'PENDING',
      confidence: 0.8,
      resolution_method: 'fuzzy_match',
      declined_reason: null,
      disposition_reason: 'high_confidence_match',
      is_reciprocal: false,
    },
  ],
}

function makeRealLocalStorage() {
  const store: Record<string, string> = {}
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value
    },
    removeItem: (key: string) => {
      Reflect.deleteProperty(store, key)
    },
    clear: () => {
      Object.keys(store).forEach((k) => Reflect.deleteProperty(store, k))
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() {
      return Object.keys(store).length
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  vi.stubGlobal('localStorage', makeRealLocalStorage())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Summer tables', () => {
  it('solver-runs-table', () => {
    const { container } = render(
      <SolverRunsTable
        runs={[run1, run2]}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        pinnedRunIds={['a', 'b']}
        onTogglePin={vi.fn()}
        onRowClick={vi.fn()}
        hasNextPage
        fetchNextPage={vi.fn()}
        totalItems={9}
      />
    )
    expectFixture('table', 'solver-runs-table', normalisedHtml(container))
  })

  it('pinned-comparison-panel', () => {
    const { container } = render(
      <PinnedComparisonPanel runA={pinA} runB={pinB} onClear={vi.fn()} />
    )
    expectFixture('table', 'pinned-comparison-panel', tablesOf(container))
  })

  it('solver-diagnostics-modal', () => {
    render(
      <SolverDiagnosticsModal
        isOpen
        onClose={() => {}}
        diagnostics={diagnostics}
        sessionCmId={1000001}
        year={2026}
      />
    )
    expectFixture('table', 'solver-diagnostics-modal', tablesOf(document.body))
  })

  it('solver-debug-impossibility-modal', () => {
    render(
      <SolverDebugImpossibilityModal
        isOpen
        onClose={() => {}}
        report={makeReport()}
        sessionCmId={12}
        year={2026}
      />
    )
    expectFixture('table', 'solver-debug-impossibility-modal', tablesOf(document.body))
  })

  it('new-trace-modal', async () => {
    vi.useRealTimers()
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <NewTraceModal
          isOpen
          onClose={vi.fn()}
          onRunTrace={vi.fn()}
          isRunning={false}
          year={2026}
        />
      </QueryClientProvider>
    )
    await userEvent.setup().click(screen.getByText(/browse/i))
    await screen.findByText('Olivia Chen', undefined, CAPTURE_WAIT)
    expectFixture('table', 'new-trace-modal', tablesOf(document.body))
  })

  it('disposition-detail', () => {
    const { container } = render(
      <DispositionDetail data={disposition} onRerunPhase={vi.fn()} onRunFromHere={vi.fn()} />
    )
    expectFixture('table', 'disposition-detail', tablesOf(container))
  })
})
