import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PipelineDetailPanel } from './PipelineDetailPanel'
import type { PipelineStage, TraceData } from './types'

const parsed = (target_name: string, request_type: string) => ({ target_name, request_type })
const phase2 = (target_name: string) => ({
  target_name,
  fast_path_tried: [],
  fast_path_result: null,
  pipeline_strategies_tried: [],
  all_candidates: [],
  final_result: {
    person_cm_id: null,
    person_name: null,
    confidence: 0.9,
    method: 'prior_bunkmate_first_name',
    is_resolved: false,
    is_ambiguous: false,
    confidence_factors: {},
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
})
const phase3 = (target_name: string) => ({
  target_name,
  ran: false,
  candidates_sent: [],
  ai_context: {},
  ai_selection: null,
  ai_reasoning: null,
  ai_reasoning_summary: null,
  result: 'not_needed',
  confidence_before: null,
  confidence_after: null,
})

// Some match methods record no name in phases 2 and 3; phase 1 always holds what the family wrote.
const trace = {
  phase1_parse: {
    parsed_intents: [
      parsed('Emma', 'bunk_with'),
      parsed('Liam Garcia', 'bunk_with'),
      parsed('', 'age_preference'),
    ],
  },
  phase2_resolution: [phase2(''), phase2('Liam Garcia'), phase2('')],
  phase3_disambiguation: [phase3(''), phase3('Liam Garcia'), phase3('')],
} as unknown as TraceData

const show = (selectedStage: PipelineStage, traceData: TraceData = trace) =>
  render(
    <PipelineDetailPanel
      selectedStage={selectedStage}
      traceData={traceData}
      activeIntentIndex={0}
      onTabChange={vi.fn()}
      onRerunPhase={vi.fn()}
      onRunFromHere={vi.fn()}
    />
  )

describe('the request tabs of a trace', () => {
  it.each(['phase2_resolve', 'phase3_disambig'] as const)(
    '%s names each tab from what the family asked for',
    (stage) => {
      show(stage)
      expect(screen.getByText('Requests in this text')).toBeInTheDocument()
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
        'Emma',
        'Liam Garcia',
        'Age preference',
      ])
      expect(screen.queryByText('unnamed')).toBeNull()
    }
  )

  const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent)

  it('never borrows a name when a filter dropped a request between the phases', () => {
    show('phase2_resolve', {
      ...trace,
      phase2_resolution: [phase2(''), phase2('')],
    } as unknown as TraceData)
    expect(tabNames()).toEqual(['unnamed 1', 'unnamed 2'])
  })

  it('never borrows a name when the recorded names show the order changed', () => {
    show('phase2_resolve', {
      ...trace,
      phase2_resolution: [phase2('Liam Garcia'), phase2(''), phase2('')],
    } as unknown as TraceData)
    expect(tabNames()).toEqual(['Liam Garcia', 'unnamed 2', 'unnamed 3'])
  })

  it('names the kind on the tab only: the panel still says no name was recorded', () => {
    render(
      <PipelineDetailPanel
        selectedStage="phase2_resolve"
        traceData={trace}
        activeIntentIndex={2}
        onTabChange={vi.fn()}
        onRerunPhase={vi.fn()}
        onRunFromHere={vi.fn()}
      />
    )
    expect(screen.getByRole('tab', { name: 'Age preference' })).toBeInTheDocument()
    expect(screen.getByText('unnamed')).toBeInTheDocument()
  })

  it('reads a trace whose phase 1 was never recorded', () => {
    show('phase2_resolve', {
      ...trace,
      phase1_parse: { parsed_intents: [] },
    } as unknown as TraceData)
    expect(tabNames()).toEqual(['unnamed 1', 'Liam Garcia', 'unnamed 3'])
  })
})
