/**
 * Session pairing (epic #3207, D-SESSION-MATCH): the one rule Overview's Session Details and
 * Session Enrollment Comparison tables use to pair a session with last year's. The session
 * lineage map first (a kept id, or a lineage row linking a rename), one prior row used once;
 * teens by program type last. There is no name matching.
 */
import { describe, expect, it } from 'vitest'
import type { SessionBreakdown } from '../types/metrics'
import { lineageMap, type LineageSpec } from '../test/lineageFixtures'
import { setSessionNames } from './sessionNameBook'
import { pairSessions, pairedSummaryItems, uncomparedRows } from './sessionPairing'

function s(
  id: number,
  session_name: string,
  count: number,
  session_type: string = 'main'
): SessionBreakdown {
  return { session_cm_id: id, session_name, session_type, count, capacity: 40, utilization: 50 }
}

/** Every row in the map with its id lineage, plus `links` (a lineage row's key) on top. */
function ctx(cur: SessionBreakdown[], prior: SessionBreakdown[], links: LineageSpec[] = []) {
  const linked = new Set(links.map((l) => `${l.year}:${l.cm_id}`))
  const own = (year: number, rows: SessionBreakdown[]): LineageSpec[] =>
    rows
      .filter((r) => !linked.has(`${year}:${r.session_cm_id}`))
      .map((r) => ({ year, cm_id: r.session_cm_id, type: r.session_type ?? 'main' }))
  return {
    lineages: lineageMap([...own(2026, cur), ...own(2025, prior), ...links]),
    year: 2026,
    priorYear: 2025,
  }
}

describe('pairSessions', () => {
  it('pairs a kept id, whatever the names say', () => {
    const cur = [s(1, 'Session 2', 10), s(2, 'Session 3', 12)]
    // Same names, but the ids cross: the id lineage wins.
    const prior = [s(2, 'Session 2', 7), s(1, 'Session 3', 9)]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior))
    expect(pairs[0]).toEqual([prior[1]])
    expect(pairs[1]).toEqual([prior[0]])
    expect(retired).toEqual([])
  })

  it('pairs a renamed session with a new id through its lineage', () => {
    const cur = [s(10, 'Session B', 20)]
    const prior = [s(99, 'Session A', 18)]
    const links = [
      { year: 2026, cm_id: 10, key: 'SUM:ALPHA' },
      { year: 2025, cm_id: 99, key: 'SUM:ALPHA' },
    ]
    expect(pairSessions(cur, prior, ctx(cur, prior, links)).pairs[0]).toEqual(prior)
  })

  // Changed in session lineages PR3: a new id with no lineage row is a new session, even under
  // last year's name (it used to pair by exact name).
  it('does not pair a new id with last year by name', () => {
    const cur = [s(10, 'Session 2', 20)]
    const prior = [s(99, 'Session 2', 18)]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior))
    expect(pairs[0]).toEqual([])
    expect(retired).toEqual(prior)
  })

  it('pairs a rename that kept its id', () => {
    const cur = [s(5, 'Session 2 (renamed)', 20)]
    const prior = [s(5, 'Session 2', 18)]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior))
    expect(pairs[0]).toEqual(prior)
    expect(retired).toEqual([])
  })

  // Changed in session lineages PR3: a program run in parts last year is one program, so its
  // current session takes every part (it used to take one, by id or name, and retire the rest).
  it('gives every part of last year to the one current session of the lineage', () => {
    const cur = [s(20, 'Program', 30)]
    const prior = [s(21, 'Program', 0), s(22, 'Program Route 1', 12), s(23, 'Program Route 2', 9)]
    const links = [
      { year: 2026, cm_id: 20, key: 'PRG:ONE' },
      { year: 2025, cm_id: 21, key: 'PRG:ONE', role: 'part' as const },
      { year: 2025, cm_id: 22, key: 'PRG:ONE', role: 'part' as const },
      { year: 2025, cm_id: 23, key: 'PRG:ONE', role: 'part' as const },
    ]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior, links))
    expect(pairs[0]).toEqual(prior)
    expect(retired).toEqual([])
  })

  it('never pairs a placeholder', () => {
    const cur = [s(30, 'Session C', 10)]
    const prior = [s(31, 'Session C shell', 0)]
    const links = [
      { year: 2026, cm_id: 30, key: 'SUM:GAMMA' },
      { year: 2025, cm_id: 31, key: 'SUM:GAMMA', role: 'placeholder' as const },
    ]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior, links))
    expect(pairs[0]).toEqual([])
    expect(retired).toEqual(prior)
  })

  describe('a session that ran in parts in both seasons', () => {
    const parts = (cur: SessionBreakdown[], prior: SessionBreakdown[]) => {
      const link = (year: number) => (r: SessionBreakdown) => ({
        year,
        cm_id: r.session_cm_id,
        key: 'SUM:4',
        role: 'part' as const,
      })
      return pairSessions(
        cur,
        prior,
        ctx(cur, prior, [...cur.map(link(2026)), ...prior.map(link(2025))])
      )
    }
    const east = (count: number) => s(61, 'Session 4 East', count)
    const west = (count: number) => s(62, 'Session 4 West', count)

    it('gives each part the prior part that kept its id, in either order', () => {
      const prior = [west(36), east(37)]
      const { pairs, retired } = parts([east(44), west(43)], prior)
      expect(pairs).toEqual([[prior[1]], [prior[0]]])
      expect(retired).toEqual([])
    })

    it('gives a prior part no session kept to the lowest id, beside its own', () => {
      const prior = [s(63, 'Session 4 North', 9), west(36), east(37)]
      const { pairs, retired } = parts([west(43), east(44)], prior)
      expect(pairs[0]).toEqual([prior[1]])
      expect(new Set(pairs[1])).toEqual(new Set([prior[0], prior[2]]))
      expect(retired).toEqual([])
    })

    it('gives the one prior session of a real split to the lowest id', () => {
      const prior = [s(60, 'Session 4', 74)]
      expect(parts([west(43), east(44)], prior).pairs).toEqual([[], prior])
    })
  })

  it('uses a prior row once', () => {
    const cur = [s(1, 'Session 2', 10), s(1, 'Session 2 copy', 11)]
    const prior = [s(1, 'Session 2', 7)]
    const { pairs } = pairSessions(cur, prior, ctx(cur, prior))
    expect(pairs[0]).toEqual(prior)
    expect(pairs[1]).toEqual([])
  })

  it('returns unmatched prior rows as retired', () => {
    const cur = [s(1, 'Session 2', 10)]
    const prior = [s(1, 'Session 2', 7), s(3, 'Session 4', 9)]
    expect(pairSessions(cur, prior, ctx(cur, prior)).retired).toEqual([prior[1]])
  })

  it('gives every prior teen row of a type to the current rows of that type', () => {
    const cur = [s(1, 'Session 2', 10), s(50, 'SCIT 2026', 12, 'scit')]
    const prior = [
      s(1, 'Session 2', 7),
      s(60, 'CIT', 5, 'scit'),
      s(61, 'SIT', 4, 'scit'),
      s(70, 'Wilderness Leaders', 3, 'tli'),
    ]
    const { pairs, retired } = pairSessions(cur, prior, ctx(cur, prior))
    expect(pairs[1]).toEqual([prior[1], prior[2]])
    // No current TLI row: the prior one stays retired.
    expect(retired).toEqual([prior[3]])
  })

  it('does not teen-match a main session by type', () => {
    const cur = [s(1, 'Session 2', 10)]
    const prior = [s(2, 'Session 3', 9)]
    expect(pairSessions(cur, prior, ctx(cur, prior)).pairs[0]).toEqual([])
  })

  it('pairs nothing by lineage from an empty map (teens still by type)', () => {
    const cur = [s(1, 'Session 2', 10), s(50, 'SCIT', 12, 'scit')]
    const prior = [s(1, 'Session 2', 7), s(60, 'SCIT', 5, 'scit')]
    const { pairs } = pairSessions(cur, prior, {
      lineages: lineageMap([]),
      year: 2026,
      priorYear: 2025,
    })
    expect(pairs[0]).toEqual([])
    expect(pairs[1]).toEqual([prior[1]])
  })
})

/** A by-session breakdown with no session type (Cancellations, Waitlist). */
interface Row {
  session_cm_id: number
  session_name: string
  n: number
}
const row = (session_cm_id: number, session_name: string, n: number): Row => ({
  session_cm_id,
  session_name,
  n,
})

describe('pairedSummaryItems (rows for a ComparisonSummaryTable with matchKey="pairKey")', () => {
  const seasons = (specs: LineageSpec[]) => ({
    lineages: lineageMap(specs),
    year: 2026,
    priorYear: 2025,
  })
  const keyOf = (items: Array<{ name: string; pairKey: string }>, name: string) =>
    items.find((i) => i.name === name)?.pairKey

  it("gives a renamed session and last year's the same pairKey through the lineage", () => {
    const { primaryData, compareData } = pairedSummaryItems(
      [row(9100001, 'Session A', 5)],
      [row(9100002, 'Session B', 3)],
      seasons([
        { year: 2026, cm_id: 9100001, key: 'SUM:A' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A' },
      ]),
      (r) => r.n
    )
    expect(primaryData).toEqual([{ name: 'Session A', value: 5, pairKey: expect.any(String) }])
    expect(compareData).toEqual([{ name: 'Session B', value: 3, pairKey: primaryData[0]?.pairKey }])
  })

  it('calls each session what its own season does, in the table and in its rows', () => {
    const given = (year: number, cm_id: number, name: string, short_name: string) => ({
      year,
      cm_id,
      name,
      session_type: 'main',
      parent_id: 0,
      short_name,
      tiny_name: '',
    })
    setSessionNames([
      given(2026, 9100001, 'Session 2', 'Second Session'),
      given(2025, 9100002, 'Session 2', 'Two'),
      given(2026, 9100003, 'Session 4', 'August Session'),
      given(2025, 9100004, 'Session 4', 'Fourth Session'),
    ])
    const current = [row(9100001, 'Session 2', 5), row(9100003, 'Session 4', 6)]
    const { primaryData, compareData, rows } = pairedSummaryItems(
      current,
      [row(9100002, 'Session 2', 3), row(9100004, 'Session 4', 2)],
      seasons([
        { year: 2026, cm_id: 9100001, key: 'SUM:A' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A' },
        { year: 2026, cm_id: 9100003 },
        { year: 2025, cm_id: 9100004 },
      ]),
      (r) => r.n
    )
    const alone = uncomparedRows(current, 2026)
    setSessionNames([])
    expect(primaryData.map((d) => d.name)).toEqual(['Second Session', 'August Session'])
    expect(compareData.map((d) => d.name)).toEqual(['Two', 'Fourth Session'])
    expect(rows.map((r) => [r.session_name, r.prior?.session_name])).toEqual([
      ['Second Session', 'Two'],
      ['August Session', undefined],
      ['Fourth Session', 'Fourth Session'],
    ])
    expect(alone.map((r) => r.session_name)).toEqual(['Second Session', 'August Session'])
  })

  it('does not pair a new id with last year by name', () => {
    const { primaryData, compareData } = pairedSummaryItems(
      [row(9100001, 'Session A', 5)],
      [row(9100002, 'Session A', 3)],
      seasons([
        { year: 2026, cm_id: 9100001 },
        { year: 2025, cm_id: 9100002 },
      ]),
      (r) => r.n
    )
    expect(primaryData[0]?.pairKey).not.toBe(compareData[0]?.pairKey)
  })

  it('pairs a current row with one prior row and never adds a second prior part to it', () => {
    const { primaryData, compareData } = pairedSummaryItems(
      [row(9100001, 'Session A', 9)],
      [row(9100002, 'Session A1', 3), row(9100003, 'Session A2', 4)],
      seasons([
        { year: 2026, cm_id: 9100001, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100003, key: 'SUM:A', role: 'part' },
      ]),
      (r) => r.n
    )
    const paired = compareData.filter((c) => c.pairKey === primaryData[0]?.pairKey)
    expect(paired).toEqual([{ name: 'Session A1', value: 3, pairKey: primaryData[0]?.pairKey }])
    const extra = compareData.find((c) => c.name === 'Session A2')
    expect(extra?.value).toBe(4)
    expect(extra?.pairKey).not.toBe(primaryData[0]?.pairKey)
  })

  it('gives a teen row at most one prior row of its type, leaving the next as its own item', () => {
    const { primaryData, compareData } = pairedSummaryItems(
      [{ ...row(9100001, 'Quest North', 6), session_type: 'tli' }],
      [
        { ...row(9100002, 'Quest East', 2), session_type: 'tli' },
        { ...row(9100003, 'Quest West', 5), session_type: 'tli' },
      ],
      seasons([]),
      (r) => r.n
    )
    expect(compareData.filter((c) => c.pairKey === primaryData[0]?.pairKey)).toHaveLength(1)
    expect(compareData.map((c) => c.value).sort()).toEqual([2, 5])
  })

  it('keeps a prior session nothing paired as its own item, and a current one too', () => {
    const { primaryData, compareData } = pairedSummaryItems(
      [row(9100001, 'Session A', 5)],
      [row(9100002, 'Session B', 3), row(9100003, 'Session C', 2)],
      seasons([]),
      (r) => r.n
    )
    expect(compareData.map((c) => c.name)).toEqual(['Session B', 'Session C'])
    const keys = [keyOf(primaryData, 'Session A'), ...compareData.map((c) => c.pairKey)]
    expect(new Set(keys).size).toBe(3)
  })
})

describe('pairedSummaryItems with the sessions each season ran', () => {
  const ran = (cm_id: number, name: string, session_type = 'main') => ({
    cm_id,
    name,
    session_type,
  })
  const kept = (...ids: number[]): LineageSpec[] =>
    ids.flatMap((cm_id) => [
      { year: 2026, cm_id },
      { year: 2025, cm_id },
    ])
  const pairs = (
    current: Row[],
    prior: Row[],
    specs: LineageSpec[],
    run: Parameters<typeof pairedSummaryItems>[4]
  ) => {
    const items = pairedSummaryItems(
      current,
      prior,
      { lineages: lineageMap(specs), year: 2026, priorYear: 2025 },
      (r) => r.n,
      run
    )
    const table = [...new Set([...items.primaryData, ...items.compareData].map((i) => i.pairKey))]
    return table.map((key) => {
      const of = (side: typeof items.primaryData) => {
        const item = side.find((i) => i.pairKey === key)
        return item ? `${item.name} ${String(item.value)}` : null
      }
      return [of(items.primaryData), of(items.compareData)]
    })
  }

  it('pairs a session both seasons ran at 0 when it has no row in one of them', () => {
    const run = {
      current: [ran(9100001, 'Session A'), ran(9100002, 'Session B')],
      prior: [ran(9100001, 'Session A'), ran(9100002, 'Session B')],
    }
    const rows = pairs(
      [row(9100001, 'Session A', 5)],
      [row(9100002, 'Session B', 3)],
      kept(9100001, 9100002),
      run
    )
    expect(rows).toEqual([
      ['Session A 5', 'Session A 0'],
      ['Session B 0', 'Session B 3'],
    ])
  })

  it('leaves a session only one season ran without a pair', () => {
    const run = { current: [ran(9100001, 'Session A')], prior: [ran(9100002, 'Session B')] }
    const rows = pairs(
      [row(9100001, 'Session A', 5)],
      [row(9100002, 'Session B', 3)],
      [
        { year: 2026, cm_id: 9100001 },
        { year: 2025, cm_id: 9100002 },
      ],
      run
    )
    expect(rows).toEqual([
      ['Session A 5', null],
      [null, 'Session B 3'],
    ])
  })

  it('adds one row for a program run in parts, not a row per part', () => {
    const run = {
      current: [ran(9100001, 'Session A North'), ran(9100002, 'Session A South')],
      prior: [ran(9100003, 'Session A')],
    }
    const rows = pairs(
      [],
      [row(9100003, 'Session A', 3)],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A', role: 'part' },
        { year: 2026, cm_id: 9100002, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100003, key: 'SUM:A' },
      ],
      run
    )
    expect(rows).toEqual([['Session A North 0', 'Session A 3']])
  })

  it('does not add a second row for a session that has one', () => {
    const run = { current: [ran(9100001, 'Session A')], prior: [] }
    const rows = pairs(
      [row(9100001, 'Session A', 9)],
      [row(9100002, 'Session A1', 3), row(9100003, 'Session A2', 4)],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100003, key: 'SUM:A', role: 'part' },
      ],
      run
    )
    expect(rows).toEqual([
      ['Session A 9', 'Session A1 3'],
      [null, 'Session A2 4'],
    ])
  })

  it("lists each session once with both sides, in the table's order: 0 included, a new one, one not offered", () => {
    const current = [row(9100001, 'Session A', 5), row(9100004, 'Session D', 2)]
    const { rows } = pairedSummaryItems(
      current,
      [row(9100002, 'Session B', 3), row(9100003, 'Session C', 1)],
      {
        lineages: lineageMap([
          ...kept(9100001, 9100002),
          { year: 2026, cm_id: 9100004 },
          { year: 2025, cm_id: 9100003 },
        ]),
        year: 2026,
        priorYear: 2025,
      },
      (r) => r.n,
      {
        current: [ran(9100002, 'Session B')],
        prior: [ran(9100001, 'Session A')],
      }
    )
    expect(rows.map(({ key: _key, ...r }) => r)).toEqual([
      {
        session_name: 'Session A',
        offered: true,
        current: current[0],
        prior: { session_name: 'Session A', value: 0 },
      },
      { session_name: 'Session D', offered: true, current: current[1], prior: undefined },
      {
        session_name: 'Session B',
        offered: true,
        current: undefined,
        prior: { session_name: 'Session B', value: 3 },
      },
      {
        session_name: 'Session C',
        offered: false,
        current: undefined,
        prior: { session_name: 'Session C', value: 1 },
      },
    ])
    expect(new Set(rows.map((r) => r.key)).size).toBe(4)
  })
})
