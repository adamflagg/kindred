import { afterEach, describe, expect, it } from 'vitest'
import type { PriorYearSessionSummary, VelocityCurve } from '../../types/velocity'
import { PACE_LEVEL_CAMPERS, buildPaceModel } from './velocityPace'
import { sessionPriorOf } from './velocityCompare'
import { setSessionNames } from '../../utils/sessionNameBook'

function curve(cmId: number, name: string, now: number): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: cmId,
    session_name: name,
    gender: null,
    daily: [],
    weekly: [
      {
        week_number: 1,
        week_label: 'Wk 1',
        week_start: '2026-01-01',
        week_end: '2026-01-07',
        is_partial: false,
        days_in_week: 7,
        enrolled: now,
        gross_enrolled: now + 4,
        weekly_new: 0,
        weekly_enrolled: 0,
        weekly_cancelled: 0,
        delta: 0,
      },
    ],
  }
}

function prior(
  cmId: number,
  name: string,
  samePoint: number | null,
  final: number,
  more: Partial<PriorYearSessionSummary> = {}
): PriorYearSessionSummary {
  return {
    year: 2025,
    session_name: name,
    session_cm_id: cmId,
    current_session_cm_id: cmId,
    enrolled_at_current_week: samePoint,
    final_enrolled: final,
    applications_at_current_week: samePoint == null ? null : samePoint + 1,
    final_applications: final + 2,
    ...more,
  }
}

/** The page's map: keyed by the current session the server matched (useVelocityChartData); unmatched left out. */
function mapOf(summaries: PriorYearSessionSummary[]) {
  const map = new Map<number, PriorYearSessionSummary>()
  for (const s of summaries) {
    if (s.current_session_cm_id != null) map.set(s.current_session_cm_id, s)
  }
  return map
}

const sessions = [
  curve(1, 'Session 1', 200), // 200 vs 230: ▼ 30
  curve(2, 'Session 2', 251), // 251 vs 250: level (+1)
  curve(3, 'Session 2a', 108), // 108 vs 78: ▲ 30, one that ran inside another
  curve(4, 'Session 3', 90), // 90 vs 92: level (−2), the edge of level
  curve(5, 'Quest', 12), // 12 vs 9: ▲ 3, just outside level
  curve(6, 'Junior Session', 38), // no match last year: new
]
const summaries = [
  prior(1, 'Session 1', 230, 260),
  prior(2, 'Session 2', 250, 280),
  prior(3, 'Session 2a', 78, 80),
  prior(4, 'Session 3', 92, 95),
  prior(5, 'Quest', 9, 14),
  // Not offered this year
  prior(90, 'Session 5', 40, 44, { current_session_cm_id: null }),
]
/** Session 1 with last year's Session 1b added in: the server's figures are the sums. */
const addedIn = prior(1, 'Session 1', 250, 289, {
  parts: [
    { name: 'Session 1', folded: false, enrolled_at_current_week: 230, final_enrolled: 260 },
    { name: 'Session 1b', folded: true, enrolled_at_current_week: 20, final_enrolled: 29 },
  ],
})
const base = {
  sessions,
  priorSessionMap: mapOf(summaries),
  summaries,
  basis: 'same_point' as const,
  count: 'enrolled' as const,
}

describe('buildPaceModel', () => {
  it('level is within 2 campers (decision 19), one constant', () => {
    expect(PACE_LEVEL_CAMPERS).toBe(2)
  })

  it('reads everyone who applied when the page is on applications', () => {
    const row = (over: Partial<Parameters<typeof buildPaceModel>[0]>) =>
      buildPaceModel({ ...base, ...over }).rows.find((r) => r.cmId === 1)!
    const enrolled = row({})
    const applied = row({ count: 'applications' })
    expect([applied.now - enrolled.now, applied.prior - enrolled.prior]).toEqual([4, 1])
    const finals = (['applications', 'enrolled'] as const).map(
      (count) => row({ count, basis: 'final' }).prior
    )
    expect(finals[0]! - finals[1]!).toBe(2)
  })

  it('ranks the comparable sessions by change, most behind first, with now vs last', () => {
    const model = buildPaceModel(base)
    expect(model.rows.map((r) => [r.name, r.now, r.prior, r.change, r.level])).toEqual([
      ['Session 1', 200, 230, -30, false],
      ['Session 3', 90, 92, -2, true],
      ['Session 2', 251, 250, 1, true],
      ['Quest', 12, 9, 3, false],
      ['Session 2a', 108, 78, 30, false],
    ])
  })

  it('counts behind, level, ahead and new; new sessions are counted, not drawn', () => {
    const model = buildPaceModel(base)
    expect(model.counts).toEqual({ behind: 1, level: 2, ahead: 2, new: 1 })
    expect(model.rows.some((r) => r.name === 'Junior Session')).toBe(false)
  })

  it('scales every bar to the largest change, at least 5', () => {
    expect(buildPaceModel(base).scale).toBe(30)
    const quiet = buildPaceModel({ ...base, sessions: [curve(2, 'Session 2', 252)] })
    expect(quiet.scale).toBe(5)
  })

  it('lists sessions not offered this year apart, outside the counts and the scale', () => {
    const model = buildPaceModel({
      ...base,
      summaries: [...summaries, prior(92, 'Session 9', 400, 410, { current_session_cm_id: null })],
    })
    expect(model.notOffered).toEqual([
      { name: 'Session 5', prior: 40 },
      { name: 'Session 9', prior: 400 },
    ])
    expect(model.scale).toBe(30)
    expect(model.counts.behind).toBe(1)
  })

  it('never lists a session this year runs as not offered, even with no row of its own yet', () => {
    // Matched to this year's session 7, which has no curve yet (no enrollments): offered, so not "not offered".
    const matchedNoRow = prior(7, 'Session 4', 15, 18, { current_session_cm_id: 7 })
    const model = buildPaceModel({ ...base, summaries: [...summaries, matchedNoRow] })
    expect(model.notOffered.map((p) => p.name)).not.toContain('Session 4')
    expect(model.notOffered).toEqual([{ name: 'Session 5', prior: 40 }])
  })

  it('a past season compares each session with its final (ruling #98)', () => {
    const model = buildPaceModel({ ...base, basis: 'final' })
    const s1 = model.rows.find((r) => r.name === 'Session 1')
    expect([s1?.prior, s1?.change]).toEqual([260, -60])
    expect(model.notOffered).toContainEqual({ name: 'Session 5', prior: 44 })
  })

  it('paces a session with what was added in, and never calls that not offered', () => {
    const withAdded = [addedIn, ...summaries.slice(1)]
    const at = (basis: 'same_point' | 'final') =>
      buildPaceModel({
        ...base,
        summaries: withAdded,
        priorSessionMap: mapOf(withAdded),
        basis,
      })
    const s1 = at('same_point').rows.find((r) => r.name === 'Session 1')
    expect([s1?.prior, s1?.change]).toEqual([250, -50])
    expect(at('final').rows.find((r) => r.name === 'Session 1')?.prior).toBe(289)
    expect(at('same_point').notOffered).toEqual([{ name: 'Session 5', prior: 40 }])
  })

  it('uses the By Session table own prior lookup, so the two always agree', () => {
    const map = mapOf(summaries)
    for (const row of buildPaceModel(base).rows) {
      const session = sessions.find((s) => s.session_cm_id === row.cmId)!
      expect(row.prior).toBe(sessionPriorOf(session, map)?.enrolled_at_current_week)
      expect(row.now).toBe(session.weekly.at(-1)?.enrolled)
    }
  })
})

describe('buildPaceModel on Cancellations', () => {
  const model = (basis: 'same_point' | 'final' = 'same_point') =>
    buildPaceModel({
      sessions,
      priorSessionMap: mapOf(summaries),
      summaries,
      basis,
      count: 'cancelled',
    })

  it('is level only where the two are the same: a few cancellations are worth a colour', () => {
    const rows = new Map(model().rows.map((r) => [r.name, r]))
    expect(rows.get('Session 2')).toMatchObject({ now: 251, prior: 250, change: 1, level: false })
    expect(rows.get('Session 3')).toMatchObject({ now: 90, prior: 92, change: -2, level: false })
    expect(model().counts).toMatchObject({ level: 0, new: 1 })
  })
})

describe('a name staff gave a camp session', () => {
  afterEach(() => setSessionNames([]))

  it("is on its bar, and a session not offered goes by last year's", () => {
    setSessionNames([
      {
        year: 2026,
        cm_id: 1,
        name: 'Session 1',
        session_type: 'main',
        parent_id: 0,
        short_name: 'First Session',
        tiny_name: '',
      },
      {
        year: 2025,
        cm_id: 9,
        name: 'Session 5',
        session_type: 'main',
        parent_id: 0,
        short_name: 'Fifth Session',
        tiny_name: '',
      },
    ])
    const gone = prior(9, 'Session 5', 40, 44, { current_session_cm_id: null })
    const matched = prior(1, 'Session 1', 230, 260)
    const model = buildPaceModel({
      sessions: [curve(1, 'Session 1', 200)],
      priorSessionMap: mapOf([matched]),
      summaries: [matched, gone],
      basis: 'same_point',
      count: 'enrolled',
    })
    expect(model.rows.map((r) => r.name)).toEqual(['First Session'])
    expect(model.notOffered.map((r) => r.name)).toEqual(['Fifth Session'])
  })
})

describe('a session the other season cancelled (owner, Jan 1, 2027)', () => {
  it('is not new, and in no count', () => {
    const model = buildPaceModel({ ...base, isApart: (cmId) => cmId === 6 })
    expect(model.counts.new).toBe(0)
    expect(model.rows.map((r) => r.cmId)).not.toContain(6)
  })
})
