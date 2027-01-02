// Capture proof for family `chip` (03a, commit A): parse-analysis and pipeline-debug chips.
// Mocks follow states.debug.capture.test.tsx and tables.pipeline-grid.capture.test.tsx.
import { render, screen } from '@testing-library/react'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { ParseAnalysisDetail } from '../../components/debug/ParseAnalysisDetail'
import { ParseAnalysisGroupedList } from '../../components/debug/ParseAnalysisGroupedList'
import { ParseAnalysisList } from '../../components/debug/ParseAnalysisList'
import { ParseAnalysisTab } from '../../components/debug/ParseAnalysisTab'
import { PromptEditorTab } from '../../components/debug/PromptEditorTab'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import type { PipelineSummaryItem } from '../../components/pipeline-debug/types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'

// The fixtures show local times (written under America/Los_Angeles); pin the zone so a UTC
// runner, or a worker another capture file left on UTC, renders the same words.
process.env['TZ'] = 'America/Los_Angeles'

const CAMPER = {
  requester_cm_id: 1001,
  requester_name: 'Emma Johnson',
  fields: [
    ['bunk_request_form', true, true],
    ['staff_not_bunk_with', true, false],
    ['bunking_notes', false, true],
    ['internal_notes', false, false],
    ['socialize_with', false, false],
  ].map(([source_field, has_debug_result, has_production_result], i) => ({
    original_request_id: `req-${i}`,
    source_field,
    original_text: 'Please bunk with Sofia',
    has_debug_result,
    has_production_result,
  })),
}

const prompts = vi.hoisted((): { list: unknown; content: unknown } => ({
  list: undefined,
  content: undefined,
}))
vi.mock('../../hooks/useParseAnalysis', () => ({
  usePromptsList: () => ({ data: prompts.list, isLoading: false, error: null }),
  usePrompt: () => ({ data: prompts.content, isLoading: false, error: null }),
  useUpdatePrompt: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useGroupedRequests: () => ({
    data: { items: [CAMPER] },
    isLoading: false,
    refetch: vi.fn(),
  }),
  useParsePhase1Only: () => ({
    isPending: false,
    mutateAsync: vi.fn(),
    serverReads: [],
    cannotAsk: false,
  }),
  useClearParseAnalysis: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useClearSingleParseAnalysis: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useParseResultsBatchDual: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ items: [] }) })
    ),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

// jsdom has no layout, so the row virtualiser would render nothing: give the viewport a size.
const originalRect = Element.prototype.getBoundingClientRect
afterAll(() => {
  Element.prototype.getBoundingClientRect = originalRect
})
beforeAll(() => {
  for (const [prop, value] of [
    ['clientHeight', 2000],
    ['clientWidth', 1024],
    ['offsetHeight', 2000],
    ['offsetWidth', 1024],
  ] as const) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value })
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
        bottom: 2000,
        width: 1024,
        height: 2000,
        toJSON: () => ({}),
      }
    }
    return rect
  }
})

const noop = () => {}

const LIST_ITEMS = [
  ['bunk_request_form', true, false],
  ['staff_not_bunk_with', false, true],
  ['bunking_notes', false, false],
  ['internal_notes', true, true],
  ['mystery_field', false, false],
].map(([source_field, has_debug_result, has_production_result], i) => ({
  id: `orig-${i}`,
  requester_name: 'Emma Johnson',
  requester_cm_id: 1001,
  source_field,
  original_text: 'Please bunk with Sofia',
  year: 2026,
  has_debug_result,
  has_production_result,
}))

const PIPELINE_ITEMS: PipelineSummaryItem[] = [
  ['bunk_request_form', 'RESOLVED', 0.95, 'exact_match', true],
  ['staff_not_bunk_with', 'PENDING', 0.72, 'needs_review', false],
  ['bunking_notes', 'DECLINED', 0.35, 'target_not_attending', false],
  ['internal_notes', 'RESOLVED', 0.88, 'high_confidence_match', true],
  ['socialize_with', 'SKIPPED', 0.5, 'other_reason', false],
].map(([source_field, final_status, final_confidence, disposition_reason, is_reciprocal], i) => ({
  id: `sum${i}`,
  run_id: 'run-abc-123',
  trace_id: `trace-${i}`,
  original_request_id: `orig-${i}`,
  bunk_request_id: null,
  requester_cm_id: 12345 + i,
  requester_name: 'Emma Johnson',
  target_name: 'Liam Garcia',
  source_field,
  session_cm_id: 1000001,
  request_type: 'BUNK_WITH',
  final_status,
  final_confidence,
  resolution_method: 'exact_match',
  phase3_triggered: false,
  ai_reasoning_summary: 'Clear request.',
  pre_p1_action: 'parsed',
  year: 2026,
  disposition_reason,
  is_reciprocal,
})) as unknown as PipelineSummaryItem[]

describe('chip capture 03a: parse analysis and pipeline debug', () => {
  it('ParseAnalysisList.tsx:104 debug, production and every source field', () => {
    const { container } = render(
      <ParseAnalysisList
        items={LIST_ITEMS as never}
        selectedId={null}
        onSelect={noop}
        onReparse={noop}
        reparsingIds={new Set()}
      />
    )
    expectFixture('chip', 'parse-analysis-list-rows', normalisedHtml(container))
  })

  it('ParseAnalysisGroupedList.tsx:54 every source field', () => {
    const { container } = render(
      <ParseAnalysisGroupedList
        items={[CAMPER] as never}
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
    expectFixture('chip', 'parse-analysis-grouped-list-fields', normalisedHtml(container))
  })

  it('ParseAnalysisTab.tsx:287 grouped data total', () => {
    const { container } = renderCapture(<ParseAnalysisTab />)
    expectFixture('chip', 'parse-analysis-tab-total', normalisedHtml(container))
  })

  it('ParseAnalysisDetail.tsx:257 no camper, and a camper selected', () => {
    const empty = render(
      <ParseAnalysisDetail camperName={null} camperCmId={null} fields={[]} parseResults={[]} />
    )
    const emptyHtml = normalisedHtml(empty.container)
    empty.unmount()
    const selected = render(
      <ParseAnalysisDetail
        camperName="Emma Johnson"
        camperCmId={1001}
        fields={CAMPER.fields as never}
        parseResults={CAMPER.fields.map(() => null)}
      />
    )
    expectFixture(
      'chip',
      'parse-analysis-detail-chips',
      `${emptyHtml}\n${normalisedHtml(selected.container)}`
    )
  })

  it('PromptEditorTab.tsx:344 prompt selected', () => {
    prompts.list = {
      prompts: [
        {
          name: 'parse_bunk_with',
          filename: 'parse_bunk_with.txt',
          modified_at: '2026-06-01T00:00:00Z',
        },
      ],
    }
    prompts.content = { content: 'Parse the request.', modified_at: '2026-06-01T00:00:00Z' }
    const { container } = render(<PromptEditorTab />)
    screen.getByText('parse_bunk_with.txt')
    expectFixture('chip', 'prompt-editor-tab-selected', normalisedHtml(container))
  })

  it('PipelineBatchList.tsx:423 sources, statuses, dispositions, reciprocal, confidence', () => {
    const { container } = render(
      <PipelineBatchList
        items={PIPELINE_ITEMS}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    expectFixture('chip', 'pipeline-batch-list-rows', normalisedHtml(container))
  })
})
