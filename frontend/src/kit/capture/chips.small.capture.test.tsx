// Capture proof for family `chip` (03a, commit A): the small, prop-driven chip sites.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { BunkingLegendButton } from '../../components/BunkingLegend'
import { FreshnessChip } from '../FreshnessChip'
import ModeBadge from '../../components/ModeBadge'
import { PlanNotePill } from '../../components/notes/PlanNotePill'
import { StatusBadge } from '../../components/StatusBadge'
import GraphFilterButton from '../../components/graph/filter/GraphFilterButton'
import GraphFilterStatus from '../../components/graph/filter/GraphFilterStatus'
import GraphFilterTree from '../../components/graph/filter/GraphFilterTree'
import { ParseIntentCard } from '../../components/debug/ParseIntentCard'
import { Badge } from '../../components/pipeline-debug/panels/DataRow'
import { PipelineRunSelector } from '../../components/pipeline-debug/PipelineRunSelector'
import { RequestContext } from '../../components/pipeline-debug/sidebar/RequestContext'
import type { TraceData } from '../../components/pipeline-debug/types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const noop = () => {}

describe('chip capture 03a: small sites', () => {
  it('components/StatusBadge.tsx:65 every status', () => {
    const { container } = render(
      <div>
        {[
          'waitlisted',
          'cancelled',
          'dismissed',
          'left_early',
          'applied',
          'withdrawn',
          'inquiry',
          'incomplete',
          'none',
          'mystery',
        ].map((s) => (
          <StatusBadge key={s} status={s} />
        ))}
      </div>
    )
    expectFixture('chip', 'status-badge-every-status', normalisedHtml(container))
  })

  it('components/ModeBadge.tsx:17 production and draft', () => {
    const { container } = render(
      <div>
        <ModeBadge isProductionMode />
        <ModeBadge isProductionMode={false} scenarioName="Spring Plan" />
      </div>
    )
    expectFixture('chip', 'mode-badge-production-and-draft', normalisedHtml(container))
  })

  it('components/BunkingLegend.tsx:220 mode section', () => {
    render(<BunkingLegendButton />)
    fireEvent.click(screen.getByRole('button', { name: /show visual guide/i }))
    expectFixture('chip', 'bunking-legend-guide-open', normalisedHtml(document.body))
  })

  it('components/notes/PlanNotePill.tsx:11 small and default', () => {
    const { container } = render(
      <div>
        <PlanNotePill name="Spring Plan" small />
        <PlanNotePill name="Spring Plan" />
      </div>
    )
    expectFixture('chip', 'plan-note-pill-small-and-default', normalisedHtml(container))
  })

  it('components/FreshnessChip.tsx synced, uploaded, warn, suffix', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-01T12:00:00Z'))
    try {
      const { container } = render(
        <div>
          <FreshnessChip noun="Camper data" verb="synced" at="2026-07-01T06:00:00Z" title="a" />
          <FreshnessChip noun="Requests" verb="uploaded" at="2026-06-28T12:00:00Z" title="b" />
          <FreshnessChip
            noun="Enrollments"
            verb="synced"
            at="2026-07-01T06:00:00Z"
            title="c"
            warn
            suffix=" · syncing now"
          />
        </div>
      )
      expectFixture('chip', 'freshness-chip-variants', normalisedHtml(container))
    } finally {
      vi.useRealTimers()
    }
  })

  it('components/graph/filter/GraphFilterButton.tsx:32 active with count', () => {
    const { container } = render(<GraphFilterButton count={3} open={false} onToggle={noop} />)
    expectFixture('chip', 'graph-filter-button-active', normalisedHtml(container))
  })

  it('components/graph/filter/GraphFilterStatus.tsx:24 two filters', () => {
    const { container } = render(<GraphFilterStatus unitCount={1} bunkCount={2} onClick={noop} />)
    expectFixture('chip', 'graph-filter-status-two-filters', normalisedHtml(container))
  })

  it('components/graph/filter/GraphFilterTree.tsx chips and selected rows', () => {
    const { container } = render(
      <GraphFilterTree
        selectedUnits={['Galil']}
        selectedBunks={['b-5', 'g-6']}
        allBunks={[
          { cmId: 1, name: 'B-3' },
          { cmId: 2, name: 'G-3' },
          { cmId: 5, name: 'B-5' },
          { cmId: 6, name: 'G-6' },
          { cmId: 9, name: 'B-9' },
        ]}
        onAddUnit={noop}
        onRemoveUnit={noop}
        onAddBunk={noop}
        onRemoveBunk={noop}
        onClear={noop}
      />
    )
    // Expand every unit so the bunk-level Included/Selected chips render.
    for (const caret of container.querySelectorAll('button[aria-label^="Expand "]')) {
      fireEvent.click(caret)
    }
    expectFixture('chip', 'graph-filter-tree-selected', normalisedHtml(container))
  })

  it('components/debug/ParseIntentCard.tsx:70 keywords', () => {
    const { container } = render(
      <ParseIntentCard
        index={0}
        intent={{
          request_type: 'bunk_with',
          target_name: 'Emma Johnson',
          keywords_found: ['best friend', 'cabin mate'],
          parse_notes: '',
          reasoning: '',
          list_position: 0,
          needs_clarification: false,
          temporal_info: null,
        }}
      />
    )
    expectFixture('chip', 'parse-intent-card-keywords', normalisedHtml(container))
  })

  it('components/pipeline-debug/panels/DataRow.tsx:36 every colour', () => {
    const { container } = render(
      <div>
        {(['green', 'amber', 'red', 'blue', 'gray'] as const).map((c) => (
          <Badge key={c} label={c} color={c} />
        ))}
      </div>
    )
    expectFixture('chip', 'data-row-badge-every-colour', normalisedHtml(container))
  })

  it('components/pipeline-debug/PipelineRunSelector.tsx:105 breakdown with skipped and force', () => {
    const { container } = render(
      <PipelineRunSelector
        runs={[
          {
            id: 'rec1',
            run_id: 'run-abc-123',
            year: 2026,
            session: 'all',
            source_fields: ['bunk_with', 'bunking_notes'],
            limit_param: 0,
            force: true,
            trace_count: 9,
            status_breakdown: { resolved: 5, pending: 2, declined: 1, skipped: 1 },
            pinned: false,
            created: '2026-03-15T03:30:00-07:00',
          },
        ]}
        selectedRunId="run-abc-123"
        onSelectRun={noop}
        onTogglePin={noop}
        isPinning={false}
      />
    )
    expectFixture('chip', 'pipeline-run-selector-skipped-force', normalisedHtml(container))
  })

  it('components/pipeline-debug/sidebar/RequestContext.tsx:119 every status', () => {
    const statuses = ['RESOLVED', 'PENDING', 'DECLINED', 'DEDUPED', 'OTHER']
    const trace = {
      pre_phase1: {
        original_text: 'I want to bunk with Emma Johnson',
        field_path: 'bunk_request_form',
        requester_info: { name: 'Liam Garcia', cm_id: 12345, grade: '5' },
      },
      phase1_parse: {
        parsed_intents: statuses.map(() => ({
          target_name: 'Emma Johnson',
          request_type: 'BUNK_WITH',
        })),
      },
      phase2_resolution: [],
      disposition: {
        final_bunk_requests: statuses.map((status) => ({
          status,
          confidence: 0.9,
          requested_name: 'Emma Johnson',
          resolution_method: 'exact_match',
          disposition_reason: '',
        })),
      },
    } as unknown as TraceData
    const { container } = render(
      <div>
        {statuses.map((s, i) => (
          <RequestContext key={s} traceData={trace} activeIntentIndex={i} />
        ))}
      </div>,
      { wrapper: MemoryRouter }
    )
    expectFixture('chip', 'request-context-every-status', normalisedHtml(container))
  })
})
