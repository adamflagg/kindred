// Kit capture 12d3, commit A (debug tools): the button faces the debug screens draw with raw classes today, pinned
// on the UNMIGRATED code. Data follows the components' own tests; fictional throughout.
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { ParseAnalysisGroupedList } from '../../components/debug/ParseAnalysisGroupedList'
import { ParseAnalysisList } from '../../components/debug/ParseAnalysisList'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import { StageNav } from '../../components/pipeline-debug/sidebar/StageNav'
import type { PipelineRun, TraceData } from '../../components/pipeline-debug/types'
import { SweepPanel } from '../../pages/summer/SolverDebugPage/SweepPanel'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const request = {
  id: 'req-1',
  requester_name: 'Emma Johnson',
  requester_cm_id: 1001,
  source_field: 'bunk_request_form',
  original_text: 'Please bunk with Sofia',
  year: 2026,
  has_debug_result: false,
  has_production_result: true,
}

const run = (pinned: boolean): PipelineRun => ({
  id: 'rec1',
  run_id: 'run-abc-123',
  year: 2026,
  session: 'all',
  source_fields: ['bunk_with'],
  limit_param: 0,
  force: false,
  trace_count: 42,
  status_breakdown: { resolved: 30, pending: 8, declined: 4, skipped: 0 },
  pinned,
  created: '2026-03-15T10:30:00Z',
})

/** Minimal trace data: only the fields stageStatus reads. */
const trace = {
  pre_phase1: { staff_metadata: null, na_prefix_stripped: false },
  phase1_parse: { ran: true, is_valid: true },
  validation: {
    type_validation: { passed: true, rejected: [] },
    temporal_conflicts: { filtered: 0, details: [] },
    source_text_validation: { rejected: 0, hallucinated_names: [], unit_names: [] },
  },
  phase2_resolution: [],
  historical_verification: { ran: false, boost_applied: false },
  phase3_disambiguation: [],
  batch_signals: { reciprocal: { detected: false } },
  conflict_detection: { has_conflict: false },
  disposition: { final_bunk_requests: [] },
  dedup_save: { was_duplicate: false },
} as unknown as TraceData

const sessions = [{ id: '1', cm_id: 1, name: 'Session 1', year: 2026 }]

describe('button faces, debug tools (12d3, unmigrated)', () => {
  it('parse-analysis-grouped-list:123 renders as captured', () => {
    render(
      <ParseAnalysisGroupedList
        items={[{ requester_cm_id: 1001, requester_name: 'Emma Johnson', fields: [] }]}
        isLoading={false}
        reparsingCmIds={new Set<number>()}
        clearingCmIds={new Set<number>()}
        onReparseCamper={vi.fn()}
        onClearCamper={vi.fn()}
        searchQuery=""
        selectedCamperCmId={null}
        onCamperSelect={vi.fn()}
      />
    )
    expectFixture(
      'button',
      'parse-analysis-grouped-list-123',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Emma Johnson' }))
    )
  })

  it('parse-analysis-list:132 renders as captured, both branches', () => {
    const props = { items: [request], selectedId: null, onSelect: vi.fn(), onReparse: vi.fn() }
    const idle = render(<ParseAnalysisList {...props} reparsingIds={new Set<string>()} />)
    expectFixture(
      'button',
      'parse-analysis-list-132-idle',
      normalisedOuterHtml(screen.getByTitle('Reparse this request'))
    )
    idle.unmount()
    render(<ParseAnalysisList {...props} reparsingIds={new Set(['req-1'])} />)
    expectFixture(
      'button',
      'parse-analysis-list-132-busy',
      normalisedOuterHtml(screen.getByTitle('Reparse this request'))
    )
  })

  it('pipeline-run-selector:74 renders as captured, both branches', () => {
    const props = {
      selectedRunId: 'run-abc-123',
      onSelectRun: vi.fn(),
      onTogglePin: vi.fn(),
      isPinning: false,
    }
    const off = render(<PipelineRunSelector {...props} runs={[run(false)]} />)
    expectFixture(
      'button',
      'pipeline-run-selector-74-unpinned',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Pin this run' }))
    )
    off.unmount()
    render(<PipelineRunSelector {...props} runs={[run(true)]} />)
    expectFixture(
      'button',
      'pipeline-run-selector-74-pinned',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Unpin this run' }))
    )
  })

  it('stage-nav:85 renders as captured', () => {
    render(
      <StageNav
        traceData={trace}
        selectedStage="phase1_parse"
        onStageSelect={vi.fn()}
        stalePhases={new Set()}
      />
    )
    expectFixture(
      'button',
      'stage-nav-85',
      normalisedOuterHtml(screen.getByRole('button', { name: /AI Parse/ }))
    )
  })

  describe('sweep-panel', () => {
    it(':249 and :350 render as captured', () => {
      const props = { sessions, scenarios: [], onRunSweep: vi.fn(), onCancelSweep: vi.fn() }
      const idle = render(<SweepPanel {...props} inFlightSweep={null} />)
      expectFixture(
        'button',
        'sweep-panel-350',
        normalisedOuterHtml(screen.getByRole('button', { name: /run sweep/i }))
      )
      idle.unmount()
      render(<SweepPanel {...props} inFlightSweep={{ sweep_id: 'sw_x', completed: 1, total: 4 }} />)
      expectFixture(
        'button',
        'sweep-panel-249',
        normalisedOuterHtml(screen.getByRole('button', { name: /Cancel after current/ }))
      )
    })
  })
})
