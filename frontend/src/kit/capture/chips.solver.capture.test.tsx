// Capture proof for family `chip` (03a, commit A): solver and pipeline debug chips. Inputs follow
// tables.summer.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import SolverDebugImpossibilityModal from '../../components/SolverDebugImpossibilityModal'
import SolverDiagnosticsModal from '../../components/SolverDiagnosticsModal'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import PreValidationResultsModal from '../../components/PreValidationResultsModal'
import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import { makeImpossibilityReport } from '../../test/impossibilityReport'
import type { SolverRun } from '../../hooks/useSolverRuns'
import { PinnedComparisonPanel } from '../../pages/summer/SolverDebugPage/PinnedComparisonPanel'
import { SolverRunsTable } from '../../pages/summer/SolverDebugPage/SolverRunsTable'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import type { ImpossibilityReport, SolverDiagnostics } from '../../services/solver'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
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

describe('chip capture 03a: solver and pipeline debug', () => {
  it('SolverRunsTable.tsx:310 every run status and the sweep chips', () => {
    const statuses = [
      ['OPTIMAL', undefined],
      ['FEASIBLE', undefined],
      ['INFEASIBLE', undefined],
      [undefined, 'pending'],
      [undefined, 'running'],
      [undefined, 'success'],
      [undefined, 'failed'],
      [undefined, 'cancelled'],
    ] as const
    const runs: SolverRun[] = statuses.map(([stat, life], i) => ({
      ...run1,
      id: `r${i}`,
      run_id: `run_${i}`,
      status: life ?? 'success',
      stats: { ...run1.stats, ...(stat ? { status: stat } : { status: undefined }) },
      details: {
        ...run1.details,
        sweep_id: i % 2 === 0 ? 'sw_1' : null,
        sweep_label: 'post-cleanup',
      },
    })) as SolverRun[]
    const { container } = render(
      <SolverRunsTable
        runs={runs}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        pinnedRunIds={[]}
        onTogglePin={vi.fn()}
        onRowClick={vi.fn()}
        hasNextPage={false}
        fetchNextPage={vi.fn()}
        totalItems={8}
      />
    )
    expectFixture('chip', 'solver-runs-table-statuses', normalisedHtml(container))
  })

  it('PinnedComparisonPanel.tsx:99 attendee drift warning', () => {
    const { container } = render(
      <PinnedComparisonPanel
        runA={{ ...pinA, details: { ...pinA.details, session_attendee_count: 120 } }}
        runB={{ ...pinB, details: { ...pinB.details, session_attendee_count: 118 } }}
        onClear={vi.fn()}
      />
    )
    expectFixture('chip', 'pinned-comparison-panel-drift', normalisedHtml(container))
  })

  it('SolverDiagnosticsModal.tsx:132 one item', () => {
    render(
      <SolverDiagnosticsModal
        isOpen
        onClose={() => {}}
        diagnostics={diagnostics}
        sessionCmId={1000001}
        year={2026}
      />
    )
    expectFixture('chip', 'solver-diagnostics-modal-one-item', normalisedHtml(document.body))
  })

  it('SolverDebugImpossibilityModal.tsx:103 bucket chips and reason codes', () => {
    render(
      <SolverDebugImpossibilityModal
        isOpen
        onClose={() => {}}
        report={makeReport()}
        sessionCmId={12}
        year={2026}
      />
    )
    expectFixture('chip', 'solver-debug-impossibility-modal-chips', normalisedHtml(document.body))
  })

  it.each([
    ['checking', { preCheckIsLoading: true }],
    ['failed', { preCheckIsError: true }],
    ['issues', { preCheckImpossibilityCount: 3, preCheckEntirelyImpossibleCount: 2 }],
    ['clean', { preCheckImpossibilityCount: 0 }],
  ])('SweepPanel.tsx:165 pre-check chip %s', (key, props) => {
    const { container } = render(
      <SweepPanel
        sessions={[{ id: '1', cm_id: 1, name: 'Session 1', year: 2026 }]}
        scenarios={[]}
        onRunSweep={vi.fn()}
        onCancelSweep={vi.fn()}
        inFlightSweep={
          key === 'checking' ? { sweep_id: 'sw_1', completed: 1, total: 4, budgets: [] } : null
        }
        {...props}
      />
    )
    expectFixture('chip', `sweep-panel-pre-check-${key}`, normalisedHtml(container))
  })

  it('PreValidationResultsModal.tsx:162 counts, too few beds and a reason group', () => {
    const item = {
      request_id: 'r1',
      reason_code: 'grade_compatibility',
      reason_message: 'Emma and Riley Sam span 2 grade levels',
      request_type: 'bunk_with',
      requester: { cm_id: 1, name: 'Emma', grade: 3, gender: 'F' },
      requestee: { cm_id: 2, name: 'Riley Sam', grade: 5, gender: 'F' },
      detail: { gap: 2, max_gap_allowed: 1 },
      bucket: 'material_parent' as const,
    }
    const results = {
      valid: true,
      errors: [],
      warnings: ["The planned cabins can't hold everyone enrolled. Boys: 97 enrolled, 96 beds."],
      statistics: {
        total_campers: 30,
        total_bunks: 4,
        total_capacity: 48,
        total_requests: 25,
        campers_with_requests: 18,
        campers_without_requests: 12,
      },
      impossibility_report: makeImpossibilityReport({
        total_impossible: 1,
        affected_campers: 2,
        by_reason: { grade_compatibility: [item] },
        flat: [item],
        mp_campers_entirely_impossible: [
          {
            cm_id: 500,
            name: 'Olivia Chen',
            grade: 6,
            gender: 'F',
            reason_codes: ['target_not_in_solver'],
            session_cm_id: 1000001,
          },
        ],
      }),
    }
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={results}
        sessionLookup={() => 'Session'}
      />
    )
    expectFixture('chip', 'pre-validation-results-modal', normalisedHtml(document.body))
  })

  it('NewTraceModal.tsx:429 processed and unprocessed', async () => {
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
    expectFixture('chip', 'new-trace-modal-browse', normalisedHtml(document.body))
  })
})
