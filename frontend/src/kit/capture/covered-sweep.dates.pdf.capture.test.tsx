// Kit capture 12c (date): the PDF cover's "Generated <date>" text in two time zones (commit A).
// The document is a plain function component with no hooks, so its element tree is read directly
// rather than rendered to a PDF.
import { isValidElement, type ReactNode } from 'react'
import { describe, it } from 'vitest'

import { BunkPlanReport } from '../../components/PdfExport/BunkPlanReport'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'

const stats = {
  total_campers: 50,
  assigned_campers: 48,
  unassigned_campers: 2,
  total_requests: 40,
  satisfied_requests: 34,
  request_satisfaction_rate: 0.85,
  bunks_at_capacity: 6,
  bunks_under_capacity: 2,
  bunks_over_capacity: 0,
  material_parent_requests: 30,
  satisfied_material_parent_requests: 26,
  material_parent_request_satisfaction_rate: 0.87,
  campers_with_unsatisfied_material_parent_requests: 4,
  best_effort_parent_requests: 10,
  satisfied_best_effort_parent_requests: 8,
  best_effort_parent_request_satisfaction_rate: 0.8,
  field_stats: {},
}

function generatedLines(node: ReactNode, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    node.forEach((n) => generatedLines(n, out))
  } else if (isValidElement<{ children?: ReactNode }>(node)) {
    const kids = node.props.children
    const flat = (Array.isArray(kids) ? kids : [kids]).filter(
      (k) => typeof k === 'string' || typeof k === 'number'
    )
    const text = flat.join('')
    if (text.startsWith('Generated ')) out.push(text)
    generatedLines(kids, out)
  }
  return out
}

describe.each(ZONES)('PDF cover date in %s', (zone, tag) => {
  useZone(zone)

  it('Generated line', () => {
    const lines = generatedLines(
      BunkPlanReport({
        sessionName: 'Starter Camp 1',
        year: 2026,
        plannerName: 'Emma Johnson',
        statistics: stats,
        impossibilityReport: { total_impossible: 0, affected_campers: 0, by_reason: {}, flat: [] },
        logoUrl: undefined as never,
        issues: [] as never,
      })
    )
    if (lines.length === 0) throw new Error('no "Generated" line found in the document tree')
    expectFixture('date', `bunk-plan-report-205-${tag}`, JSON.stringify(lines, null, 2))
  })
})
