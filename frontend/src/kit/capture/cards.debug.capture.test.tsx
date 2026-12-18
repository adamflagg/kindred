// Kit capture 02b (cards): the summer debug tools' card surfaces (parse analysis list, grouped list,
// field card, filter bar, intent card, prompt editor) and the pipeline debug panel, run selector and
// batch list. Mocks follow states.debug.capture.test.tsx and PipelineBatchList.test.tsx; data is
// fictional. Fixtures generated on the unmigrated code (commit A).
import { render } from '@testing-library/react'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import { ParseAnalysisFilters } from '../../components/debug/ParseAnalysisFilters'
import { ParseAnalysisGroupedList } from '../../components/debug/ParseAnalysisGroupedList'
import { ParseAnalysisList } from '../../components/debug/ParseAnalysisList'
import { ParseIntentCard } from '../../components/debug/ParseIntentCard'
import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import { PipelineDetailPanel } from '../../components/pipeline-debug/PipelineDetailPanel'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import type {
  PipelineRun,
  PipelineSummaryItem,
  TraceData,
} from '../../components/pipeline-debug/types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => ({
    data: { prompts: [{ name: 'bunk_parse', filename: 'bunk_parse.txt', updated_at: null }] },
    isLoading: false,
    error: new Error('Prompt list unavailable'),
  }),
  usePrompt: () => ({ data: undefined, isLoading: false, error: null }),
  useUpdatePrompt: () => ({
    isPending: false,
    isError: true,
    error: new Error('Disk full'),
    mutateAsync: vi.fn(),
  }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))

// jsdom has no layout, so the row virtualiser would render nothing: give the viewport a size.
const originalRect = Element.prototype.getBoundingClientRect
afterAll(() => {
  Element.prototype.getBoundingClientRect = originalRect
})
beforeAll(() => {
  for (const [key, value] of [
    ['clientHeight', 600],
    ['clientWidth', 1024],
    ['offsetHeight', 600],
    ['offsetWidth', 1024],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, value })
  }
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    const rect = originalRect.call(this)
    if (rect.width === 0 && rect.height === 0) {
      return {
        ...rect,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1024,
        bottom: 600,
        width: 1024,
        height: 600,
        toJSON() {
          return {}
        },
      }
    }
    return rect
  }
})

const noop = () => {}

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

const RUN: PipelineRun = {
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
}

const ITEM: PipelineSummaryItem = {
  id: 'sum1',
  run_id: 'run-abc-123',
  trace_id: 'trace-001',
  original_request_id: 'orig-001',
  bunk_request_id: 'br-001',
  requester_cm_id: 12345,
  requester_name: 'Emma Johnson',
  target_name: 'Liam Garcia',
  source_field: 'bunk_request_form',
  session_cm_id: 1000001,
  request_type: 'BUNK_WITH',
  final_status: 'RESOLVED',
  final_confidence: 0.95,
  resolution_method: 'exact_match',
  phase3_triggered: false,
  ai_reasoning_summary: 'Clear request for named camper with exact match found in roster.',
  pre_p1_action: 'parsed',
  year: 2026,
  disposition_reason: 'exact_match',
  is_reciprocal: true,
}

const TRACE = {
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
} as unknown as TraceData

describe('card surfaces: summer debug tools', () => {
  it('card-parse-analysis-list', () => {
    const { container } = render(
      <ParseAnalysisList
        items={[DEBUG_ITEM]}
        selectedId={null}
        onSelect={noop}
        onReparse={noop}
        reparsingIds={new Set()}
      />
    )
    expectFixture(
      'card',
      'parse-analysis-list-53',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })

  it('card-parse-analysis-grouped-list', () => {
    const { container } = render(
      <ParseAnalysisGroupedList
        items={[CAMPER]}
        isLoading={false}
        reparsingCmIds={new Set()}
        clearingCmIds={new Set()}
        onReparseCamper={noop}
        onClearCamper={noop}
        searchQuery=""
        selectedCamperCmId={null}
        onCamperSelect={noop}
      />
    )
    expectFixture(
      'card',
      'parse-analysis-grouped-list-102',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })

  it('card-parse-analysis-filters', () => {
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
        isReparsing={false}
        isClearing={false}
        selectedCount={0}
      />
    )
    expectFixture(
      'card',
      'parse-analysis-filters-49',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })

  it('card-parse-analysis-detail', () => {
    const { container } = render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1001}
        fields={CAMPER.fields}
        parseResults={[null]}
        onReparse={noop}
      />
    )
    const card = container.querySelector('div.card-lodge.border-l-4')
    if (!card) throw new Error('field card not found')
    expectFixture('card', 'parse-analysis-detail-139', normalisedOuterHtml(card))
  })

  it('card-parse-intent-card', () => {
    const { container } = render(
      <ParseIntentCard
        index={0}
        intent={
          {
            request_type: 'bunk_with',
            target_name: 'Emma Johnson',
            keywords_found: ['together'],
            parse_notes: 'Clear request.',
            reasoning: 'Named camper.',
            list_position: 0,
            needs_clarification: false,
            temporal_info: null,
            confidence: 0.9,
          } as never
        }
      />
    )
    expectFixture('card', 'parse-intent-card-36', normalisedOuterHtml(container.firstElementChild!))
  })

  it('card-prompt-editor-tab', () => {
    const { container } = render(<PromptEditorTab />)
    const cards = Array.from(container.querySelectorAll('div.card-lodge'))
    const editor = cards.find((c) => c.classList.contains('overflow-hidden'))
    const loadError = cards.find((c) => c.textContent.includes('Failed to Load Prompts'))
    const saveError = cards.find((c) => c.textContent.includes('Save Failed'))
    if (!editor || !loadError || !saveError) throw new Error('prompt editor cards not found')
    expectFixture('card', 'prompt-editor-tab-338', normalisedOuterHtml(editor))
    expectFixture('card', 'prompt-editor-tab-377', normalisedOuterHtml(loadError))
    expectFixture('card', 'prompt-editor-tab-394', normalisedOuterHtml(saveError))
  })
})

describe('card surfaces: pipeline debug', () => {
  it('card-pipeline-detail-panel', () => {
    const { container } = render(
      <PipelineDetailPanel
        selectedStage="staff_detect"
        traceData={TRACE}
        activeIntentIndex={0}
        onTabChange={noop}
        onRerunPhase={noop}
        onRunFromHere={noop}
      />
    )
    expectFixture(
      'card',
      'pipeline-detail-panel-114',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })

  it('card-pipeline-run-selector', () => {
    const { container } = render(
      <PipelineRunSelector
        runs={[RUN]}
        selectedRunId="run-abc-123"
        onSelectRun={noop}
        onTogglePin={noop}
        isPinning={false}
      />
    )
    const card = container.querySelector('div.card-lodge.bg-parchment-100\\/30')
    if (!card) throw new Error('run metadata card not found')
    expectFixture('card', 'pipeline-run-selector-98', normalisedOuterHtml(card))
  })

  it('card-pipeline-batch-list', () => {
    const { container } = render(
      <PipelineBatchList
        items={[ITEM]}
        filters={{}}
        onFiltersChange={noop}
        onRowClick={noop}
        isLoading={false}
      />
    )
    const filterBar = container.querySelector('div.card-lodge.bg-parchment-100\\/30')
    const grid = container.querySelector('div.card-lodge.overflow-hidden')
    if (!filterBar || !grid) throw new Error('batch list cards not found')
    expectFixture('card', 'pipeline-batch-list-177', normalisedOuterHtml(filterBar))
    expectFixture('card', 'pipeline-batch-list-338', normalisedOuterHtml(grid))
  })
})
