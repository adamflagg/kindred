/**
 * Session Enrollment Comparison rows use the shared session pairing (epic #3207,
 * D-SESSION-MATCH): ComparisonSummaryTable merges on a pair key instead of by name.
 */
import { describe, expect, it } from 'vitest'
import type { SessionBreakdown } from '../types/metrics'
import { mergeDataForComparison } from './comparisonUtils'
import { buildSessionComparisonData } from './sessionComparisonData'
import { lineageMap } from '../test/lineageFixtures'
import type { ApiOverviewPair } from '../types/api-types'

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

  it('compares the parts of a session that ran in parts both years one by one, with none new', () => {
    const links = { 61: 'SUM:4', 62: 'SUM:4' }
    const rows = merge(
      [s(61, 'Session 4 East', 44), s(62, 'Session 4 West', 43)],
      [s(61, 'Session 4 East', 37), s(62, 'Session 4 West', 36)],
      links
    )
    expect(rows.map((r) => [r.primaryValue, r.compareValue, r.change])).toEqual([
      [44, 37, 7],
      [43, 36, 7],
    ])
    expect(rows.map((r) => r.compareName)).toEqual([undefined, undefined])
  })

  it('says no "was" on a row that adds up several of last year, whatever order the list is in', () => {
    // The chart puts Session 2 first; the rows arrive the other way round
    const rows = merge(
      [s(40, 'Session 4', 50), s(20, 'Session 2', 30)],
      [s(20, 'Session 2', 28), s(41, 'Session 4 East', 20), s(42, 'Session 4 West', 25)],
      { 40: 'SUM:4', 41: 'SUM:4', 42: 'SUM:4' }
    )
    expect(rows.map((r) => [r.name, r.primaryValue, r.compareValue, r.compareName])).toEqual([
      ['Session 2', 30, 28, undefined],
      ['Session 4', 50, 45, undefined],
    ])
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

describe('with a split or a merge linked (the same figures as Session Details)', () => {
  const north = s(31, 'Session 3 North', 41)
  const south = s(32, 'Session 3 South', 50)
  const six = s(60, 'Session 6', 38)
  const cur = [north, south, six]
  const prior = [s(3, 'Session 3', 63), s(61, 'Session 6 East', 50), s(62, 'Session 6 West', 39)]
  const lineages = lineageMap([
    { year: 2026, cm_id: 31, key: 'SUM:three', role: 'part' },
    { year: 2026, cm_id: 32, key: 'SUM:three', role: 'part' },
    { year: 2025, cm_id: 3, key: 'SUM:three' },
    { year: 2026, cm_id: 60, key: 'SUM:six' },
    { year: 2025, cm_id: 61, key: 'SUM:six', role: 'part' },
    { year: 2025, cm_id: 62, key: 'SUM:six', role: 'part' },
  ])
  const seasons = { lineages, year: 2026, priorYear: 2025 }
  const pair = (p: Partial<ApiOverviewPair> & { session_cm_id: number }): ApiOverviewPair => ({
    prior: null,
    compared_enrolled: null,
    split_with: null,
    ...p,
  })
  const pairs = [
    pair({ session_cm_id: 31, prior: 63, compared_enrolled: 84, split_with: ['Session 3 South'] }),
    pair({ session_cm_id: 32, lead_session_cm_id: 31, split_with: ['Session 3 North'] }),
    pair({ session_cm_id: 60, prior: 68 }),
  ]
  const rows = (withPairs = pairs) => {
    const { primaryData, compareData } = buildSessionComparisonData(
      cur,
      prior,
      seasons,
      {},
      {},
      withPairs
    )
    return mergeDataForComparison(primaryData, compareData, 'name', 'pairKey')
  }

  it('compares a split once, on the part that carries it, by the campers together', () => {
    const [a, b] = rows()
    expect(a).toMatchObject({
      name: 'Session 3 North',
      primaryValue: 41,
      compareValue: 63,
      change: 21,
      changePercent: 33.3,
      note: '84 together with Session 3 South',
    })
    expect(b).toMatchObject({
      name: 'Session 3 South',
      primaryValue: 50,
      skipChange: true,
      note: 'counted with Session 3 North',
    })
  })

  it('counts a merge by last year campers once', () => {
    expect(rows()[2]).toMatchObject({ primaryValue: 38, compareValue: 68, change: -30 })
  })

  it('keeps the page pairing until the pairs arrive', () => {
    const [a, b, c] = rows([])
    expect(a).toMatchObject({ compareValue: 63 })
    expect(b).toMatchObject({ compareValue: 0 })
    expect(c).toMatchObject({ compareValue: 89 })
  })
})

describe("with last year's embedded sessions added to a row (the same figures as Session Details)", () => {
  const two = s(2, 'Session 2', 60)
  const priorTwo = s(2, 'Session 2', 55)
  const twoA = s(22, 'Session 2a', 30, 'embedded')
  const seasons = {
    lineages: lineageMap([
      { year: 2026, cm_id: 2 },
      { year: 2025, cm_id: 2 },
      { year: 2025, cm_id: 22, type: 'embedded' },
    ]),
    year: 2026,
    priorYear: 2025,
  }
  const pairs: ApiOverviewPair[] = [
    {
      session_cm_id: 2,
      prior: 85,
      compared_enrolled: null,
      split_with: null,
      prior_parts: [
        { name: 'Session 2', prior: 55, folded: false },
        { name: 'Session 2a', prior: 30, folded: true },
      ],
      folded_session_cm_ids: [22],
    },
  ]
  const merged = (withPairs?: ApiOverviewPair[]) => {
    const { primaryData, compareData } = buildSessionComparisonData(
      [two],
      [priorTwo, twoA],
      seasons,
      {},
      {},
      withPairs
    )
    return mergeDataForComparison(primaryData, compareData, 'name', 'pairKey')
  }

  it('has no "gone" row for the added session, and the row compares the sum', () => {
    expect(merged().map((r) => r.name)).toEqual(['Session 2', 'Session 2a'])
    const rows = merged(pairs)
    expect(rows.map((r) => r.name)).toEqual(['Session 2'])
    expect(rows[0]).toMatchObject({ primaryValue: 60, compareValue: 85, change: -25 })
    expect(rows[0]?.compareParts).toHaveLength(2)
  })

  it('keeps the campers when last year had nobody yet in the session itself, only in the one added', () => {
    const pair = {
      ...pairs[0]!,
      prior: 30,
      prior_parts: [{ name: 'Session 2a', prior: 30, folded: true }],
    }
    const { primaryData, compareData } = buildSessionComparisonData(
      [two],
      [twoA],
      seasons,
      {},
      {},
      [pair]
    )
    const rows = mergeDataForComparison(primaryData, compareData, 'name', 'pairKey')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      name: 'Session 2',
      primaryValue: 60,
      compareValue: 30,
      change: 30,
    })
  })

  it('keeps the entry at 0 when nobody was in either yet, so the session is not read as new', () => {
    const pair = { ...pairs[0]!, prior: 0, prior_parts: [] }
    const { compareData } = buildSessionComparisonData([two], [], seasons, {}, {}, [pair])
    expect(compareData).toEqual([expect.objectContaining({ pairKey: 'pair-0', value: 0 })])
  })

  it('keeps the "gone" row when the row it was added to did not take the server figure', () => {
    const { primaryData, compareData } = buildSessionComparisonData(
      [two],
      [priorTwo, twoA],
      seasons,
      {},
      {},
      [
        {
          session_cm_id: 2,
          prior: 85,
          compared_enrolled: 70,
          split_with: ['Session 2 South'],
          prior_parts: [],
          folded_session_cm_ids: [22],
        },
      ]
    )
    const rows = mergeDataForComparison(primaryData, compareData, 'name', 'pairKey')
    expect(rows.map((r) => r.name)).toEqual(['Session 2', 'Session 2a'])
    expect(rows[0]?.compareValue).toBe(55)
  })
})
