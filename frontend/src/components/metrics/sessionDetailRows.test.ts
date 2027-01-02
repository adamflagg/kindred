/**
 * Session Details rows (decision 43 / K8): in compare mode a prior-year session with no current
 * match through the session lineage is a row of its own, so the Delta column sums to the real change.
 */
import { describe, expect, it } from 'vitest'
import type { SessionBreakdown } from '../../types/metrics'
import { lineageMap, type LineageSpec } from '../../test/lineageFixtures'
import type { ApiOverviewPair } from '../../types/api-types'
import { setSessionNames } from '../../utils/sessionNameBook'
import { buildSessionDetailRows, sessionDetailTotals, sessionsAtZero } from './sessionDetailRows'

let nextId = 9100001
const AUTO_ID_FLOOR = 9100000

function s(
  session_name: string,
  count: number,
  extra: Partial<SessionBreakdown> = {}
): SessionBreakdown {
  return {
    session_cm_id: nextId++,
    session_name,
    count,
    capacity: 40,
    utilization: (count / 40) * 100,
    ...extra,
  }
}

/**
 * The lineage map these fixtures mean: a row given an id of its own keeps its id lineage (a kept
 * id pairs); otherwise two rows with one name share a lineage (as a lineage row would make them),
 * and `links` puts named rows on one key (a rename).
 */
function seasons(
  current: readonly SessionBreakdown[],
  prior: readonly SessionBreakdown[] | null | undefined,
  links: Record<string, string> = {}
) {
  const spec = (year: number, r: SessionBreakdown): LineageSpec => ({
    year,
    cm_id: r.session_cm_id,
    type: r.session_type ?? 'main',
    ...(r.session_cm_id < AUTO_ID_FLOOR
      ? {}
      : { key: `N:${links[r.session_name] ?? r.session_name}` }),
  })
  return {
    lineages: lineageMap([
      ...current.map((r) => spec(2026, r)),
      ...(prior ?? []).map((r) => spec(2025, r)),
    ]),
    year: 2026,
    priorYear: 2025,
  }
}

function detailRows(
  current: readonly SessionBreakdown[],
  prior: readonly SessionBreakdown[] | null | undefined,
  isComparing: boolean,
  links: Record<string, string> = {}
) {
  return buildSessionDetailRows(2027, current, prior, isComparing, seasons(current, prior, links))
}

describe('buildSessionDetailRows', () => {
  it('appends a prior session with no current match as a retired row', () => {
    const rows = detailRows([s('Session A', 10)], [s('Session A', 8), s('Session B', 23)], true)

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      sessionName: 'Session A',
      enrolled: 10,
      priorEnrolled: 8,
      delta: 2,
      retired: false,
    })
    expect(rows[1]).toMatchObject({
      sessionName: 'Session B',
      enrolled: null,
      capacity: null,
      utilization: null,
      priorEnrolled: 23,
      delta: -23,
      retired: true,
    })
  })

  it('matches a renamed prior session through its lineage, adding no retired row', () => {
    const rows = detailRows([s('Session B', 12)], [s('Session A', 9)], true, {
      'Session B': 'Session A',
    })

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      sessionName: 'Session B',
      priorName: 'Session A',
      priorEnrolled: 9,
      delta: 3,
      retired: false,
    })
  })

  // Changed in session lineages PR3: a new id with no lineage row is new, even under last year's
  // name (it used to pair by exact name).
  it('does not pair a new id with last year by name', () => {
    const rows = detailRows(
      [s('Session A', 10, { session_cm_id: 11 })],
      [s('Session A', 8, { session_cm_id: 12 })],
      true
    )

    expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.retired])).toEqual([
      ['Session A', null, false],
      ['Session A', 8, true],
    ])
  })

  it('waits for the lineage map: without one there is no comparison', () => {
    const rows = buildSessionDetailRows(2027, [s('Session A', 10)], [s('Session A', 8)], true, null)

    expect(rows).toEqual([expect.objectContaining({ priorEnrolled: null, retired: false })])
  })

  it('adds no rows and no prior values outside compare mode', () => {
    const rows = detailRows([s('Session A', 10)], [s('Session B', 23)], false)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ sessionName: 'Session A', priorEnrolled: null, delta: null })
  })

  it('treats compare mode with no prior data as non-compare', () => {
    const rows = detailRows([s('Session A', 10)], undefined, true)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ priorEnrolled: null, delta: null, retired: false })
  })

  it('keeps current rows in their order and puts retired rows after them', () => {
    const rows = detailRows(
      [s('Session A', 10), s('Session C', 5)],
      [s('Session B', 23), s('Session A', 8), s('Session D', 4)],
      true
    )

    expect(rows.map((r) => r.sessionName)).toEqual([
      'Session A',
      'Session C',
      'Session B',
      'Session D',
    ])
    expect(rows.map((r) => r.retired)).toEqual([false, false, true, true])
  })

  it('leaves a current session with no prior match unmatched, not retired', () => {
    const rows = detailRows([s('Session N', 7)], [], true)

    expect(rows).toEqual([
      expect.objectContaining({
        sessionName: 'Session N',
        priorEnrolled: null,
        delta: null,
        retired: false,
      }),
    ])
  })

  it('sums the Delta column to the real change once retired rows are in', () => {
    const current = [s('Session A', 10), s('Session N', 7)]
    const prior = [s('Session A', 8), s('Session B', 23)]
    const rows = detailRows(current, prior, true)

    const matchedAndRetired = rows.reduce((sum, r) => sum + (r.delta ?? 0), 0)
    const newOnly = rows
      .filter((r) => r.priorEnrolled === null)
      .reduce((sum, r) => sum + (r.enrolled ?? 0), 0)
    expect(matchedAndRetired + newOnly).toBe(17 - 31)
  })

  describe('teen programs match by program type (ruling 12)', () => {
    const tli = (name: string, count: number) => s(name, count, { session_type: 'tli' })
    const scit = (name: string, count: number) => s(name, count, { session_type: 'scit' })

    it("compares a lone current TLI row with the sum of the prior year's TLI routes", () => {
      const rows = detailRows(
        [s('Session A', 10, { session_type: 'main' }), tli('TLI', 50)],
        [
          s('Session A', 8, { session_type: 'main' }),
          tli('TLI Route 1', 23),
          tli('TLI Route 2', 44),
        ],
        true
      )

      expect(rows).toHaveLength(2)
      expect(rows[1]).toMatchObject({
        sessionName: 'Teen Leadership Institute',
        priorEnrolled: 67,
        delta: -17,
        retired: false,
      })
      expect(rows.some((r) => r.retired)).toBe(false)
    })

    it('names the prior session when one prior row of the type matched under another name', () => {
      const rows = detailRows([scit('CIT', 50)], [scit('CIT Track 1', 23)], true)

      expect(rows).toEqual([
        expect.objectContaining({ priorName: 'CIT Track 1', priorEnrolled: 23, delta: 27 }),
      ])
    })

    it('folds the other prior rows of the type into a lone current row that matched by name', () => {
      const rows = detailRows([scit('CIT', 50)], [scit('CIT', 23), scit('CIT Track 2', 44)], true)

      expect(rows).toEqual([
        expect.objectContaining({
          sessionName: 'CIT',
          priorName: null,
          priorEnrolled: 67,
          delta: -17,
        }),
      ])
    })

    it('keeps name matches when the current year runs several rows of the type', () => {
      const rows = detailRows(
        [scit('CIT', 20), scit('SIT', 15)],
        [scit('CIT', 18), scit('SIT', 12)],
        true
      )

      expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.retired])).toEqual([
        ['CIT', 18, false],
        ['SIT', 12, false],
      ])
    })

    it("gives the type's unmatched prior rows to the first current row of the type with no match", () => {
      const rows = detailRows(
        [scit('CIT', 20), scit('SIT', 15)],
        [scit('CIT', 18), scit('SIT A', 5), scit('SIT B', 6)],
        true
      )

      expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.delta, r.retired])).toEqual([
        ['CIT', 18, 2, false],
        ['SIT', 11, 4, false],
      ])
    })

    it('still retires prior teen rows when the current year has none of that type', () => {
      const rows = detailRows(
        [s('Session A', 10, { session_type: 'main' })],
        [scit('CIT Track 1', 23)],
        true
      )

      expect(rows[1]).toMatchObject({ sessionName: 'CIT Track 1', retired: true, delta: -23 })
    })

    it('does not match non-teen sessions by type', () => {
      const rows = detailRows(
        [s('Session N', 7, { session_type: 'main' })],
        [s('Session B', 23, { session_type: 'main' })],
        true
      )

      expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.retired])).toEqual([
        ['Session N', null, false],
        ['Session B', 23, true],
      ])
    })

    it('keeps the Delta column summing to the real change', () => {
      const current = [s('Session A', 10, { session_type: 'main' }), tli('TLI', 50)]
      const prior = [
        s('Session A', 8, { session_type: 'main' }),
        s('Session B', 4, { session_type: 'main' }),
        tli('TLI Route 1', 23),
        tli('TLI Route 2', 44),
      ]
      const rows = detailRows(current, prior, true)

      expect(rows.reduce((sum, r) => sum + (r.delta ?? 0), 0)).toBe(60 - 79)
    })
  })
  describe('TLI rolls into one line in compare mode (owner, 2026-10-14)', () => {
    const tli = (name: string, count: number, capacity: number | null = 40) =>
      s(name, count, { session_type: 'tli', capacity })
    const main = (name: string, count: number) => s(name, count, { session_type: 'main' })
    const routesYear = [
      main('Session A', 8),
      tli('TLI: Route North', 23),
      tli('TLI: Route South', 44),
      tli('Teen Leadership Institute', 0, null),
    ]

    it('compares a one-row year with a two-route year as one line, with no retired TLI row', () => {
      const rows = detailRows(
        [main('Session A', 10), tli('Teen Leadership Institute', 45)],
        routesYear,
        true
      )

      expect(
        rows.map((r) => [r.sessionName, r.enrolled, r.priorEnrolled, r.delta, r.retired])
      ).toEqual([
        ['Session A', 10, 8, 2, false],
        ['Teen Leadership Institute', 45, 67, -22, false],
      ])
    })

    it('rolls up the current year too, so a two-route year has no dashed TLI row', () => {
      const rows = detailRows(routesYear, [main('Session A', 9), tli('TLI', 43)], true)

      expect(rows.map((r) => [r.sessionName, r.enrolled, r.priorEnrolled, r.delta])).toEqual([
        ['Session A', 8, 9, -1],
        ['Teen Leadership Institute', 67, 43, 24],
      ])
      expect(rows[1]).toMatchObject({ capacity: 80, priorName: null })
    })

    it('lists the routes separately with Compare off, as CampMinder has them', () => {
      const rows = detailRows(routesYear, null, false)

      expect(rows.map((r) => r.sessionName)).toEqual([
        'Session A',
        'TLI: Route North',
        'TLI: Route South',
        'Teen Leadership Institute',
      ])
    })

    it('does not roll up SCIT', () => {
      const scit = (name: string, count: number) => s(name, count, { session_type: 'scit' })
      const rows = detailRows(
        [scit('CIT', 20), scit('SIT', 15)],
        [scit('CIT', 18), scit('SIT', 12)],
        true
      )

      expect(rows.map((r) => r.sessionName)).toEqual(['CIT', 'SIT'])
    })
  })
})

describe('buildSessionDetailRows pairing (D-SESSION-MATCH)', () => {
  it('pairs a rename that kept its CampMinder id and shows "was: …"', () => {
    const rows = detailRows(
      [s('Session 2b renamed', 20, { session_cm_id: 5 })],
      [s('Session 2 old', 18, { session_cm_id: 5 })],
      true
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ priorName: 'Session 2 old', priorEnrolled: 18, delta: 2 })
  })

  it('pairs a kept id, whatever the names say', () => {
    const rows = detailRows(
      [s('Session 2', 10, { session_cm_id: 1 }), s('Session 3', 12, { session_cm_id: 2 })],
      [s('Session 2', 7, { session_cm_id: 2 }), s('Session 3', 9, { session_cm_id: 1 })],
      true
    )
    expect(rows[0]).toMatchObject({ priorEnrolled: 9 })
    expect(rows[1]).toMatchObject({ priorEnrolled: 7 })
  })
})

describe('a picked session that is one of several (a split or a merge)', () => {
  const north = s('Session 3 North', 48, { session_cm_id: 1000031 })
  const south = s('Session 3 South', 40, { session_cm_id: 1000032 })
  const three = s('Session 3', 89, { session_cm_id: 1000003 })
  const linked = (current: SessionBreakdown[], prior: SessionBreakdown[]) => ({
    lineages: lineageMap([
      ...current.map((r) => ({
        year: 2026,
        cm_id: r.session_cm_id,
        key: 'SUM:x',
        role: 'part' as const,
      })),
      ...prior.map((r) => ({
        year: 2025,
        cm_id: r.session_cm_id,
        key: 'SUM:x',
        role: 'part' as const,
      })),
    ]),
    year: 2026,
    priorYear: 2025,
  })

  it('compares every part of a split together on one row, as the cards above do', () => {
    const current = [north, south]
    const rows = buildSessionDetailRows(2027, current, [three], true, linked(current, [three]), {
      enrolled: 84,
      prior: 89,
    })
    expect(
      rows.map((r) => [r.sessionName, r.enrolled, r.priorEnrolled, r.delta, r.together])
    ).toEqual([
      ['Session 3 North', 48, 89, -5, '84 together with Session 3 South'],
      ['Session 3 South', 40, null, null, 'counted with Session 3 North'],
    ])
    expect(sessionDetailTotals(rows)).toMatchObject({
      enrolled: 88,
      priorEnrolled: 89,
      delta: -5,
      compared: 84,
    })
  })

  it('counts a camper who held both halves of a merge once', () => {
    const current = [s('Session 6', 50, { session_cm_id: 1000060 })]
    const prior = [
      s('Session 6 East', 50, { session_cm_id: 1000061 }),
      s('Session 6 West', 50, { session_cm_id: 1000062 }),
    ]
    const rows = buildSessionDetailRows(2027, current, prior, true, linked(current, prior), {
      enrolled: 50,
      prior: 50,
    })
    expect(rows.map((r) => [r.enrolled, r.priorEnrolled, r.delta, r.together])).toEqual([
      [50, 50, 0, null],
    ])
    expect(sessionDetailTotals(rows)).toMatchObject({ priorEnrolled: 50, delta: 0, compared: null })
  })

  it('compares parts that each kept their own id one by one, as Today does', () => {
    const current = [north, south]
    const prior = current.map((r) => ({ ...r, count: r.count - 3 }))
    // One lineage in both seasons, so either part's lineage reaches both of last year's
    const rows = buildSessionDetailRows(2027, current, prior, true, linked(current, prior), {
      enrolled: 84,
      prior: 80,
    })
    expect(rows.map((r) => [r.priorEnrolled, r.delta, r.together])).toEqual([
      [45, 3, null],
      [37, 3, null],
    ])
  })

  it('compares them one by one with no session picked too, and totals each once', () => {
    const current = [north, south]
    const prior = current.map((r) => ({ ...r, count: r.count - 3 }))
    const rows = buildSessionDetailRows(2027, current, prior, true, linked(current, prior))
    expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.delta, r.priorName])).toEqual([
      ['Session 3 North', 45, 3, null],
      ['Session 3 South', 37, 3, null],
    ])
    expect(sessionDetailTotals(rows)).toMatchObject({ enrolled: 88, priorEnrolled: 82, delta: 6 })
  })

  it('puts the comparison on the part that kept its id, else the lowest id, as Today does', () => {
    const lead = (current: SessionBreakdown[], prior: SessionBreakdown[]) =>
      buildSessionDetailRows(2027, current, prior, true, linked(current, prior), {
        enrolled: 84,
        prior: 89,
      }).map((r) => [r.sessionName, r.priorEnrolled, r.delta, r.together])
    expect(lead([north, south], [{ ...three, session_cm_id: south.session_cm_id }])).toEqual([
      ['Session 3 North', null, null, 'counted with Session 3 South'],
      ['Session 3 South', 89, -5, '84 together with Session 3 North'],
    ])
    expect(lead([south, north], [three])).toEqual([
      ['Session 3 South', null, null, 'counted with Session 3 North'],
      ['Session 3 North', 89, -5, '84 together with Session 3 South'],
    ])
  })

  it('leaves a plain link, a session with no match and the all-sessions table as they were', () => {
    const prior = [three]
    const plain = linked([north], prior)
    const picked = { enrolled: 47, prior: 88 }
    expect(buildSessionDetailRows(2027, [north], prior, true, plain, picked)).toEqual(
      buildSessionDetailRows(2027, [north], prior, true, plain)
    )
    const parts = [north, south]
    const none = linked(parts, [])
    expect(buildSessionDetailRows(2027, parts, [], true, none, { enrolled: 84, prior: 0 })).toEqual(
      buildSessionDetailRows(2027, parts, [], true, none)
    )
    // No session picked: each part pairs by itself, as before
    const all = buildSessionDetailRows(2027, parts, prior, true, linked(parts, prior))
    expect(all.map((r) => [r.priorEnrolled, r.delta, r.together])).toEqual([
      [89, -41, null],
      [null, null, null],
    ])
    expect(sessionDetailTotals(all)).toMatchObject({ delta: -1, compared: null })
  })
})

describe('with no session picked, a split and a merge count as Today counts them', () => {
  const north = s('Session 3 North', 48, { session_cm_id: 1000031 })
  const south = s('Session 3 South', 40, { session_cm_id: 1000032 })
  const three = s('Session 3', 89, { session_cm_id: 1000003 })
  const six = s('Session 6', 38, { session_cm_id: 1000060 })
  const sixEast = s('Session 6 East', 50, { session_cm_id: 1000061 })
  const sixWest = s('Session 6 West', 39, { session_cm_id: 1000062 })
  const plain = s('Session 2', 60, { session_cm_id: 1000002 })
  const key = (cm_id: number) => ({ cm_id, key: `SUM:${String(cm_id)}`, role: 'part' as const })
  const lineages = lineageMap([
    { year: 2026, ...key(1000031), key: 'SUM:three' },
    { year: 2026, ...key(1000032), key: 'SUM:three' },
    { year: 2025, ...key(1000003), key: 'SUM:three' },
    { year: 2026, ...key(1000060), key: 'SUM:six', role: 'member' },
    { year: 2025, ...key(1000061), key: 'SUM:six' },
    { year: 2025, ...key(1000062), key: 'SUM:six' },
    { year: 2026, cm_id: 1000002 },
    { year: 2025, cm_id: 1000002 },
  ])
  const seasonsOf = { lineages, year: 2026, priorYear: 2025 }
  const pair = (extra: Partial<ApiOverviewPair> & { session_cm_id: number }): ApiOverviewPair => ({
    prior: null,
    compared_enrolled: null,
    split_with: null,
    ...extra,
  })
  const pairs = [
    pair({
      session_cm_id: 1000031,
      prior: 84,
      compared_enrolled: 80,
      split_with: ['Session 3 South'],
    }),
    pair({
      session_cm_id: 1000032,
      lead_session_cm_id: 1000031,
      split_with: ['Session 3 North'],
    }),
    pair({ session_cm_id: 1000060, prior: 68 }),
  ]
  const current = [plain, north, south, six]
  const prior = [s('Session 2', 55, { session_cm_id: 1000002 }), three, sixEast, sixWest]

  it("reads a split on one row in Today's words, each camper once", () => {
    const rows = buildSessionDetailRows(2027, current, prior, true, seasonsOf, undefined, pairs)
    expect(
      rows
        .filter((r) => !r.retired)
        .map((r) => [r.sessionName, r.enrolled, r.priorEnrolled, r.delta, r.together])
    ).toEqual([
      ['Session 2', 60, 55, 5, null],
      ['Session 3 North', 48, 84, -4, '80 together with Session 3 South'],
      ['Session 3 South', 40, null, null, 'counted with Session 3 North'],
      ['Session 6', 38, 68, -30, null],
    ])
  })

  it('points at the other part, and at last year, by the name staff gave each', () => {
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
      given(2026, 1000031, 'Session 3 North', 'Three N'),
      given(2026, 1000032, 'Session 3 South', 'Three S'),
      given(2025, 1000002, 'Session 2', 'Two'),
    ])
    const rows = buildSessionDetailRows(2026, current, prior, true, seasonsOf, undefined, pairs)
    setSessionNames([])
    expect(rows.slice(0, 3).map((r) => [r.priorName, r.together])).toEqual([
      ['Two', null],
      [null, '80 together with Three S'],
      [null, 'counted with Three N'],
    ])
  })

  it('totals the compared campers, not the placements, and adds each split once', () => {
    const rows = buildSessionDetailRows(2027, current, prior, true, seasonsOf, undefined, pairs)
    expect(sessionDetailTotals(rows)).toMatchObject({
      enrolled: 186,
      priorEnrolled: 55 + 84 + 68,
      delta: 60 + 80 + 38 - (55 + 84 + 68),
      compared: 178,
    })
  })

  it('does not move a plain link, and keeps the old pairing until the pairs arrive', () => {
    const without = buildSessionDetailRows(2027, current, prior, true, seasonsOf)
    const withNone = buildSessionDetailRows(2027, current, prior, true, seasonsOf, undefined, [])
    expect(withNone).toEqual(without)
    const withPairs = buildSessionDetailRows(
      2027,
      current,
      prior,
      true,
      seasonsOf,
      undefined,
      pairs
    )
    expect(withPairs[0]).toEqual(without[0])
  })

  it('leaves a split alone when a part is not in view', () => {
    const rows = buildSessionDetailRows(2027, [north], [three], true, seasonsOf, undefined, pairs)
    expect(rows).toEqual(buildSessionDetailRows(2027, [north], [three], true, seasonsOf))
  })

  it('ignores the pairs when a session is picked, which the cards decide', () => {
    const picked = { enrolled: 84, prior: 89 }
    const two = [north, south]
    expect(buildSessionDetailRows(2027, two, [three], true, seasonsOf, picked, pairs)).toEqual(
      buildSessionDetailRows(2027, two, [three], true, seasonsOf, picked)
    )
  })

  describe("last year's embedded sessions added in, as Today adds them", () => {
    const hostId = 1000002
    const embeddedId = 1000022
    const host = s('Session 2', 60, { session_cm_id: hostId })
    const embedded = s('Session 2a', 30, { session_cm_id: embeddedId })
    const priorHost = s('Session 2', 55, { session_cm_id: hostId })
    const priorParts = [
      { name: 'Session 2', prior: 55, folded: false },
      { name: 'Session 2a', prior: 30, folded: true },
    ]
    const folded = [
      pair({
        session_cm_id: hostId,
        prior: 85,
        prior_parts: priorParts,
        folded_session_cm_ids: [embeddedId],
      }),
    ]
    const lineagesOf = lineageMap([
      { year: 2026, cm_id: hostId },
      { year: 2025, cm_id: hostId },
      { year: 2025, cm_id: embeddedId },
    ])
    const seasonsFor = { lineages: lineagesOf, year: 2026, priorYear: 2025 }

    it('puts the added session in the row and drops its own "not offered" row', () => {
      const before = buildSessionDetailRows(2027, [host], [priorHost, embedded], true, seasonsFor)
      expect(before.map((r) => [r.sessionName, r.priorEnrolled, r.retired])).toEqual([
        ['Session 2', 55, false],
        ['Session 2a', 30, true],
      ])
      const rows = buildSessionDetailRows(
        2027,
        [host],
        [priorHost, embedded],
        true,
        seasonsFor,
        undefined,
        folded
      )
      expect(rows.map((r) => [r.sessionName, r.priorEnrolled, r.delta, r.retired])).toEqual([
        ['Session 2', 85, -25, false],
      ])
      expect(rows[0]?.priorParts).toEqual(priorParts)
    })

    it('leaves the Total alone unless a camper was in both', () => {
      const before = sessionDetailTotals(
        buildSessionDetailRows(2027, [host], [priorHost, embedded], true, seasonsFor)
      )
      const after = sessionDetailTotals(
        buildSessionDetailRows(
          2027,
          [host],
          [priorHost, embedded],
          true,
          seasonsFor,
          undefined,
          folded
        )
      )
      expect(after).toEqual(before)
    })

    it('keeps the embedded session as its own row when the split it was added to is not fully in view', () => {
      const lonely = buildSessionDetailRows(
        2027,
        [north],
        [three, embedded],
        true,
        seasonsOf,
        undefined,
        [
          pair({
            session_cm_id: 1000031,
            prior: 104,
            compared_enrolled: 80,
            split_with: ['Session 3 South'],
            prior_parts: priorParts,
            folded_session_cm_ids: [embeddedId],
          }),
        ]
      )
      expect(lonely.map((r) => [r.sessionName, r.retired])).toEqual([
        ['Session 3 North', false],
        ['Session 2a', true],
      ])
      expect(lonely[0]?.priorParts).toBeNull()
    })

    it('keeps the embedded session as its own row when the server did not fold it', () => {
      const rows = buildSessionDetailRows(
        2027,
        [host],
        [priorHost, embedded],
        true,
        seasonsFor,
        undefined,
        [pair({ session_cm_id: hostId, prior: 55 })]
      )
      expect(rows.map((r) => r.retired)).toEqual([false, true])
    })
  })
})

describe('sessionsAtZero: the rows for sessions that run with nobody in them', () => {
  const at = (id: number, name: string, count: number, type = 'main'): SessionBreakdown => ({
    session_cm_id: id,
    session_name: name,
    session_type: type,
    count,
    capacity: 40,
    utilization: 50,
  })
  const ran = (id: number, name: string, session_type = 'main') => ({
    cm_id: id,
    name,
    session_type,
  })
  const zero = (id: number, name: string, session_type = 'main') => ({
    session_cm_id: id,
    session_name: name,
    session_type,
    count: 0,
    capacity: null,
    utilization: null,
  })
  const years = (specs: LineageSpec[]) => ({
    lineages: lineageMap(specs),
    year: 2026,
    priorYear: 2025,
  })

  it('a teen program with a new id and no link matches by its type, once for all its parts', () => {
    const added = sessionsAtZero(
      [],
      [at(21, 'Route 1', 3, 'tli'), at(22, 'Route 2', 2, 'tli')],
      years([]),
      { current: [ran(31, 'Teens A', 'tli'), ran(32, 'Teens B', 'tli')], prior: [] }
    )
    expect(added).toEqual({ current: [zero(31, 'Teens A', 'tli')], prior: [] })
  })

  it('matches by the link before the type', () => {
    const added = sessionsAtZero(
      [],
      [at(21, 'Seniors', 3, 'scit')],
      years([
        { year: 2025, cm_id: 21, key: 'P:s' },
        { year: 2026, cm_id: 32, key: 'P:s' },
      ]),
      { current: [ran(31, 'Juniors', 'scit'), ran(32, 'Seniors', 'scit')], prior: [] }
    )
    expect(added.current).toEqual([zero(32, 'Seniors', 'scit')])
  })

  it("adds nothing for last year's embedded session the server counted on another row", () => {
    const pair: ApiOverviewPair = {
      session_cm_id: 2,
      prior: 85,
      compared_enrolled: null,
      split_with: null,
      folded_session_cm_ids: [22],
    }
    const args = [
      [at(2, 'Session 2', 60)],
      [at(2, 'Session 2', 55), at(22, 'Session 2a', 30, 'embedded')],
      years([
        { year: 2026, cm_id: 2 },
        { year: 2025, cm_id: 2 },
        { year: 2025, cm_id: 22, key: 'S:2a' },
        { year: 2026, cm_id: 23, key: 'S:2a' },
      ]),
      { current: [ran(2, 'Session 2'), ran(23, 'Session 2a', 'embedded')], prior: [] },
    ] as const
    expect(sessionsAtZero(...args, [pair]).current).toEqual([])
    expect(sessionsAtZero(...args).current).toEqual([zero(23, 'Session 2a', 'embedded')])
  })

  it('adds nothing for the other part of a split, which its lead compares', () => {
    const added = sessionsAtZero(
      [at(31, 'Session 3 North', 41), at(32, 'Session 3 South', 50)],
      [at(3, 'Session 3', 63)],
      years([
        { year: 2026, cm_id: 31, key: 'S:3', role: 'part' },
        { year: 2026, cm_id: 32, key: 'S:3', role: 'part' },
        { year: 2025, cm_id: 3, key: 'S:3', role: 'part' },
        { year: 2025, cm_id: 4, key: 'S:3', role: 'part' },
      ]),
      { current: [], prior: [ran(3, 'Session 3'), ran(4, 'Session 3 East')] },
      [
        {
          session_cm_id: 31,
          prior: 63,
          compared_enrolled: 84,
          split_with: ['Session 3 South'],
        },
        {
          session_cm_id: 32,
          prior: null,
          compared_enrolled: null,
          lead_session_cm_id: 31,
          split_with: ['Session 3 North'],
        },
      ]
    )
    expect(added.prior).toEqual([])
  })

  describe('a session that ran in parts in both seasons', () => {
    const ids = [61, 62, 63]
    const names = ['Session 4 East', 'Session 4 North', 'Session 4 West']
    const both = years(
      [2025, 2026].flatMap((year) =>
        ids.map((cm_id) => ({ year, cm_id, key: 'S:4', role: 'part' as const }))
      )
    )
    const all = ids.map((id, i) => ran(id, names[i]!))
    const full = (count: number) => ids.map((id, i) => at(id, names[i]!, count))
    const nobody = [zero(62, names[1]!), zero(63, names[2]!)]

    it('adds each part nobody is in yet, so the first part is not compared with them all', () => {
      const current = full(5).slice(0, 1)
      const added = sessionsAtZero(current, full(30), both, { current: all, prior: all })
      expect(added).toEqual({ current: nobody, prior: [] })
      const rows = buildSessionDetailRows(
        2026,
        [...current, ...added.current],
        full(30),
        true,
        both
      )
      expect(rows.map((r) => [r.enrolled, r.priorEnrolled, r.delta])).toEqual([
        [5, 30, -25],
        [0, 30, -30],
        [0, 30, -30],
      ])
    })

    it("adds none of a split the server lists: the part shown stands for them all, as Today's row", () => {
      // East and West kept their ids, North is new and nobody is in West or North yet
      const ran2025 = all.filter((r) => r.cm_id !== 62)
      const then = full(30).filter((r) => r.session_cm_id !== 62)
      const lead = { session_cm_id: 61, prior: 60, compared_enrolled: 5 }
      const other = { prior: null, compared_enrolled: null, lead_session_cm_id: 61 }
      const split: ApiOverviewPair[] = [
        { ...lead, split_with: [names[1]!, names[2]!] },
        { ...other, session_cm_id: 62, split_with: [names[0]!] },
        { ...other, session_cm_id: 63, split_with: [names[0]!] },
      ]
      const current = full(5).slice(0, 1)
      const added = sessionsAtZero(current, then, both, { current: all, prior: ran2025 }, split)
      expect(added).toEqual({ current: [], prior: [] })
      const rows = buildSessionDetailRows(2026, current, then, true, both, undefined, split)
      expect(rows.map((r) => [r.enrolled, r.priorEnrolled, r.delta])).toEqual([[5, 60, -55]])
    })

    it('adds each part that had nobody last season', () => {
      const added = sessionsAtZero(full(30), full(5).slice(0, 1), both, {
        current: all,
        prior: all,
      })
      expect(added).toEqual({ current: [], prior: nobody })
    })

    it('adds none for parts that no longer run: the one left takes them all, as a merge', () => {
      const current = full(40).slice(0, 1)
      const added = sessionsAtZero(current, full(30), both, {
        current: all.slice(0, 1),
        prior: all,
      })
      expect(added).toEqual({ current: [], prior: [] })
    })
  })

  it('adds nothing until the sessions each season ran are known', () => {
    expect(sessionsAtZero([], [at(1, 'Session 2', 5)], years([]), undefined)).toEqual({
      current: [],
      prior: [],
    })
  })
})
