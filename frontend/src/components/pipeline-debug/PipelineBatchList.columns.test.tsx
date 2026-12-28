import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { PipelineBatchList } from './PipelineBatchList'

/**
 * The width a cell needs for the longest method the pipeline writes, `ai_candidate_disambiguated`, at the kit's 14px
 * with its padding and rule. Measured in Chrome: jsdom has no layout, so the column's own track is what is checked.
 */
const LONGEST_METHOD = 204

/** The list's own width in a 1280px window: 1204px, less the 10px scrollbar it gets past about 22 rows. */
const LIST_AT_1280 = 1194

interface Track {
  least: number
  most: number
}

/** The column template of one breakpoint: the least and the most of each column. A share of the rest has no most. */
function tracks(className: string, prefix: string): Track[] {
  const template = className
    .split(' ')
    .find((c) => c.startsWith(`${prefix}grid-cols-[`))!
    .slice(`${prefix}grid-cols-[`.length, -1)
  return template.split('_').map((t) => {
    const px = [...t.matchAll(/(\d+)px/g)].map((m) => Number(m[1]))
    return { least: px[0]!, most: t.includes('fr') ? Infinity : px.at(-1)! }
  })
}

const least = (columns: Track[]) => columns.reduce((sum, c) => sum + c.least, 0)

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
            requester_name: 'Tamsin Kobayashi',
            target_name: 'Quentin Wickersham',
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
    const small = tracks(head.className, '')
    const wide = tracks(head.className, 'lg:')
    expect(small[method]!.most).toBeGreaterThanOrEqual(LONGEST_METHOD)
    expect(wide[method]!.most).toBeGreaterThanOrEqual(LONGEST_METHOD)
    // In a 1280px window Method takes all of that, a long run's scrollbar included, and Camper and Target still have
    // the room of a full name.
    const others = least(wide.slice(2)) - wide[method]!.least + wide[method]!.most
    expect((LIST_AT_1280 - others) / 2).toBeGreaterThanOrEqual(148)
    // In a narrower window Method gives way, so the list starts to scroll sideways no sooner than it did before Method
    // was widened.
    expect(least(wide)).toBeLessThanOrEqual(1062)
    expect(least(small)).toBeLessThanOrEqual(922)
  })
})
