// Commit A for plan 13 (summer debug tools): key/value and disclosure looks in the pipeline
// panels, ParsedRequestsPanel, RawDataPanel, PreValidationResultsModal, the solver debug drawer and
// sweep panel, and the prompt editor hint, pinned on the unmigrated code. Trace data is copied from
// components/pipeline-debug/panels/DetailPanels.test.tsx (fictional names).
import { fireEvent, render, screen } from '@testing-library/react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import { RawDataPanel } from '../../components/camper/RawDataPanel'
import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import PreValidationResultsModal from '../../components/PreValidationResultsModal'
import { BatchSignalsDetail } from '../../components/pipeline-debug/panels/BatchSignalsDetail'
import { ConflictDetail } from '../../components/pipeline-debug/panels/ConflictDetail'
import { DedupDetail } from '../../components/pipeline-debug/panels/DedupDetail'
import { DispositionDetail } from '../../components/pipeline-debug/panels/DispositionDetail'
import { HistoricalDetail } from '../../components/pipeline-debug/panels/HistoricalDetail'
import { Phase1Detail } from '../../components/pipeline-debug/panels/Phase1Detail'
import { Phase2Detail } from '../../components/pipeline-debug/panels/Phase2Detail'
import { Phase3Detail } from '../../components/pipeline-debug/panels/Phase3Detail'
import { PhaseHeader } from '../../components/pipeline-debug/panels/PhaseHeader'
import { PrePhase1Detail } from '../../components/pipeline-debug/panels/PrePhase1Detail'
import { ValidationDetail } from '../../components/pipeline-debug/panels/ValidationDetail'
import type {
  PrePhase1Trace,
  Phase1Trace,
  ValidationTrace,
  Phase2IntentTrace,
  HistoricalVerificationTrace,
  Phase3IntentTrace,
  BatchSignalsTrace,
  DispositionTrace,
  DedupSaveTrace,
} from '../../components/pipeline-debug/types'
import { DrillDownDrawer } from '../../pages/summer/SolverDebugPage/DrillDownDrawer'
import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import type { SolverRun } from '../../hooks/useSolverRuns'
import { makeImpossibilityReport } from '../../test/impossibilityReport'
import { KIT_BAND_STOP, KIT_BAND_WARN } from '../tokens'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../components/CamperDetailsPanel', () => ({
  default: () => <div />,
}))
vi.mock('../../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => ({
    data: { prompts: [{ name: 'parse_bunk_with', modified: '2026-06-01T00:00:00Z' }] },
    isLoading: false,
    error: null,
  }),
  usePrompt: () => ({
    data: { content: 'Parse the request.' },
    isLoading: false,
    error: null,
  }),
  useUpdatePrompt: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

// Common action callbacks
const defaultActions = {
  onRerunPhase: vi.fn(),
  onRunFromHere: vi.fn(),
  activeTab: 0,
  onTabChange: vi.fn(),
}

// ---- Mock trace data ----

const prePhase1: PrePhase1Trace = {
  action: 'parsed',
  skip_reason: null,
  original_text: 'bunk with Emma Johnson and Liam Garcia',
  cleaned_text: 'bunk with Emma Johnson and Liam Garcia',
  na_prefix_stripped: false,
  staff_metadata: { name: 'Camp Staff', timestamp: '2026-03-15' },
  field_path: 'ai_parse',
  socialize_mapped_value: null,
  session_cm_ids: [1000001, 1000002],
  requester_info: { cm_id: 12345, name: 'Test Parent', grade: '5' },
}

const phase1: Phase1Trace = {
  ran: true,
  parse_request: { prompt: 'test prompt' },
  parsed_intents: [
    {
      target_name: 'Emma Johnson',
      request_type: 'BUNK_WITH',
      confidence: 0.95,
      keywords_found: ['bunk with'],
      reasoning: 'Clear request for named camper',
      ai_reasoning_summary: 'Reasoning model chain-of-thought',
      parse_notes: 'Full name provided',
      needs_clarification: false,
      temporal_info: null,
      csv_position: 1,
    },
    {
      target_name: 'Liam Garcia',
      request_type: 'BUNK_WITH',
      confidence: 0.88,
      keywords_found: ['and'],
      reasoning: 'Second named camper in conjunction',
      ai_reasoning_summary: null,
      parse_notes: '',
      needs_clarification: false,
      temporal_info: null,
      csv_position: 2,
    },
  ],
  ai_raw_response: { model: 'gpt-5-nano', choices: [{ text: 'response' }] },
  ai_reasoning_summary: 'Overall reasoning for the parse',
  token_count: 342,
  processing_time_ms: 1200,
  sanitization: { is_suspicious: false, risk_level: null, confidence_penalty: 0 },
  is_valid: true,
  error_message: null,
}

const validation: ValidationTrace = {
  type_validation: { passed: true, rejected: [] },
  temporal_conflicts: { filtered: 1, details: ['Prior bunk request superseded'] },
  source_text_validation: { rejected: 0, hallucinated_names: [], unit_names: [] },
}

const phase2Intents: Phase2IntentTrace[] = [
  {
    target_name: 'Emma Johnson',
    fast_path_tried: ['prior_bunkmate', 'ai_id_validation'],
    fast_path_result: null,
    pipeline_strategies_tried: [
      { strategy: 'exact_match', confidence: 0.95, resolved: true, candidates_found: 1 },
    ],
    all_candidates: [
      {
        person_cm_id: 67890,
        name: 'Emma Johnson',
        session_cm_id: 1000001,
        grade: 5,
        school: 'Riverside Elementary',
        score_breakdown: { session_match: 0.3, grade_proximity: 0.2 },
      },
    ],
    final_result: {
      person_cm_id: 67890,
      person_name: 'Emma Johnson',
      confidence: 0.95,
      method: 'exact_match',
      is_resolved: true,
      is_ambiguous: false,
      confidence_factors: { session_match: true },
    },
    staff_filtered: false,
    hallucination_detected: false,
    social_graph_details: {
      enhanced: false,
      connection_strength: null,
      shared_friends: null,
      smart_resolved: false,
      candidates_reranked: false,
    },
    spread_filter_applied: false,
  },
  {
    target_name: 'Liam Garcia',
    fast_path_tried: [],
    fast_path_result: null,
    pipeline_strategies_tried: [
      { strategy: 'fuzzy_match', confidence: 0.8, resolved: true, candidates_found: 2 },
    ],
    all_candidates: [
      {
        person_cm_id: 67891,
        name: 'Liam Garcia',
        session_cm_id: 1000001,
        grade: 5,
        school: 'Oak Valley Middle',
        score_breakdown: { session_match: 0.3 },
      },
    ],
    final_result: {
      person_cm_id: 67891,
      person_name: 'Liam Garcia',
      confidence: 0.8,
      method: 'fuzzy_match',
      is_resolved: true,
      is_ambiguous: false,
      confidence_factors: {},
    },
    staff_filtered: false,
    hallucination_detected: false,
    social_graph_details: {
      enhanced: true,
      connection_strength: 0.7,
      shared_friends: 3,
      smart_resolved: false,
      candidates_reranked: true,
    },
    spread_filter_applied: false,
  },
]

const historical: HistoricalVerificationTrace = {
  ran: true,
  boost_applied: true,
  original_confidence: 0.7,
  boosted_confidence: 0.85,
}

const phase3Intents: Phase3IntentTrace[] = [
  {
    target_name: 'Emma Johnson',
    ran: true,
    candidates_sent: [
      { person_cm_id: 67890, name: 'Emma Johnson', grade: 5 },
      { person_cm_id: 67892, name: 'Emma Johns', grade: 6 },
    ],
    ai_context: { session: '1', requester_grade: '5' },
    ai_selection: 67890,
    ai_reasoning: 'Best match based on session and grade proximity',
    ai_reasoning_summary: 'Chain-of-thought reasoning from model',
    result: 'resolved',
    confidence_before: 0.5,
    confidence_after: 0.9,
  },
]

const batchSignals: BatchSignalsTrace = {
  reciprocal: { detected: true, boost_applied: true, boost_amount: 0.1, pair_cm_id: 67890 },
}

const dedupSave: DedupSaveTrace = {
  was_duplicate: false,
  kept_over: null,
  self_reference: { detected: false },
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
      status: 'RESOLVED',
      confidence: 0.8,
      resolution_method: 'fuzzy_match',
      declined_reason: null,
      disposition_reason: 'high_confidence_match',
      is_reciprocal: false,
    },
  ],
}

const panels: Array<[string, () => React.ReactElement]> = [
  ['pre-phase1', () => <PrePhase1Detail data={prePhase1} {...defaultActions} />],
  ['phase1', () => <Phase1Detail data={phase1} {...defaultActions} />],
  ['validation', () => <ValidationDetail data={validation} {...defaultActions} />],
  ['phase2', () => <Phase2Detail data={phase2Intents} {...defaultActions} />],
  ['historical', () => <HistoricalDetail data={historical} {...defaultActions} />],
  ['phase3', () => <Phase3Detail data={phase3Intents} {...defaultActions} />],
  [
    'batch-signals',
    () => <BatchSignalsDetail data={batchSignals} disposition={disposition} {...defaultActions} />,
  ],
  [
    'conflict',
    () => (
      <ConflictDetail
        data={{
          has_conflict: true,
          details: [{ type: 'enrollment', message: 'Not enrolled in session' }, 'Simple conflict'],
        }}
        {...defaultActions}
      />
    ),
  ],
  ['disposition', () => <DispositionDetail data={disposition} {...defaultActions} />],
  ['dedup', () => <DedupDetail data={dedupSave} disposition={disposition} {...defaultActions} />],
  [
    'phase-header',
    () => (
      <PhaseHeader
        phase="phase1"
        status="ran"
        metrics={
          <div className="flex items-baseline gap-3 py-1">
            <span className="text-muted-foreground shrink-0 text-xs font-medium">Intents</span>
            <span className="text-foreground text-sm">2</span>
          </div>
        }
      />
    ),
  ],
]

const request = (overrides: Record<string, unknown>) =>
  ({
    id: 'req-1',
    requester_id: 1000001,
    requestee_id: 1000002,
    request_type: 'bunk_with',
    status: 'resolved',
    requestedPersonName: 'Liam Garcia',
    original_text: 'bunk with Liam Garcia',
    confidence_score: 0.9,
    source_field: 'share_bunk_with',
    session_id: 1000001,
    year: 2026,
    is_reciprocal: false,
    keywords_found: ['bunk with'],
    ai_reasoning: { reasoning: 'Named camper' },
    ...overrides,
  }) as never

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: summer debug', () => {
  it.each(panels)('keyvalue: pipeline panel %s', (name, make) => {
    const view = render(make())
    expectFixture('keyvalue', name, normalisedHtml(view.container))
  })

  it('disclosure: phase 1 sections, one open', () => {
    const view = render(<Phase1Detail data={phase1} {...defaultActions} />)
    fireEvent.click(screen.getByText('Raw AI Response'))
    expectFixture('disclosure', 'phase1-sections', normalisedHtml(view.container))
  })

  it('keyvalue: parsed requests details grid (resolved and unresolved)', () => {
    const view = render(
      <ParsedRequestsPanel
        requests={[
          request({}),
          request({
            id: 'req-2',
            requestee_id: -3,
            requestedPersonName: 'Olivia',
            confidence_score: 0.5,
          }),
        ]}
      />
    )
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    for (const card of screen.getAllByText(/Bunk With/)) fireEvent.click(card.closest('button')!)
    const grids = Array.from(view.container.querySelectorAll('div.grid.grid-cols-2.gap-3.text-xs'))
    expect(grids).toHaveLength(2)
    expectFixture(
      'keyvalue',
      'parsed-requests-details',
      grids.map((g) => normalisedOuterHtml(g)).join('\n')
    )
  })

  it('keyvalue: raw data panel', () => {
    const view = render(
      <RawDataPanel
        data={{
          share_bunk_with: 'fixture share',
          do_not_share_bunk_with: 'fixture do-not',
          internal_bunk_notes: 'fixture internal',
          bunking_notes_notes: 'fixture bunking',
          ret_parent_socialize_with_best: 'fixture social',
          first_name: 'Emma',
          last_name: 'Johnson',
          person_cm_id: 1000001,
        }}
        year={2026}
        defaultExpanded={true}
      />
    )
    expectFixture('keyvalue', 'raw-data-panel', normalisedHtml(view.container))
  })

  it('disclosure: pre-validation danger and warn details', () => {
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
      warnings: [],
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
    const details = Array.from(document.querySelectorAll('details'))
    const danger = details.find((d) =>
      d.querySelector('summary')?.className.includes(KIT_BAND_STOP)
    )
    const warn = details.find((d) => d.querySelector('summary')?.className.includes(KIT_BAND_WARN))
    expect(danger).toBeDefined()
    expect(warn).toBeDefined()
    expectFixture('disclosure', 'prevalidation-danger', normalisedOuterHtml(danger!))
    expectFixture('disclosure', 'prevalidation-warn', normalisedOuterHtml(warn!))
  })

  it('disclosure: drill-down config and sweep toggle', () => {
    const run = {
      id: 'a',
      run_id: 'run_abc',
      status: 'success',
      created: '2026-05-08T10:14:00Z',
      stats: {
        status: 'OPTIMAL',
        walltime_seconds: 23.1,
        num_branches: 3210,
        num_conflicts: 147,
        model_num_variables: 14801,
        model_num_constraints: 46719,
        constraint_type_breakdown: { bool_and: 12403, bool_or: 96, linear: 33890 },
        solution_info: 'feasibility_jump_search worker 3',
        objective_value: 12847,
      },
      details: {
        git_sha: '8c9d2e7',
        source_label: '2 · CM',
        sweep_label: 'post-cleanup',
        config_snapshot: { 'constraint.grade_spread.max': '2' },
      },
    } as SolverRun
    const drawer = render(<DrillDownDrawer run={run} onClose={vi.fn()} />)
    const config = document.querySelector('details')
    expect(config).not.toBeNull()
    expectFixture('disclosure', 'drilldown-config', normalisedOuterHtml(config!))
    drawer.unmount()

    const sweep = render(
      <SweepPanel
        sessions={[{ id: '1', cm_id: 1, name: 'Session 1', year: 2026 }]}
        scenarios={[]}
        onRunSweep={vi.fn()}
        onCancelSweep={vi.fn()}
        inFlightSweep={null}
      />
    )
    const toggle = sweep.container.querySelector('button[aria-expanded]')!
    const closed = normalisedOuterHtml(toggle)
    fireEvent.click(toggle)
    const open = normalisedOuterHtml(sweep.container.querySelector('button[aria-expanded]')!)
    expectFixture('disclosure', 'sweep-toggle', `${closed}\n${open}`)
  })

  it('kbd: the prompt editor save hint', () => {
    render(<PromptEditorTab />)
    const hint = screen.getByText(/to save/).closest('p')!
    expectFixture('kbd', 'prompt-editor-hint', normalisedOuterHtml(hint))
  })
})
