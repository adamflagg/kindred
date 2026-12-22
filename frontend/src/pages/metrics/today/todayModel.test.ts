/**
 * Analytics › Today (#3207 PR 8): the page's pure model. Owner rulings: session order, always "vs same
 * point last year", no started pills, the Fill switch, "goal not set yet", Cancelled red when it rises
 * (2026-10-14); #14 unoffered sessions are not drawn, #15 the fill total counts only matched sessions
 * (2026-10-15). PR 8b: #15's embedded add, #50's tooltip breakdown (wording A) and #51's fold by people.
 */
import { describe, expect, it } from 'vitest'
import type { ApiTodaySessionRow, ApiTodaySessions } from '../../../types/api-types'
import {
  basisWords,
  fillGroups,
  fillTotal,
  noProgramWords,
  openPlaces,
  pacePrior,
  registrationDayWords,
  scopeRows,
  todayNotes,
} from './todayModel'
import { foldName, foldedLine } from '../../../components/metrics/foldedLine'

function row(over: Partial<ApiTodaySessionRow>): ApiTodaySessionRow {
  return {
    session_cm_id: 1000200,
    session_name: 'Session 2',
    session_type: 'main',
    enrolled: 277,
    waitlisted: 28,
    beds: 288,
    goal: 285,
    prior: 268,
    parts: [
      { label: 'Girls', enrolled: 134, waitlisted: 10, beds: 138, prior: 130 },
      { label: 'Boys', enrolled: 131, waitlisted: 16, beds: 138, prior: 126 },
      { label: 'AG', enrolled: 12, waitlisted: 2, beds: 12, prior: 12 },
    ],
    ...over,
  }
}

const TOC = row({
  session_cm_id: 1000901,
  session_name: 'Starter Camp',
  session_type: 'embedded',
  enrolled: 109,
  waitlisted: 6,
  beds: 120,
  goal: 115,
  prior: 104,
  parts: [
    { label: 'Girls', enrolled: 51, waitlisted: 2, beds: 54, prior: 50 },
    { label: 'Boys', enrolled: 47, waitlisted: 4, beds: 54, prior: 54 },
    { label: 'AG', enrolled: 11, waitlisted: 0, beds: 12, prior: 0 },
  ],
})
const S2 = row({})
const QUEST = row({
  session_cm_id: 1000401,
  session_name: 'Quest 6',
  session_type: 'quest',
  enrolled: 14,
  waitlisted: 0,
  beds: null,
  goal: null,
  prior: 18,
  parts: [{ label: '', enrolled: 14, waitlisted: 0, beds: null, prior: 18 }],
})
const SCIT = row({
  session_cm_id: 0,
  session_name: 'SCIT',
  session_type: 'scit',
  enrolled: 38,
  waitlisted: 4,
  beds: 40,
  goal: 38,
  prior: 36,
  parts: [{ label: '', enrolled: 38, waitlisted: 4, beds: 40, prior: 36 }],
})
const NEW_SESSION = row({
  session_cm_id: 1000950,
  session_name: 'Session 5',
  enrolled: 20,
  waitlisted: 0,
  beds: 40,
  goal: null,
  prior: null,
})

describe('basisWords', () => {
  it('reads "vs same day" while the season is live', () => {
    expect(basisWords('same_point', 2026)).toBe('vs same day 2026')
  })
  // Owner call 2026-10-26 (item 6): with no same day it says so, never "vs <year>" over nothing.
  it('never reads "final" (PM-8 A): with no same day it reads "no comparison"', () => {
    expect(basisWords('none', 2026)).toBe('no comparison')
  })
})

describe('registrationDayWords', () => {
  it('counts registration days from the priority date as day 1', () => {
    expect(registrationDayWords(0, 'Nov 11')).toBe('Priority registration, day 1')
    expect(registrationDayWords(90, 'Nov 11')).toBe('Registration day 91')
  })
  it('says when priority registration opens before it does', () => {
    expect(registrationDayWords(-9, 'Nov 11')).toBe(
      'Before priority registration, which opens Nov 11'
    )
  })
  it('says nothing about the day when the season has no anchor', () => {
    expect(registrationDayWords(null, null)).toBeNull()
  })
})

describe('fillGroups', () => {
  it('names a group only when the scope spans more than one (At Camp, Quests, Teens)', () => {
    expect(fillGroups([TOC, S2]).map((g) => g.label)).toEqual([null])
    expect(fillGroups([TOC, S2, QUEST, SCIT]).map((g) => [g.label, g.rows.length])).toEqual([
      ['At Camp', 2],
      ['Quests', 1],
      ['Teens', 1],
    ])
  })
})

describe('scopeRows', () => {
  it('lists the sessions as they come', () => {
    expect(scopeRows([TOC, S2], false).map((r) => r.name)).toEqual(['Starter Camp', 'Session 2'])
  })

  it('one session splits into its cabin groups, each goal set per session', () => {
    const rows = scopeRows([S2], true)
    expect(rows.map((r) => [r.name, r.enrolled, r.beds, r.prior, r.goalPerSession])).toEqual([
      ['Girls', 134, 138, 130, true],
      ['Boys', 131, 138, 126, true],
      ['AG cabins', 12, 12, 12, true],
    ])
  })
})

describe('fillTotal (ruling #15: only matched sessions)', () => {
  it('sums enrolled, beds, goals and waitlist', () => {
    const total = fillTotal(scopeRows([TOC, S2, QUEST], false))
    expect(total.enrolled).toBe(109 + 277 + 14)
    expect(total.waitlisted).toBe(6 + 28)
    expect(total.beds).toBe(120 + 288)
    expect(total.bedsEnrolled).toBe(109 + 277) // fill reads only sessions that have beds
    expect(total.goal).toBe(115 + 285)
    expect(total.goalEnrolled).toBe(109 + 277)
  })

  it('compares only sessions that have a match last year', () => {
    const total = fillTotal(scopeRows([TOC, S2, NEW_SESSION], false))
    expect(total.prior).toBe(104 + 268)
    expect(total.matchedEnrolled).toBe(109 + 277)
    expect(total.enrolled).toBe(109 + 277 + 20)
  })

  it('has no beds or goal when none is set', () => {
    const total = fillTotal(scopeRows([QUEST], false))
    expect(total.beds).toBeNull()
    expect(total.goal).toBeNull()
  })

  it('has no comparison when nothing matches', () => {
    expect(fillTotal(scopeRows([NEW_SESSION], false)).prior).toBeNull()
  })
})

describe('openPlaces', () => {
  it('a full group reads "full"; a group past the limited line reads "n left"', () => {
    expect(openPlaces(scopeRows([S2], false)[0]!, 95)).toEqual([
      { words: 'Girls 4 left', full: false },
      { words: 'AG full', full: true },
    ])
  })

  it('a one-part row names no group', () => {
    const quest = row({
      session_type: 'quest',
      parts: [{ label: '', enrolled: 24, waitlisted: 6, beds: 24, prior: 23 }],
    })
    expect(openPlaces(scopeRows([quest], false)[0]!, 95)).toEqual([{ words: 'full', full: true }])
  })

  it('a group with no beds says nothing', () => {
    expect(openPlaces(scopeRows([QUEST], false)[0]!, 95)).toEqual([])
  })
})

describe('todayNotes', () => {
  it('numbers the notes in page order, only those that show', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: true,
      fill: 'plan',
      recent: true,
      recentWaitlist: true,
    })
    expect(notes.map((n) => [n.key, n.n])).toEqual([
      ['enrolled', 1],
      ['same', 2],
      ['dash', 3],
      ['sessions', 4],
      ['fill', 5],
      ['recent', 6],
    ])
  })

  it('drops the dash note when nothing reads a dash, and the recent note when the card has folded', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: null,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'goal',
      recent: false,
      recentWaitlist: false,
    })
    expect(notes.map((n) => n.key)).toEqual(['enrolled', 'same', 'sessions', 'fill'])
  })

  it("says a session's goal counts its all-gender cabins', as Forecast's does", () => {
    const fill = todayNotes({
      basis: 'same_point',
      dayOffset: null,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'goal',
      recent: false,
      recentWaitlist: false,
    }).at(-1)!.text
    expect(fill).toContain("with its all-gender cabins' goals, as on Forecast")
    expect(fill).toContain('until each of them has one, the session reads "goal not set yet"')
  })

  it('says what a waitlist join is only when the waitlist-joins line shows', () => {
    const base = {
      basis: 'same_point' as const,
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan' as const,
      recent: true,
    }
    const shown = todayNotes({ ...base, recentWaitlist: true }).find((n) => n.key === 'recent')
    const hidden = todayNotes({ ...base, recentWaitlist: false }).find((n) => n.key === 'recent')
    expect(shown?.text).toContain(
      'the day the sync first saw them waitlisted, or their registration day when they were waitlisted before the first sync saw them'
    )
    expect(hidden?.text).not.toMatch(/waitlist/i)
    expect(hidden?.text).toContain('View all opens every one.')
  })

  it('adds the opening-day note when last year is read through the next day', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 0,
      priorYear: 2026,
      throughNextDay: true,
      dash: true,
      fill: 'plan',
      recent: true,
      recentWaitlist: true,
    })
    expect(notes.at(-1)?.key).toBe('nextDay')
  })

  it('says the same day holds all year, never a final (PM-8 A)', () => {
    const same = todayNotes({
      basis: 'same_point',
      dayOffset: 347,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(/all year/)
    expect(same?.text).not.toMatch(/final/)
  })

  it('with no same day, the same note says there is no comparison and why', () => {
    const same = todayNotes({
      basis: 'none',
      dayOffset: null,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(/^No comparison: /)
    expect(same?.text).toMatch(/registration dates/)
    expect(same?.text).not.toMatch(/final/)
  })

  it('says the fill total counts only sessions matched last year (ruling #15)', () => {
    const same = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(/today is day 91/)
    expect(same?.text).toMatch(/not offered this year is not counted/)
  })
})

// PR 8b: 2026's Starter Camp 2 (58) and Session 2b (66) fold into 2026 Session 2 (268), as the signed-off mock
const S2_FOLDED = row({
  prior: 392,
  prior_parts: [
    { name: 'Session 2', prior: 268, folded: false },
    { name: 'Starter Camp 2', prior: 58, folded: true },
    { name: 'Session 2b', prior: 66, folded: true },
  ],
  parts: [
    {
      label: 'Girls',
      enrolled: 134,
      waitlisted: 10,
      beds: 138,
      prior: 193,
      prior_parts: [
        { name: 'Session 2', prior: 130, folded: false },
        { name: 'Starter Camp 2', prior: 30, folded: true },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    {
      label: 'Boys',
      enrolled: 131,
      waitlisted: 16,
      beds: 138,
      prior: 187,
      prior_parts: [
        { name: 'Session 2', prior: 126, folded: false },
        { name: 'Starter Camp 2', prior: 28, folded: true },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    { label: 'AG', enrolled: 12, waitlisted: 2, beds: 12, prior: 12 },
  ],
})

describe('the embedded add (#15, #50)', () => {
  it('a row and its cabin groups carry their breakdowns', () => {
    expect(scopeRows([S2_FOLDED], false)[0]?.priorParts?.map((p) => p.prior)).toEqual([268, 58, 66])
    expect(scopeRows([S2_FOLDED], true).map((r) => r.priorParts?.length ?? 0)).toEqual([3, 3, 0])
    expect(scopeRows([TOC], false)[0]?.priorParts).toBeNull()
  })

  it('the total breaks down into the matched sessions, then each folded one', () => {
    const total = fillTotal(scopeRows([TOC, S2_FOLDED, NEW_SESSION], false))
    expect(total.prior).toBe(104 + 392)
    expect(total.priorParts).toEqual([
      { name: '2 matched sessions', prior: 104 + 268, folded: false },
      { name: 'Starter Camp 2', prior: 58, folded: true },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it("one session's total names the session and adds up its cabin groups' folds", () => {
    const total = fillTotal(scopeRows([S2_FOLDED], true))
    expect(total.prior).toBe(193 + 187 + 12)
    expect(total.priorParts).toEqual([
      { name: 'Session 2', prior: 130 + 126 + 12, folded: false },
      { name: 'Starter Camp 2', prior: 58, folded: true },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it('a total with nothing folded has no breakdown', () => {
    expect(fillTotal(scopeRows([TOC, S2], false)).priorParts).toBeNull()
  })

  it('one matched session reads in the singular', () => {
    expect(fillTotal(scopeRows([S2_FOLDED], false)).priorParts?.[0]?.name).toBe('1 matched session')
  })

  it('a folded session drops a leading "Session " (wording A: "2b"); the main session keeps its name', () => {
    expect(foldName('Session 2b')).toBe('2b')
    expect(foldName('Starter Camp 2')).toBe('Starter Camp 2')
    expect(foldedLine(S2_FOLDED.prior_parts ?? [])).toEqual([
      ['Session 2', 268],
      ['Starter Camp 2', 58],
      ['2b', 66],
    ])
  })
})

// Last year's match in two parts (Session 2 and Session 4, both matched), plus Session 2b folded in.
const S2_PARTS = row({
  prior: 355,
  prior_parts: [
    { name: 'Session 2', prior: 268, folded: false },
    { name: 'Session 4', prior: 21, folded: false },
    { name: 'Session 2b', prior: 66, folded: true },
  ],
  parts: [
    {
      label: 'Girls',
      enrolled: 134,
      waitlisted: 10,
      beds: 138,
      prior: 173,
      prior_parts: [
        { name: 'Session 2', prior: 130, folded: false },
        { name: 'Session 4', prior: 10, folded: false },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    {
      label: 'Boys',
      enrolled: 131,
      waitlisted: 16,
      beds: 138,
      prior: 170,
      prior_parts: [
        { name: 'Session 2', prior: 126, folded: false },
        { name: 'Session 4', prior: 11, folded: false },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    {
      label: 'AG',
      enrolled: 12,
      waitlisted: 2,
      beds: 12,
      prior: 12,
      prior_parts: [
        { name: 'Session 2', prior: 12, folded: false },
        { name: 'Session 4', prior: 0, folded: false },
      ],
    },
  ],
})
// The same two matched parts with nothing folded in.
const S2_PARTS_ONLY = row({
  prior: 289,
  prior_parts: [
    { name: 'Session 2', prior: 268, folded: false },
    { name: 'Session 4', prior: 21, folded: false },
  ],
})

describe("last year's session in parts (a matched part is not a folded one)", () => {
  it('the tooltip names every matched part in full and shortens only a folded one', () => {
    expect(foldedLine(S2_PARTS.prior_parts ?? [])).toEqual([
      ['Session 2', 268],
      ['Session 4', 21],
      ['2b', 66],
    ])
  })

  it('the total counts a second matched part with the matched sessions, not as folded', () => {
    const total = fillTotal(scopeRows([TOC, S2_PARTS], false))
    expect(total.prior).toBe(104 + 355)
    expect(total.priorParts).toEqual([
      { name: '2 matched sessions', prior: 104 + 289, folded: false },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it("one session's total names each matched part, then what folded in", () => {
    const total = fillTotal(scopeRows([S2_PARTS], true))
    expect(total.prior).toBe(173 + 170 + 12)
    expect(total.priorParts).toEqual([
      { name: 'Session 2', prior: 130 + 126 + 12, folded: false },
      { name: 'Session 4', prior: 21, folded: false },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it('a total with matched parts but nothing folded has no breakdown', () => {
    expect(fillTotal(scopeRows([TOC, S2_PARTS_ONLY], false)).priorParts).toBeNull()
  })
})

describe('pacePrior (Pace compares what the fill total compares)', () => {
  const data: ApiTodaySessions = {
    year: 2027,
    prior_year: 2026,
    limited_threshold: 95,
    prior_basis: 'same_point',
    rows: [TOC, S2_FOLDED],
    pace_prior: [
      { day_offset: 0, enrolled: 300 },
      { day_offset: 90, enrolled: 495 },
      { day_offset: 286, enrolled: 540 },
    ],
  }

  it("reads last year's curve from the fill's sessions and its point from the fill total", () => {
    const pace = pacePrior(data, false)
    expect(pace?.curve.map((p) => p.enrolled)).toEqual([300, 495, 540])
    expect(pace?.now).toBe(104 + 392)
    expect(pace?.parts?.[0]).toEqual({
      name: '2 matched sessions',
      prior: 104 + 268,
      folded: false,
    })
  })

  it('leaves out a split with a part out of view, as its curve does', () => {
    const lead = { ...S2_FOLDED, split_with: ['Session 2 North'], part_hidden: true }
    const pace = pacePrior({ ...data, rows: [TOC, lead] }, false)
    expect(pace?.now).toBe(104)
    // The split was all there was: no figure, never another one in its place
    expect(pacePrior({ ...data, rows: [lead] }, false)?.now).toBeNull()
  })

  it("is null without a curve, so Pace keeps Velocity's own prior", () => {
    expect(pacePrior({ ...data, pace_prior: null }, false)).toBeNull()
  })
})

describe('todayNotes (PR 8b)', () => {
  it('the same-point note says embedded sessions with no match are added to the session containing them', () => {
    const same = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(
      /A 2026 embedded session with no 2027 match is added to the 2026 figure of the session whose dates contain it/
    )
  })
})

describe('Today notes: Recent sign-ups', () => {
  it('says waitlist joins are counted on the last line, not listed (OQ-122)', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: true,
      recentWaitlist: true,
    })
    expect(notes.find((n) => n.key === 'recent')?.text).toContain(
      'Waitlist joins are counted on the last line, not listed: a join is the day the sync first saw them waitlisted, or their registration day when they were waitlisted before the first sync saw them.'
    )
  })
})

// A split: 2026 Session 3 (100) runs as two sessions in 2027, 60 and 50 campers, 4 of them in both.
const NORTH = row({
  session_cm_id: 1000301,
  session_name: 'Session 3 North',
  enrolled: 60,
  waitlisted: 1,
  beds: 72,
  goal: 70,
  prior: 100,
  compared_enrolled: 106,
  split_with: ['Session 3 South'],
  parts: [{ label: '', enrolled: 60, waitlisted: 1, beds: 72, prior: null }],
})
const SOUTH = row({
  session_cm_id: 1000302,
  session_name: 'Session 3 South',
  enrolled: 50,
  waitlisted: 0,
  beds: 72,
  goal: 70,
  prior: null,
  split_with: ['Session 3 North'],
  parts: [{ label: '', enrolled: 50, waitlisted: 0, beds: 72, prior: null }],
})

describe('a split', () => {
  it('compares its parts together, on the row that carries last year', () => {
    const [north, south] = scopeRows([NORTH, SOUTH], false)
    expect([north?.compared, north?.prior, north?.splitWith]).toEqual([
      106,
      100,
      ['Session 3 South'],
    ])
    expect([south?.prior, south?.splitWith]).toEqual([null, ['Session 3 North']])
  })

  it("the total's change is this year's compared campers minus last year's, every part in it", () => {
    const total = fillTotal(scopeRows([S2, NORTH, SOUTH, NEW_SESSION], false))
    expect(total.matchedEnrolled).toBe(277 + 106) // only Session 5 has no link
    expect(total.prior).toBe(268 + 100)
    expect(total.enrolled).toBe(277 + 60 + 50 + 20) // the season's camper-sessions do not move
  })

  it('says how many campers compare only where that is not the Enrolled figure and a split is why', () => {
    expect(fillTotal(scopeRows([S2, NORTH, SOUTH], false)).comparedNote).toBe(277 + 106)
    // Nobody in both parts: Enrolled is the compared figure
    const apart = { ...NORTH, compared_enrolled: 110 }
    expect(fillTotal(scopeRows([S2, apart, SOUTH], false)).comparedNote).toBeNull()
    // No split: a new session alone never adds a line
    expect(fillTotal(scopeRows([S2, NEW_SESSION], false)).comparedNote).toBeNull()
  })

  it('one part alone in a one-session scope stays a session, as its cabin groups have no comparison', () => {
    const north = { ...NORTH, parts: S2.parts }
    expect(scopeRows([north], true).map((r) => r.name)).toEqual(['Session 3 North'])
  })

  it('the note explains a split only when one shows', () => {
    const base = {
      basis: 'same_point' as const,
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan' as const,
      recent: false,
      recentWaitlist: false,
    }
    const same = (split: boolean) => todayNotes({ ...base, split }).find((n) => n.key === 'same')
    expect(same(true)?.text).toContain(
      'When several 2027 sessions continue one 2026 session, they compare with it together, each camper counted once.'
    )
    expect(same(false)?.text).not.toMatch(/continue one/)
  })

  it('the note explains a merge only when one shows', () => {
    const base = {
      basis: 'same_point' as const,
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan' as const,
      recent: false,
      recentWaitlist: false,
    }
    const same = (merge: boolean) => todayNotes({ ...base, merge }).find((n) => n.key === 'same')
    expect(same(true)?.text).toContain(
      'When one 2027 session continues several 2026 sessions, a camper in more than one of them counts once. A camper in two sessions that are not linked still counts in each.'
    )
    expect(same(false)?.text).not.toMatch(/continues several/)
  })
})

describe('a length picked (2026-12-22): the page compares by length, never by row', () => {
  const NO_PRIOR = { prior: null, prior_parts: null }
  const rows = [row({ ...NO_PRIOR, enrolled: 295 })]
  const length = {
    duration: '2-week',
    prior: 402,
    counted: [
      { name: 'Session 4', prior: 231, folded: false },
      { name: 'Session 2a', prior: 114, folded: false },
      { name: 'Session 3a', prior: 57, folded: false },
    ],
    missing_year: null,
  }
  const none = { duration: '2.5-week', prior: null, counted: [], missing_year: 2026 }

  it("the total compares every enrolled camper-session with the length's own figure", () => {
    const total = fillTotal(scopeRows(rows, false), length)
    expect(total).toMatchObject({ enrolled: 295, matchedEnrolled: 295, prior: 402 })
    expect(total.priorParts).toBeNull()
    expect(total.comparedNote).toBeNull()
  })

  it('a length last year did not run has no comparison', () => {
    expect(fillTotal(scopeRows(rows, false), none).prior).toBeNull()
  })

  it('says which season ran no session that long', () => {
    expect(noProgramWords(none)).toBe('No 2.5-week program in 2026')
    expect(noProgramWords(length)).toBeNull()
    expect(noProgramWords(null)).toBeNull()
  })

  it('says camp sessions did not run where a teen program of the length did', () => {
    const teens = {
      duration: '4-week+',
      prior: null,
      counted: [],
      missing_year: 2027,
      teens_only: true,
    }
    expect(noProgramWords(teens)).toBe('No camp session of 4+ weeks in 2027')
    expect(noProgramWords({ ...teens, teens_only: false })).toBe('No 4-week+ program in 2027')
  })

  it('Pace reads the same figure, and draws nothing for a length that never ran', () => {
    const data = {
      year: 2027,
      prior_year: 2026,
      limited_threshold: 95,
      prior_basis: 'same_point' as const,
      rows,
      pace_prior: [{ day_offset: 90, enrolled: 402 }],
      length,
    }
    expect(pacePrior(data, false)).toEqual({ curve: data.pace_prior, now: 402, parts: null })
    expect(pacePrior({ ...data, pace_prior: [], length: none }, false)).toEqual({
      curve: [],
      now: null,
      parts: null,
    })
  })

  const sameNote = (over: { noProgram?: string | null }) =>
    todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      throughNextDay: false,
      dash: false,
      fill: 'plan',
      recent: false,
      recentWaitlist: false,
      byLength: true,
      ...over,
    }).find((n) => n.key === 'same')?.text

  it('with nothing to compare, the note says why and claims no comparison', () => {
    const text = sameNote({ noProgram: 'No 2.5-week program in 2026' })
    expect(text).toMatch(/^No 2.5-week program in 2026, so there is no comparison/)
    expect(text).toMatch(/A session can change length/)
    expect(text).not.toMatch(/Same day|names the 2026 sessions|compares with every one/)
  })

  it('the same-day note explains the comparison by length, not by session', () => {
    const text = sameNote({})
    expect(text).toMatch(/today is day 91/)
    expect(text).toMatch(/every session of that length in 2027 .* every one in 2026/)
    expect(text).toMatch(/all-gender cabins/)
    expect(text).not.toMatch(/its own match|embedded session with no/)
  })
})
