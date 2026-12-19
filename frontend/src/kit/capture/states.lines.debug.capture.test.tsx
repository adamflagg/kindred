// Capture proof for family `state` (07b, commit A): debug and pipeline-debug lines and panels.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { ParseAnalysisGroupedList } from '../../components/debug/ParseAnalysisGroupedList'
import { ParseAnalysisList } from '../../components/debug/ParseAnalysisList'
import { NewTraceModal } from '../../components/pipeline-debug/NewTraceModal'
import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import { DispositionDetail } from '../../components/pipeline-debug/panels/DispositionDetail'
import { Phase1Detail } from '../../components/pipeline-debug/panels/Phase1Detail'
import { Phase2Detail } from '../../components/pipeline-debug/panels/Phase2Detail'
import { Phase3Detail } from '../../components/pipeline-debug/panels/Phase3Detail'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { renderCapture } from '../../test/captureStateHarness'
import { CAPTURE_WAIT } from './wait'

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
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))
const browse = vi.hoisted(() => ({ mode: 'error' }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() =>
      browse.mode === 'error'
        ? Promise.reject(new Error('Boom'))
        : Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ items: [], total: 0 }),
          })
    ),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

beforeEach(() => {
  traceHooks.persons = { data: undefined, isLoading: false, isError: false }
  traceHooks.requests = { data: undefined, isLoading: false, isError: false }
})

const noop = () => {}
const ACTIONS = { onRerunPhase: noop, onRunFromHere: noop, activeTab: 0, onTabChange: noop }

describe('state capture: parse analysis lines', () => {
  it('ParseAnalysisList empty', () => {
    render(
      <ParseAnalysisList
        items={[]}
        selectedId={null}
        onSelect={noop}
        onReparse={noop}
        reparsingIds={new Set()}
      />
    )
    expectFixture(
      'state',
      'parse-analysis-list-empty',
      normalisedOuterHtml(screen.getByText('No results found').closest('.card-lodge') as Element)
    )
  })
  it('ParseAnalysisGroupedList empty', () => {
    render(
      <ParseAnalysisGroupedList
        items={[]}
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
      'state',
      'parse-analysis-grouped-list-empty',
      normalisedOuterHtml(screen.getByText('No results found').closest('.card-lodge') as Element)
    )
  })
})

describe('state capture: parse analysis filtered lines', () => {
  it('ParseAnalysisGroupedList no search match', () => {
    render(
      <ParseAnalysisGroupedList
        items={[
          {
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
          },
        ]}
        isLoading={false}
        reparsingCmIds={new Set()}
        clearingCmIds={new Set()}
        onReparseCamper={noop}
        onClearCamper={noop}
        searchQuery="zzzzzz"
        selectedCamperCmId={null}
        onCamperSelect={noop}
      />
    )
    expectFixture(
      'state',
      'parse-analysis-grouped-list-no-match',
      normalisedOuterHtml(screen.getByText('No results found').closest('.card-lodge') as Element)
    )
  })
})

describe('state capture: pipeline debug lines', () => {
  it('PipelineBatchList failed', () => {
    render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={noop}
        onRowClick={noop}
        isLoading={false}
        error={new Error('Boom')}
      />
    )
    expectFixture(
      'state',
      'pipeline-batch-list-failed',
      normalisedOuterHtml(screen.getByText('Failed to load pipeline data').parentElement as Element)
    )
  })
  it('PipelineBatchList empty', () => {
    render(
      <PipelineBatchList
        items={[]}
        filters={{}}
        onFiltersChange={noop}
        onRowClick={noop}
        isLoading={false}
      />
    )
    expectFixture(
      'state',
      'pipeline-batch-list-empty',
      normalisedOuterHtml(
        screen.getByText(/No results found\. Try adjusting filters\./).parentElement as Element
      )
    )
  })
  it('NewTraceModal search failed', async () => {
    traceHooks.persons = { data: undefined, isLoading: false, isError: true }
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    const el = await screen.findByText('Search failed. Please try again.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'new-trace-modal-search-failed', normalisedOuterHtml(el))
  })
  it('NewTraceModal browse failed', async () => {
    browse.mode = 'error'
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Browse'))
    const el = await screen.findByText(
      'Failed to load requests. Please try again.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'new-trace-modal-browse-failed', normalisedOuterHtml(el))
  })
  it('NewTraceModal browse none', async () => {
    browse.mode = 'empty'
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Browse'))
    const el = await screen.findByText(
      'No requests found matching the current filters.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'new-trace-modal-browse-none', normalisedOuterHtml(el))
  })
  it('NewTraceModal pasted none', async () => {
    traceHooks.requests = { data: { items: [] }, isLoading: false, isError: false }
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Paste CM ID'))
    fireEvent.change(screen.getByPlaceholderText(/Enter a CampMinder ID/), {
      target: { value: '1000001' },
    })
    await userEvent.click(screen.getByText('Load'))
    const el = await screen.findByText(
      'No original requests found for this camper.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'new-trace-modal-pasted-none', normalisedOuterHtml(el))
  })
  // Scan follow-up (#3582): fixtures generated on the unmigrated base tree, asserted at head.
  it('NewTraceModal pasted failed', async () => {
    traceHooks.requests = { data: undefined, isLoading: false, isError: true }
    renderCapture(
      <NewTraceModal isOpen onClose={noop} onRunTrace={noop} isRunning={false} year={2026} />
    )
    await userEvent.click(screen.getByText('Paste CM ID'))
    fireEvent.change(screen.getByPlaceholderText(/Enter a CampMinder ID/), {
      target: { value: '1000001' },
    })
    await userEvent.click(screen.getByText('Load'))
    const el = await screen.findByText(
      'Failed to load requests. Please try again.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'new-trace-modal-pasted-failed', normalisedOuterHtml(el))
  })
  it('NewTraceModal run error', () => {
    renderCapture(
      <NewTraceModal
        isOpen
        onClose={noop}
        onRunTrace={noop}
        isRunning={false}
        year={2026}
        error="Trace failed to start."
      />
    )
    expectFixture(
      'state',
      'new-trace-modal-run-error',
      normalisedOuterHtml(screen.getByText('Trace failed to start.'))
    )
  })
  it('DispositionDetail none', () => {
    render(
      <DispositionDetail
        data={{ final_bunk_requests: [] }}
        onRerunPhase={noop}
        onRunFromHere={noop}
      />
    )
    expectFixture(
      'state',
      'disposition-detail-none',
      normalisedOuterHtml(screen.getByText('No bunk requests generated'))
    )
  })
  it('Phase1Detail none', () => {
    render(
      <Phase1Detail
        data={
          {
            ran: false,
            is_valid: true,
            parsed_intents: [],
            sanitization: { is_suspicious: false, risk_level: null, confidence_penalty: 0 },
            parse_request: {},
          } as never
        }
        {...ACTIONS}
      />
    )
    expectFixture(
      'state',
      'phase1-detail-none',
      normalisedOuterHtml(screen.getByText('No intents parsed'))
    )
  })
  it('Phase2Detail none', () => {
    render(<Phase2Detail data={[]} {...ACTIONS} />)
    expectFixture(
      'state',
      'phase2-detail-none',
      normalisedOuterHtml(screen.getByText('No resolution data available.'))
    )
  })
  it('Phase2Detail empty intent', () => {
    render(
      <Phase2Detail
        data={
          [
            {
              target_name: 'Emma Johnson',
              fast_path_tried: [],
              fast_path_result: null,
              pipeline_strategies_tried: [],
              all_candidates: [],
              final_result: {
                person_cm_id: 1,
                person_name: 'Emma Johnson',
                confidence: 0.5,
                method: 'exact_match',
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
            },
          ] as never
        }
        {...ACTIONS}
      />
    )
    expectFixture(
      'state',
      'phase2-detail-no-strategies',
      normalisedOuterHtml(screen.getByText('No strategies ran'))
    )
    expectFixture(
      'state',
      'phase2-detail-none-tried',
      normalisedOuterHtml(screen.getByText('none tried'))
    )
  })
  it('Phase3Detail none', () => {
    render(<Phase3Detail data={[]} {...ACTIONS} />)
    expectFixture(
      'state',
      'phase3-detail-none',
      normalisedOuterHtml(screen.getByText('No disambiguation data.'))
    )
  })
  it('Phase3Detail no candidates', () => {
    render(
      <Phase3Detail
        data={
          [
            {
              target_name: 'Emma Johnson',
              ran: true,
              candidates_sent: [],
              ai_context: {},
              ai_selection: null,
              ai_reasoning: null,
              ai_reasoning_summary: null,
              result: 'no_match',
              confidence_before: 0.5,
              confidence_after: 0,
            },
          ] as never
        }
        {...ACTIONS}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Candidates Sent/ }))
    expectFixture(
      'state',
      'phase3-detail-no-candidates',
      normalisedOuterHtml(screen.getByText('No candidates'))
    )
  })
})
