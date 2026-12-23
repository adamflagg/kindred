// Capture proof for family `state` (07a, commit A): debug and pipeline-debug spinners.
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import { ParseAnalysisFilters } from '../../components/debug/ParseAnalysisFilters'
import { ParseAnalysisGroupedList } from '../../components/debug/ParseAnalysisGroupedList'
import { ParseAnalysisList } from '../../components/debug/ParseAnalysisList'
import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import { RequestContext } from '../../components/pipeline-debug/sidebar/RequestContext'
import type { TraceData } from '../../components/pipeline-debug/types'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

interface QueryState {
  data: unknown
  isLoading: boolean
  error: Error | null
}
const prompts = vi.hoisted((): { list: QueryState; content: QueryState; saving: boolean } => ({
  list: { data: undefined, isLoading: false, error: null },
  content: { data: undefined, isLoading: false, error: null },
  saving: false,
}))
vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => prompts.list,
  usePrompt: () => prompts.content,
  useUpdatePrompt: () => ({ isPending: prompts.saving, mutateAsync: vi.fn() }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))
interface TraceQuery {
  data: unknown
  isLoading: boolean
  isError: boolean
}
const traceHooks = vi.hoisted((): { persons: TraceQuery; requests: TraceQuery } => ({
  persons: { data: undefined, isLoading: false, isError: false },
  requests: { data: undefined, isLoading: false, isError: false },
}))
vi.mock('../../hooks/useSearchPersons', () => ({ useSearchPersons: () => traceHooks.persons }))
vi.mock('../../hooks/useOriginalRequestsByCamper', () => ({
  useOriginalRequestsByCamper: () => traceHooks.requests,
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() => new Promise(() => {})),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

beforeEach(() => {
  prompts.list = { data: undefined, isLoading: false, error: null }
  prompts.content = { data: undefined, isLoading: false, error: null }
  prompts.saving = false
  traceHooks.persons = { data: undefined, isLoading: false, isError: false }
  traceHooks.requests = { data: undefined, isLoading: false, isError: false }
})

const noop = () => {}

const minimalTraceData: TraceData = {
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

const DEBUG_ITEM = {
  id: 'orig-1',
  requester_name: 'Emma Johnson',
  requester_cm_id: 1001,
  source_field: 'bunk_request_form',
  original_text: 'Please bunk with Sofia',
  year: 2026,
  has_debug_result: false,
  has_production_result: true,
}
const CAMPER = {
  requester_cm_id: 1001,
  requester_name: 'Emma Johnson',
  fields: [
    {
      original_request_id: 'req-1',
      source_field: 'bunk_request_form',
      original_text: 'Please bunk with Sofia',
      has_debug_result: true,
      has_production_result: true,
    },
  ],
}

describe('state capture: parse analysis', () => {
  it('ParseAnalysisList loading', () => {
    const { container } = render(
      <ParseAnalysisList
        items={[]}
        selectedId={null}
        onSelect={noop}
        onReparse={noop}
        reparsingIds={new Set()}
        isLoading
      />
    )
    expectFixture('state', 'parse-analysis-list-loading', normalisedHtml(container))
  })
  it('ParseAnalysisList row reparsing', () => {
    const { container } = render(
      <ParseAnalysisList
        items={[DEBUG_ITEM]}
        selectedId={null}
        onSelect={noop}
        onReparse={noop}
        reparsingIds={new Set(['orig-1'])}
      />
    )
    expectFixture('state', 'parse-analysis-list-row-reparsing', normalisedHtml(container))
  })
  it('ParseAnalysisGroupedList loading', () => {
    const { container } = render(
      <ParseAnalysisGroupedList
        items={[]}
        isLoading
        reparsingCmIds={new Set()}
        clearingCmIds={new Set()}
        onReparseCamper={noop}
        onClearCamper={noop}
        searchQuery=""
        selectedCamperCmId={null}
        onCamperSelect={noop}
      />
    )
    expectFixture('state', 'parse-analysis-grouped-list-loading', normalisedHtml(container))
  })
  it('ParseAnalysisGroupedList clearing and reparsing', () => {
    const { container } = render(
      <ParseAnalysisGroupedList
        items={[CAMPER]}
        isLoading={false}
        reparsingCmIds={new Set([1001])}
        clearingCmIds={new Set([1001])}
        onReparseCamper={noop}
        onClearCamper={noop}
        searchQuery=""
        selectedCamperCmId={null}
        onCamperSelect={noop}
      />
    )
    expectFixture('state', 'parse-analysis-grouped-list-busy-rows', normalisedHtml(container))
  })
  it('ParseAnalysisFilters reparsing and clearing', () => {
    const { container } = render(
      <ParseAnalysisFilters
        sessions={[]}
        selectedSessionCmId={null}
        onSessionChange={noop}
        selectedSourceField={null}
        onSourceFieldChange={noop}
        searchQuery=""
        onSearchChange={noop}
        onReparseSelected={noop}
        onClearAll={noop}
        isReparsing
        isClearing
        selectedCount={2}
      />
    )
    expectFixture('state', 'parse-analysis-filters-busy', normalisedHtml(container))
  })
  it('ParseAnalysisDetail loading', () => {
    const { container } = render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1001}
        fields={CAMPER.fields}
        parseResults={[null]}
        isLoading
      />
    )
    expectFixture('state', 'parse-analysis-detail-loading', normalisedHtml(container))
  })
  it('ParseAnalysisDetail reparsing', () => {
    const { container } = render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1001}
        fields={CAMPER.fields}
        parseResults={[null]}
        onReparse={noop}
        isReparsing
      />
    )
    expectFixture('state', 'parse-analysis-detail-reparsing', normalisedHtml(container))
  })
})

describe('state capture: prompt editor', () => {
  it('PromptEditorTab list loading', () => {
    prompts.list = { data: undefined, isLoading: true, error: null }
    const { container } = render(<PromptEditorTab />)
    expectFixture('state', 'prompt-editor-tab-list-loading', normalisedHtml(container))
  })
  it('PromptEditorTab saving', () => {
    prompts.list = {
      data: { prompts: [{ name: 'bunk_parse', updated_at: null }] },
      isLoading: false,
      error: null,
    }
    prompts.content = { data: undefined, isLoading: true, error: null }
    prompts.saving = true
    const { container } = render(<PromptEditorTab />)
    expectFixture('state', 'prompt-editor-tab-saving', normalisedHtml(container))
  })
})

describe('state capture: pipeline debug', () => {
  it('NewTraceModal searching', async () => {
    traceHooks.persons = { data: undefined, isLoading: true, isError: false }
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    const el = await screen.findByText('Searching...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'new-trace-modal-searching', normalisedOuterHtml(el))
  })
  it('NewTraceModal loading pasted requests', async () => {
    traceHooks.requests = { data: undefined, isLoading: true, isError: false }
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Paste CM ID'))
    fireEvent.change(screen.getByPlaceholderText(/Enter a CampMinder ID/), {
      target: { value: '1000001' },
    })
    await userEvent.click(screen.getByText('Load'))
    const el = await screen.findByText('Loading requests...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'new-trace-modal-loading-requests', normalisedOuterHtml(el))
  })
  it('NewTraceModal browse loading', async () => {
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Browse'))
    const el = await screen.findByText('Loading requests...', undefined, CAPTURE_WAIT)
    expectFixture('state', 'new-trace-modal-browse-loading', normalisedOuterHtml(el))
  })
  it('NewTraceModal running', () => {
    renderCapture(<NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning year={2026} />)
    const btn = screen.getByRole('button', { name: /run trace/i })
    expectFixture('state', 'new-trace-modal-running', normalisedOuterHtml(btn))
  })
  it('PipelineBatchList loading', () => {
    const { container } = render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={noop}
        onRowClick={noop}
        isLoading
      />
    )
    expectFixture('state', 'pipeline-batch-list-loading', normalisedHtml(container))
  })
  it('PipelineRunSelector pinning', () => {
    const { container } = render(
      <PipelineRunSelector
        runs={[
          {
            id: 'rec1',
            run_id: 'run-abc-123',
            year: 2026,
            session: 'all',
            source_fields: ['bunk_with'],
            limit_param: 0,
            force: false,
            trace_count: 4,
            status_breakdown: { resolved: 3, pending: 1, declined: 0, skipped: 0 },
            pinned: false,
            // A West Coast time with its offset, so the run label reads the same on every machine.
            created: '2026-03-15T03:30:00-07:00',
          },
        ]}
        selectedRunId="run-abc-123"
        onSelectRun={noop}
        onTogglePin={noop}
        isPinning
      />
    )
    expectFixture('state', 'pipeline-run-selector-pinning', normalisedHtml(container))
  })
  it('RequestContext reprocessing', () => {
    const { container } = render(
      <RequestContext
        traceData={minimalTraceData}
        activeIntentIndex={0}
        onReprocess={noop}
        isReprocessing
      />
    )
    expectFixture('state', 'request-context-reprocessing', normalisedHtml(container))
  })
})
