// Capture proof for family `button` (12b, commit A): the filled faces of the validation, solver and
// pipeline-debug modals, drawn from the UNMIGRATED code.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import PostValidationResultsModal from '../../components/PostValidationResultsModal'
import PreValidationResultsModal from '../../components/PreValidationResultsModal'
import SolverDebugImpossibilityModal from '../../components/SolverDebugImpossibilityModal'
import SolverDiagnosticsModal from '../../components/SolverDiagnosticsModal'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { RequestContext } from '../../components/pipeline-debug/sidebar/RequestContext'
import type { TraceData } from '../../components/pipeline-debug/types'
import type { ImpossibilityReport, SolverDiagnostics } from '../../services/solver'
import { makeImpossibilityReport } from '../../test/impossibilityReport'
import { expectFixture } from './fixture'
import { snip } from './snip'

vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock('../../components/impossibility/LazyCamperDetailsPanel', () => ({
  LazyCamperDetailsPanel: () => {
    throw new Error('Details failed to load')
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Test User' } }),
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

const olivia = {
  cm_id: 500,
  name: 'Olivia Chen',
  grade: 6,
  gender: 'F' as const,
  reason_codes: ['target_not_in_solver'],
  session_cm_id: 1000001,
}

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))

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
    total_impossible: 0,
    affected_campers: 0,
    by_reason: {},
    flat: [],
  },
}

function impossibleReport(): ImpossibilityReport {
  const item = {
    request_id: 'r1',
    reason_code: 'cross_session',
    reason_message: '',
    request_type: 'bunk_with',
    requester: { cm_id: 1000123, name: 'Emma Johnson', grade: 8, gender: 'F' as const },
    requestee: { cm_id: 1000456, name: 'Liam Garcia', grade: 9, gender: 'M' as const },
    detail: { req_sess: 12, target_sess: 13 },
    bucket: 'material_parent' as const,
  }
  return {
    total_impossible: 1,
    affected_campers: 1,
    by_reason: { cross_session: [item] },
    flat: [item],
    by_bucket_count: { material_parent: 1 },
  }
}

const preStats = {
  total_campers: 30,
  total_bunks: 4,
  total_capacity: 48,
  total_requests: 25,
  campers_with_requests: 18,
  campers_without_requests: 12,
}

function postResults(overrides: Record<string, unknown> = {}) {
  return {
    statistics: {
      total_campers: 50,
      assigned_campers: 50,
      unassigned_campers: 0,
      total_requests: 20,
      satisfied_requests: 18,
      request_satisfaction_rate: 0.9,
      bunks_at_capacity: 4,
      bunks_under_capacity: 0,
      bunks_over_capacity: 0,
      material_parent_requests: 12,
      satisfied_material_parent_requests: 10,
      material_parent_request_satisfaction_rate: 0.83,
      campers_with_unsatisfied_material_parent_requests: 2,
      best_effort_parent_requests: 8,
      satisfied_best_effort_parent_requests: 5,
      best_effort_parent_request_satisfaction_rate: 0.625,
      field_stats: {},
      ...overrides,
    },
    issues: [],
    validated_at: '2025-06-01T12:00:00Z',
  }
}

const traceData: TraceData = {
  pre_phase1: {
    original_text: 'I want to bunk with Emma Johnson',
    cleaned_text: 'I want to bunk with Emma Johnson',
    field_path: 'bunk_with',
    action: 'parsed',
    na_prefix_stripped: false,
    skip_reason: null,
    socialize_mapped_value: null,
    requester_info: { name: 'Liam Garcia', cm_id: 12345, grade: '5' },
    session_cm_ids: [1000001],
    staff_metadata: null,
  },
  phase1_parse: {
    ran: true,
    is_valid: true,
    parsed_intents: [
      {
        target_name: 'Emma Johnson',
        request_type: 'BUNK_WITH',
        confidence: 0.9,
        keywords_found: [],
        needs_clarification: false,
        reasoning: '',
        ai_reasoning_summary: null,
        parse_notes: '',
        temporal_info: null,
        csv_position: 0,
      },
    ],
    ai_raw_response: {},
    parse_request: {},
    error_message: null,
    ai_reasoning_summary: null,
    token_count: null,
    processing_time_ms: null,
    sanitization: {
      is_suspicious: false,
      risk_level: null,
      confidence_penalty: 0,
    },
  },
  validation: {
    type_validation: { passed: true, rejected: [] },
    temporal_conflicts: { filtered: 0, details: [] },
    source_text_validation: { rejected: 0, hallucinated_names: [], unit_names: [] },
  },
  phase2_resolution: [
    {
      target_name: 'Emma Johnson',
      fast_path_tried: [],
      fast_path_result: null,
      pipeline_strategies_tried: [],
      final_result: {
        person_name: 'Emma Johnson',
        person_cm_id: 54321,
        confidence: 0.95,
        method: 'exact_match',
        is_resolved: true,
        is_ambiguous: false,
        confidence_factors: {},
      },
      all_candidates: [],
      social_graph_details: {
        enhanced: false,
        connection_strength: null,
        shared_friends: null,
        smart_resolved: false,
        candidates_reranked: false,
      },
      staff_filtered: false,
      hallucination_detected: false,
      spread_filter_applied: false,
    },
  ],
  historical_verification: {
    ran: false,
    boost_applied: false,
    original_confidence: null,
    boosted_confidence: null,
  },
  phase3_disambiguation: [],
  batch_signals: {
    reciprocal: {
      detected: false,
      pair_cm_id: null,
      boost_applied: false,
      boost_amount: null,
    },
  },
  conflict_detection: { has_conflict: false, details: [] },
  disposition: {
    final_bunk_requests: [
      {
        bunk_request_id: null,
        requester_cm_id: 12345,
        requested_cm_id: 54321,
        requested_name: 'Emma Johnson',
        request_type: 'BUNK_WITH',
        status: 'RESOLVED',
        confidence: 0.95,
        resolution_method: 'exact_match',
        declined_reason: '',
        disposition_reason: '',
        is_reciprocal: false,
      },
    ],
  },
  dedup_save: {
    was_duplicate: false,
    kept_over: null,
    self_reference: { detected: false },
  },
}

describe('button capture 12b: modal faces', () => {
  const original = console.error
  beforeEach(() => {
    console.error = vi.fn()
    window.reportError = vi.fn()
  })
  afterEach(() => {
    console.error = original
  })

  it('PreValidationResultsModal.tsx:451 footer, both outcomes (outcomeGoodMd / outcomeNeutralMd)', () => {
    const { unmount } = render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: true,
          errors: [],
          warnings: [],
          statistics: preStats,
          impossibility_report: makeImpossibilityReport(),
        }}
        sessionLookup={() => 'Session'}
      />
    )
    expectFixture(
      'button',
      'pre-validation-results-modal-451-good',
      snip([screen.getByText('Got it!')])
    )
    unmount()
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: true,
          errors: [],
          warnings: [
            "The planned cabins can't hold everyone enrolled. Boys: 97 enrolled, 96 beds.",
          ],
          statistics: preStats,
          impossibility_report: makeImpossibilityReport({
            total_impossible: 1,
            affected_campers: 1,
            mp_campers_entirely_impossible: [olivia],
          }),
        }}
        sessionLookup={() => 'Session'}
      />
    )
    expectFixture(
      'button',
      'pre-validation-results-modal-451-neutral',
      snip([screen.getAllByText('Close').find((el) => el.tagName === 'BUTTON')!])
    )
  })

  it('PreValidationResultsModal.tsx:774 camper details retry (retryRed)', () => {
    render(
      <PreValidationResultsModal
        sessionCmId={1000001}
        isOpen
        onClose={() => {}}
        results={{
          valid: false,
          errors: [],
          warnings: [],
          statistics: preStats,
          impossibility_report: makeImpossibilityReport({
            total_impossible: 1,
            affected_campers: 1,
            by_reason: {
              target_not_in_solver: [
                {
                  request_id: 'r1',
                  reason_code: 'target_not_in_solver',
                  reason_message: '',
                  request_type: 'bunk_with',
                  requester: { cm_id: 500, name: 'Olivia Chen', grade: 6, gender: 'F' },
                  requestee: null,
                  detail: {},
                  bucket: 'material_parent' as const,
                },
              ],
            },
            mp_campers_entirely_impossible: [olivia],
          }),
        }}
        sessionLookup={() => 'Session'}
      />
    )
    fireEvent.click(screen.getByText('Olivia Chen'))
    expectFixture(
      'button',
      'pre-validation-results-modal-774',
      snip(q('button.bg-card').filter((b) => b.textContent === 'Close'))
    )
  })

  it('PostValidationResultsModal.tsx:1395 footer, both outcomes (outcomeGoodMd / outcomeNeutralMd)', () => {
    const { unmount } = render(
      <MemoryRouter>
        <PostValidationResultsModal
          sessionCmId={1000001}
          isOpen
          onClose={() => {}}
          results={postResults()}
        />
      </MemoryRouter>
    )
    expectFixture(
      'button',
      'post-validation-results-modal-1395-good',
      snip([screen.getByText('Looks Great!')])
    )
    unmount()
    render(
      <MemoryRouter>
        <PostValidationResultsModal
          sessionCmId={1000001}
          isOpen
          onClose={() => {}}
          results={postResults({ material_parent_request_satisfaction_rate: 0.5 })}
        />
      </MemoryRouter>
    )
    expectFixture(
      'button',
      'post-validation-results-modal-1395-neutral',
      snip([screen.getAllByText('Close').find((el) => el.tagName === 'BUTTON')!])
    )
  })

  it('PostValidationResultsModal.tsx:1422 camper details retry (retryRed)', () => {
    render(
      <MemoryRouter>
        <PostValidationResultsModal
          sessionCmId={1000001}
          isOpen
          onClose={() => {}}
          results={postResults()}
          impossibilityReport={makeImpossibilityReport({
            total_impossible: 1,
            affected_campers: 1,
            mp_campers_entirely_impossible: [olivia],
          })}
        />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByText('Olivia Chen'))
    expectFixture(
      'button',
      'post-validation-results-modal-1422',
      snip(q('button.bg-card').filter((b) => b.textContent === 'Close'))
    )
  })

  it('SolverDiagnosticsModal.tsx:180 camper details retry (retryRed)', () => {
    render(
      <SolverDiagnosticsModal
        isOpen
        onClose={() => {}}
        diagnostics={diagnostics}
        sessionCmId={1000001}
        year={2026}
      />
    )
    fireEvent.click(screen.getByText('Emma Johnson'))
    expectFixture(
      'button',
      'solver-diagnostics-modal-180',
      snip(q('button.bg-card').filter((b) => b.textContent === 'Close'))
    )
  })

  it('SolverDebugImpossibilityModal.tsx:491 camper details retry (retryRed)', () => {
    render(
      <SolverDebugImpossibilityModal
        isOpen
        onClose={() => {}}
        report={impossibleReport()}
        sessionCmId={12}
        year={2026}
      />
    )
    fireEvent.click(screen.getAllByText('Emma Johnson')[0]!)
    expectFixture(
      'button',
      'solver-debug-impossibility-modal-491',
      snip(q('button.bg-card').filter((b) => b.textContent === 'Close'))
    )
  })

  it('NewTraceModal.tsx:311 load and :503 run trace (amber600Md / amber600MdIconDim)', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NewTraceModal
          isOpen
          onClose={vi.fn()}
          onRunTrace={vi.fn()}
          isRunning={false}
          year={2026}
        />
      </QueryClientProvider>
    )
    await userEvent.setup().click(screen.getByText(/paste cm id/i))
    expectFixture(
      'button',
      'new-trace-modal-311',
      snip([screen.getByRole('button', { name: 'Load' })])
    )
    expectFixture(
      'button',
      'new-trace-modal-503',
      snip([screen.getByRole('button', { name: /run trace/i })])
    )
  })

  it('pipeline-debug/sidebar/RequestContext.tsx:183 confirm reprocess (amberXs)', async () => {
    render(<RequestContext traceData={traceData} activeIntentIndex={0} onReprocess={vi.fn()} />)
    await userEvent.setup().click(screen.getByText('Reprocess from source'))
    expectFixture(
      'button',
      'request-context-183',
      snip([screen.getByRole('button', { name: 'Confirm' })])
    )
  })
})
