/**
 * Session Details rows (decision 43 / K8): in compare mode a prior-year session with no current
 * match through the session lineage is a row of its own, so the Delta column sums to the real change.
 */
import { describe, expect, it } from 'vitest'
import type { SessionBreakdown } from '../../types/metrics'
import { lineageMap, type LineageSpec } from '../../test/lineageFixtures'
import { buildSessionDetailRows } from './sessionDetailRows'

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
  return buildSessionDetailRows(current, prior, isComparing, seasons(current, prior, links))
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
    const rows = buildSessionDetailRows([s('Session A', 10)], [s('Session A', 8)], true, null)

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
