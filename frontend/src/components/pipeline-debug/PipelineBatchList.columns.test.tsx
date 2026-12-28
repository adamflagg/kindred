import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PipelineBatchList } from './PipelineBatchList'

/**
 * The width a cell needs for the longest method the pipeline writes, `ai_candidate_disambiguated`, at the kit's 14px
 * with its padding and rule. Measured in Chrome: jsdom has no layout, so the column's own track is what is checked.
 */
const LONGEST_METHOD = 204

/** The column template of one breakpoint, as widths. A `minmax()` counts as its least. */
function tracks(className: string, prefix: string): number[] {
  const template = className
    .split(' ')
    .find((c) => c.startsWith(`${prefix}grid-cols-[`))!
    .slice(`${prefix}grid-cols-[`.length, -1)
  return template.split('_').map((t) => Number(/(\d+)px/.exec(t)![1]))
}

describe('PipelineBatchList columns', () => {
  it('has room for every method in full, and still for the names', () => {
    render(
      <PipelineBatchList
        items={[
          {
            id: 'sum1',
            run_id: 'run-1',
            trace_id: 'trace-1',
            original_request_id: 'orig-1',
            bunk_request_id: null,
            requester_cm_id: 12345,
            requester_name: 'Emma Johnson',
            target_name: 'Liam Garcia',
            source_field: 'bunk_request_form',
            session_cm_id: 1000001,
            request_type: 'bunk_with',
            final_status: 'RESOLVED',
            final_confidence: 0.95,
            resolution_method: 'ai_candidate_disambiguated',
            phase3_triggered: false,
            ai_reasoning_summary: '',
            pre_p1_action: 'parsed',
            year: 2026,
            disposition_reason: '',
            is_reciprocal: false,
          },
        ]}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    const head = screen.getAllByRole('row')[0]!
    const names = screen.getAllByRole('columnheader').map((h) => h.textContent)
    const method = names.indexOf('Method')
    expect(method).toBeGreaterThan(0)
    expect(tracks(head.className, '')[method]).toBeGreaterThanOrEqual(LONGEST_METHOD)
    const wide = tracks(head.className, 'lg:')
    expect(wide[method]).toBeGreaterThanOrEqual(LONGEST_METHOD)
    // The list is 1204px wide in a 1280px window. The least every column takes fits in it: nothing scrolls sideways.
    expect(wide.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1204)
    // Camper and Target keep the room of a full name.
    expect(wide[0]).toBeGreaterThanOrEqual(150)
    expect(wide[1]).toBeGreaterThanOrEqual(150)
  })
})
