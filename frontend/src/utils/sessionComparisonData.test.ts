/**
 * Session Enrollment Comparison rows use the shared session pairing (epic #3207,
 * D-SESSION-MATCH): ComparisonSummaryTable merges on a pair key instead of by name.
 */
import { describe, expect, it } from 'vitest'
import type { SessionBreakdown } from '../types/metrics'
import { mergeDataForComparison } from './comparisonUtils'
import { buildSessionComparisonData } from './sessionComparisonData'
import { lineageMap } from '../test/lineageFixtures'

function s(
  id: number,
  session_name: string,
  count: number,
  session_type: string = 'main'
): SessionBreakdown {
  return { session_cm_id: id, session_name, session_type, count, capacity: 40, utilization: 50 }
}

/** Each row keeps its id lineage (a kept id pairs); `links` maps an id to a shared lineage key. */
function merge(
  cur: SessionBreakdown[],
  prior: SessionBreakdown[],
  links: Record<number, string> = {}
) {
  const spec = (year: number) => (r: SessionBreakdown) => ({
    year,
    cm_id: r.session_cm_id,
    type: r.session_type ?? 'main',
    ...(links[r.session_cm_id] ? { key: links[r.session_cm_id] } : {}),
  })
  const seasons = {
    lineages: lineageMap([...cur.map(spec(2026)), ...prior.map(spec(2025))]),
    year: 2026,
    priorYear: 2025,
  }
  const { primaryData, compareData } = buildSessionComparisonData(cur, prior, seasons, {}, {})
  return mergeDataForComparison(primaryData, compareData, 'name', 'pairKey')
}

describe('buildSessionComparisonData', () => {
  it('shows a rename with the same id as one row "was: …", not NEW + GONE', () => {
    const rows = merge([s(5, 'Session 2b', 20)], [s(5, 'Session 2', 18)])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ primaryValue: 20, compareValue: 18, change: 2 })
    expect(rows[0]?.compareName).toBeDefined()
  })

  it('pairs a rename with a new id through its lineage', () => {
    const rows = merge([s(10, 'Session B', 20)], [s(99, 'Session A', 18)], {
      10: 'SUM:ALPHA',
      99: 'SUM:ALPHA',
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ primaryValue: 20, compareValue: 18 })
  })

  // Changed in session lineages PR3: a new id with no lineage row is NEW even under last year's
  // name, and an id of 0 pairs with nothing (both used to pair by exact name).
  it('does not pair by name when ids differ', () => {
    const rows = merge([s(10, 'Session 3', 20)], [s(99, 'Session 3', 18)])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ primaryValue: 20, compareValue: 0 })
    expect(rows[1]).toMatchObject({ primaryValue: 0, compareValue: 18 })
  })

  it('keeps rows that share a CampMinder id of 0 apart, each unpaired', () => {
    const rows = merge(
      [s(0, 'Session 3', 20), s(0, 'Session 4', 22)],
      [s(0, 'Session 3', 18), s(0, 'Session 4', 25)]
    )
    expect(rows.map((r) => [r.primaryValue, r.compareValue])).toEqual([
      [20, 0],
      [22, 0],
      [0, 18],
      [0, 25],
    ])
  })

  it('sums every part of last year into the one current session of the lineage', () => {
    const rows = merge(
      [s(20, 'Program', 30)],
      [s(21, 'Program Route 1', 12), s(22, 'Program Route 2', 9)],
      { 20: 'PRG:ONE', 21: 'PRG:ONE', 22: 'PRG:ONE' }
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ primaryValue: 30, compareValue: 21 })
  })

  it('keeps an unmatched prior session as a GONE row and an unmatched current as NEW', () => {
    const rows = merge([s(1, 'Session 2', 20)], [s(2, 'Session 4', 18)])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ primaryValue: 20, compareValue: 0 })
    expect(rows[1]).toMatchObject({ primaryValue: 0, compareValue: 18 })
  })

  it('sums every prior teen row of a type into the current teen row', () => {
    const rows = merge(
      [s(50, 'SCIT 2026', 12, 'scit')],
      [s(60, 'CIT', 5, 'scit'), s(61, 'SIT', 4, 'scit')]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ primaryValue: 12, compareValue: 9 })
  })

  it('rolls TLI routes into one line before pairing', () => {
    const rows = merge(
      [s(70, 'TLI', 6, 'tli')],
      [s(71, 'TLI Route A', 3, 'tli'), s(72, 'TLI Route B', 2, 'tli')]
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ primaryValue: 6, compareValue: 5 })
  })
})
