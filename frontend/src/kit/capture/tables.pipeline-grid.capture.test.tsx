// Commit A for plan 04 (tables): the pipeline batch list div grid.
import { render } from '@testing-library/react'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { PipelineBatchList } from '../../components/pipeline-debug/PipelineBatchList'
import type { PipelineSummaryItem } from '../../components/pipeline-debug/types'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

// jsdom has no layout, so the row virtualiser would render nothing: give the viewport a size.
const originalRect = Element.prototype.getBoundingClientRect
afterAll(() => {
  Element.prototype.getBoundingClientRect = originalRect
})

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: 600,
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: 1024,
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    // Each row is measured as it is drawn: one line is 31px, two are 51.
    get(this: HTMLElement) {
      if (!this.hasAttribute('data-index')) return 600
      return this.lastElementChild!.textContent.length > 52 ? 51 : 31
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    value: 1024,
  })
  const original = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    const rect = original.call(this)
    // Only inflate the virtualizer's scroll parent — leave untouched rects
    // alone if they aren't zero.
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

const mockItems: PipelineSummaryItem[] = [
  {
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
  },
  {
    id: 'sum2',
    run_id: 'run-abc-123',
    trace_id: 'trace-002',
    original_request_id: 'orig-002',
    bunk_request_id: null,
    requester_cm_id: 12346,
    requester_name: 'Olivia Chen',
    target_name: 'Noah Williams',
    source_field: 'staff_not_bunk_with',
    session_cm_id: 1000001,
    request_type: 'NOT_BUNK_WITH',
    final_status: 'PENDING',
    final_confidence: 0.72,
    resolution_method: 'fuzzy',
    phase3_triggered: true,
    ai_reasoning_summary: 'Fuzzy match found but confidence below threshold. Multiple candidates.',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: 'needs_review',
    is_reciprocal: false,
  },
  {
    id: 'sum3',
    run_id: 'run-abc-123',
    trace_id: 'trace-003',
    original_request_id: 'orig-003',
    bunk_request_id: null,
    requester_cm_id: 12347,
    requester_name: 'Tamsin Kobayashi',
    target_name: 'Unknown Person',
    source_field: 'bunk_request_form',
    session_cm_id: 1000002,
    request_type: 'BUNK_WITH',
    final_status: 'DECLINED',
    final_confidence: 0.35,
    resolution_method: '',
    phase3_triggered: false,
    ai_reasoning_summary: 'No matching camper found in any session roster.',
    pre_p1_action: 'parsed',
    year: 2026,
    disposition_reason: 'target_not_attending',
    is_reciprocal: false,
  },
]

describe('PipelineBatchList', () => {
  it('pipeline-batch-list', () => {
    const { container } = render(
      <PipelineBatchList
        items={mockItems}
        filters={{}}
        onFiltersChange={vi.fn()}
        onRowClick={vi.fn()}
        isLoading={false}
      />
    )
    expectFixture('table', 'pipeline-batch-list', tablesOf(container, '[role="row"]'))
  })
})
