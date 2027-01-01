/**
 * Analytics › Today (#3207 PR 8): the page's pure model. Owner rulings: session order, always "vs same
 * point last year", no started pills, the Fill switch, "goal not set yet", Cancelled red when it rises
 * (2026-10-14); #15 each session against its own match (2026-10-15); the total counts every session in both
 * years, with a grey row for what no session's row counts (2026-12-23). PR 8b: #15's embedded add, #50's tooltip breakdown (wording A) and #51's fold by people.
 */
import { describe, expect, it } from 'vitest'
import type { ApiTodayLengths, ApiTodaySessionRow } from '../../../types/api-types'
import {
  basisWords,
  fillGroups,
  fillTotal,
  lengthFill,
  noProgramWords,
  openPlaces,
  registrationDayWords,
  scopeRows,
  todayNotes,
} from './todayModel'
import { setSessionNames } from '../../../utils/sessionNameBook'
import { foldName, foldedLine } from '../../../components/metrics/foldedLine'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

function row(over: Partial<ApiTodaySessionRow>): ApiTodaySessionRow {
  return {
    session_cm_id: 1000200,
    session_name: 'Session 2',
    session_type: 'main',
    enrolled: 277,
    waitlisted: 28,
    max: 288,
    goal: 285,
    prior: 268,
    parts: [
      { label: 'Girls', enrolled: 134, waitlisted: 10, prior: 130 },
      { label: 'Boys', enrolled: 131, waitlisted: 16, prior: 126 },
      { label: 'AG', enrolled: 12, waitlisted: 2, prior: 12 },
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
  max: 120,
  goal: 115,
  prior: 104,
  parts: [
    { label: 'Girls', enrolled: 51, waitlisted: 2, prior: 50 },
    { label: 'Boys', enrolled: 47, waitlisted: 4, prior: 54 },
    { label: 'AG', enrolled: 11, waitlisted: 0, prior: 0 },
  ],
})
const S2 = row({})
const QUEST = row({
  session_cm_id: 1000401,
  session_name: 'Quest 6',
  session_type: 'quest',
  enrolled: 14,
  waitlisted: 0,
  max: null,
  goal: null,
  prior: 18,
  parts: [{ label: '', enrolled: 14, waitlisted: 0, prior: 18 }],
})
const SCIT = row({
  session_cm_id: 0,
  session_name: 'SCIT',
  session_type: 'scit',
  enrolled: 38,
  waitlisted: 4,
  max: 40,
  goal: 38,
  prior: 36,
  parts: [{ label: '', enrolled: 38, waitlisted: 4, prior: 36 }],
})
const NEW_SESSION = row({
  session_cm_id: 1000950,
  session_name: 'Session 5',
  enrolled: 20,
  waitlisted: 0,
  max: 40,
  goal: null,
  prior: null,
})

/** No row here names another session, so there is nothing to look a type up for. */
const NO_TYPES = {}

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
    const groups = (...rows: ApiTodaySessionRow[]) =>
      fillGroups(scopeRows(rows, false, NO_TYPES, 2027))
    expect(groups(TOC, S2).map((g) => g.label)).toEqual([null])
    expect(groups(TOC, S2, QUEST, SCIT).map((g) => [g.label, g.rows.length])).toEqual([
      ['At Camp', 2],
      ['Quests', 1],
      ['Teens', 1],
    ])
  })

  it('a grey row sits with its own group, even one this year does not run', () => {
    const gone = [{ kind: 'not_offered' as const, prior_year_count: 9 }]
    const groups = fillGroups(scopeRows([TOC, S2], false, NO_TYPES, 2027), {
      camp: gone,
      quest: gone,
    })
    expect(groups.map((g) => [g.label, g.rows.length, g.outside])).toEqual([
      ['At Camp', 2, gone],
      ['Quests', 0, gone],
    ])
  })
})

describe('scopeRows', () => {
  it('lists the sessions as they come', () => {
    expect(scopeRows([TOC, S2], false, NO_TYPES, 2027).map((r) => r.name)).toEqual([
      'Starter Camp',
      'Session 2',
    ])
  })

  it('lists a camp session by the name staff gave it', () => {
    setSessionNames([
      {
        year: 2028,
        cm_id: S2.session_cm_id,
        name: 'Session 2',
        session_type: 'main',
        parent_id: 0,
        short_name: 'Second Session',
        tiny_name: '',
      },
    ])
    expect(scopeRows([TOC, S2], false, NO_TYPES, 2028).map((r) => r.name)).toEqual([
      'Starter Camp',
      'Second Session',
    ])
    storeSessionNames()
  })

  it('one session splits into its cabin groups, whose goal and Max are set per session', () => {
    const rows = scopeRows([S2], true, NO_TYPES, 2027)
    expect(rows.map((r) => [r.name, r.enrolled, r.max, r.prior, r.perSession])).toEqual([
      ['Girls', 134, null, 130, true],
      ['Boys', 131, null, 126, true],
      ['AG cabins', 12, null, 12, true],
    ])
    expect(new Set(rows.map((r) => `${r.goalGap}; ${r.maxGap}`))).toEqual(
      new Set(['goal is set per session; Max is set per session'])
    )
  })

  it('a session with no Max says so, naming the cabin it waits on', () => {
    const missing = ['All-Gender Cabin-Session 2 (7th & 8th grades)']
    const gaps = scopeRows(
      [row({ max: null }), row({ max: null, max_missing: missing })],
      false,
      NO_TYPES,
      2027
    )
    expect(gaps.map((r) => r.maxGap)).toEqual(['Max not set', 'Max not set for AG 2 (7-8)'])
  })
})

describe('fillTotal (every session in both years)', () => {
  it('sums enrolled, Maxes, goals and waitlist', () => {
    const total = fillTotal(scopeRows([TOC, S2, QUEST], false, NO_TYPES, 2027))
    expect(total.enrolled).toBe(109 + 277 + 14)
    expect(total.waitlisted).toBe(6 + 28)
    expect(total.max).toBe(120 + 288)
    expect(total.maxEnrolled).toBe(109 + 277) // fill reads only sessions that have a Max
    expect(total.goal).toBe(115 + 285)
    expect(total.goalEnrolled).toBe(109 + 277)
  })

  it('compares what the API says, over every session', () => {
    const total = fillTotal(scopeRows([TOC, S2], false, NO_TYPES, 2027), {
      prior: 400,
      compared_enrolled: 390,
      outside_rows: {},
    })
    expect([total.enrolled, total.compared, total.prior]).toEqual([109 + 277, 390, 400])
  })

  it('has no Max or goal when none is set', () => {
    const total = fillTotal(scopeRows([QUEST], false, NO_TYPES, 2027))
    expect(total.max).toBeNull()
    expect(total.goal).toBeNull()
  })

  it('has no comparison when nothing matches', () => {
    expect(fillTotal(scopeRows([NEW_SESSION], false, NO_TYPES, 2027)).prior).toBeNull()
  })
})

describe('openPlaces: the whole session against its Max', () => {
  const at = (enrolled: number, max: number | null, limited = 95) =>
    openPlaces(scopeRows([row({ enrolled, max })], false, NO_TYPES, 2027)[0]!, limited)

  it('reads "n available" once past the limited line, "full" at its Max, then how far over', () => {
    expect(at(277, 288)).toEqual({ words: '11 available', full: false })
    expect(at(288, 288)).toEqual({ words: 'full', full: true })
    expect(at(291, 288)).toEqual({ words: '3 over', full: true })
  })

  it('says nothing with room to spare, and never calls a session with no Max open', () => {
    expect(at(200, 288)).toBeNull()
    expect(at(277, null)).toBeNull()
  })

  it('says nothing for one cabin group', () => {
    expect(scopeRows([S2], true, NO_TYPES, 2027).map((r) => openPlaces(r, 95))).toEqual([
      null,
      null,
      null,
    ])
  })
})

describe('todayNotes', () => {
  it('numbers the notes in page order, only those that show', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      dash: true,
      fill: 'max',
      recent: true,
      recentWaitlist: true,
    })
    expect(notes.map((n) => [n.key, n.n])).toEqual([
      ['enrolled', 1],
      ['same', 2],
      ['dash', 3],
      ['sessions', 4],
      ['fill', 5],
      ['pace', 6],
      ['recent', 7],
    ])
  })

  it('drops the dash note when nothing reads a dash, and the recent note when the card has folded', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: null,
      priorYear: 2026,
      dash: false,
      fill: 'goal',
      recent: false,
      recentWaitlist: false,
    })
    expect(notes.map((n) => n.key)).toEqual(['enrolled', 'same', 'sessions', 'fill', 'pace'])
  })

  it("says Pace is Session fill's count, with last year's in every session that ran", () => {
    const text = (key: string) =>
      todayNotes({
        basis: 'same_point',
        dayOffset: 90,
        priorYear: 2026,
        dash: false,
        fill: 'max',
        recent: false,
        recentWaitlist: false,
      }).find((n) => n.key === key)!.text
    expect(text('sessions')).toMatch(/^Camper-sessions: Session fill and Pace count enrollments/)
    expect(text('pace')).toContain("Today's point is Session fill's total.")
    expect(text('pace')).toMatch(
      /2026 is who was enrolled on the same registration day, in every session that season ran\.$/
    )
  })

  it("says a session's goal counts its all-gender cabins', as Forecast's does", () => {
    const fill = todayNotes({
      basis: 'same_point',
      dayOffset: null,
      priorYear: 2026,
      dash: false,
      fill: 'goal',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'fill')!.text
    expect(fill).toContain("with its all-gender cabins' goals, as on Forecast")
    expect(fill).toContain('until each of them has one, the session reads "goal not set yet"')
  })

  it('says what a waitlist join is only when the waitlist-joins line shows', () => {
    const base = {
      basis: 'same_point' as const,
      dayOffset: 90,
      priorYear: 2026,
      dash: false,
      fill: 'max' as const,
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

  it('says the same day holds all year, never a final (PM-8 A)', () => {
    const same = todayNotes({
      basis: 'same_point',
      dayOffset: 347,
      priorYear: 2026,
      dash: false,
      fill: 'max',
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
      dash: false,
      fill: 'max',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(/^No comparison: /)
    expect(same?.text).toMatch(/registration dates/)
    expect(same?.text).not.toMatch(/final/)
  })

  it('says what the total counts, only where one compares every session', () => {
    const same = (over: Partial<Parameters<typeof todayNotes>[0]>) =>
      todayNotes({
        basis: 'same_point',
        dayOffset: 90,
        priorYear: 2026,
        dash: false,
        fill: 'max',
        recent: false,
        recentWaitlist: false,
        ...over,
      }).find((n) => n.key === 'same')?.text
    expect(same({ total: true })).toMatch(/today is day 91/)
    expect(same({ total: true })).toContain(' The total counts every session in both years. ')
    // Several sessions picked (#3513): the total is theirs, and so is what the headline counts once
    const several = same({ total: true, severalPicked: true })
    expect(several).toContain(
      ' The total adds up the picked sessions, and what each compares with. '
    )
    expect(several).toContain('with sessions picked, the headline counts each camper in them once.')
    expect(same({ total: true, byLength: true })).toContain(
      ' The total adds them up, with any 2026 session of that length not offered this year. '
    )
    expect(same({})).not.toMatch(/The total/)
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
      prior: 187,
      prior_parts: [
        { name: 'Session 2', prior: 126, folded: false },
        { name: 'Starter Camp 2', prior: 28, folded: true },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    { label: 'AG', enrolled: 12, waitlisted: 2, prior: 12 },
  ],
})

describe('the embedded add (#15, #50)', () => {
  it('a row and its cabin groups carry their breakdowns', () => {
    expect(
      scopeRows([S2_FOLDED], false, NO_TYPES, 2027)[0]?.priorParts?.map((p) => p.prior)
    ).toEqual([268, 58, 66])
    expect(
      scopeRows([S2_FOLDED], true, NO_TYPES, 2027).map((r) => r.priorParts?.length ?? 0)
    ).toEqual([3, 3, 0])
    expect(scopeRows([TOC], false, NO_TYPES, 2027)[0]?.priorParts).toBeNull()
  })

  it('a total of every session has no breakdown: nothing is added to it', () => {
    const total = fillTotal(scopeRows([TOC, S2_FOLDED], false, NO_TYPES, 2027), {
      prior: 104 + 392,
      compared_enrolled: 386,
      outside_rows: {},
    })
    expect([total.prior, total.priorParts]).toEqual([104 + 392, null])
  })

  it("one session's total names the session and adds up its cabin groups' folds", () => {
    const total = fillTotal(scopeRows([S2_FOLDED], true, NO_TYPES, 2027))
    expect(total.prior).toBe(193 + 187 + 12)
    expect(total.priorParts).toEqual([
      { name: 'Session 2', prior: 130 + 126 + 12, folded: false },
      { name: 'Starter Camp 2', prior: 58, folded: true },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it('a total with nothing folded has no breakdown', () => {
    expect(fillTotal(scopeRows([TOC, S2], false, NO_TYPES, 2027)).priorParts).toBeNull()
  })

  it("a picked split's total counts its matched session, then each folded one", () => {
    expect(fillTotal(scopeRows([S2_FOLDED], false, NO_TYPES, 2027)).priorParts?.[0]?.name).toBe(
      '1 matched session'
    )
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

  it('one picked in parts counts a second matched part with the matched sessions, not as folded', () => {
    const total = fillTotal(scopeRows([TOC, S2_PARTS], false, NO_TYPES, 2027))
    expect(total.prior).toBe(104 + 355)
    expect(total.priorParts).toEqual([
      { name: '2 matched sessions', prior: 104 + 289, folded: false },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it("one session's total names each matched part, then what folded in", () => {
    const total = fillTotal(scopeRows([S2_PARTS], true, NO_TYPES, 2027))
    expect(total.prior).toBe(173 + 170 + 12)
    expect(total.priorParts).toEqual([
      { name: 'Session 2', prior: 130 + 126 + 12, folded: false },
      { name: 'Session 4', prior: 21, folded: false },
      { name: 'Session 2b', prior: 66, folded: true },
    ])
  })

  it('a total with matched parts but nothing folded has no breakdown', () => {
    expect(fillTotal(scopeRows([TOC, S2_PARTS_ONLY], false, NO_TYPES, 2027)).priorParts).toBeNull()
  })
})

describe('todayNotes (PR 8b)', () => {
  it('the same-point note says embedded sessions with no match are added to the session containing them', () => {
    const same = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      dash: false,
      fill: 'max',
      recent: false,
      recentWaitlist: false,
    }).find((n) => n.key === 'same')
    expect(same?.text).toMatch(
      /A 2026 embedded session with no 2027 match is added to the 2026 figure of the session whose dates contain it/
    )
  })
})

describe('Today notes: the words of the counting rule', () => {
  const texts = (over: Partial<Parameters<typeof todayNotes>[0]> = {}) => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      dash: true,
      fill: 'max',
      recent: true,
      recentWaitlist: false,
      ...over,
    })
    return Object.fromEntries(notes.map((n) => [n.key, n.text]))
  }

  it('counts last year from the day a camper was approved', () => {
    expect(texts()['same']).toContain(
      'Enrolled then means approved by that day and not cancelled by it.'
    )
  })

  it('names the waiting row as the page does, and the newly enrolled card too', () => {
    expect(texts()['enrolled']).toContain('Waiting for approval and Incomplete are separate rows')
    expect(texts()['dash']).toContain("Waiting for approval and Incomplete can't be rebuilt")
    expect(texts()['recent']).toMatch(/^Newly enrolled: /)
    expect(Object.values(texts()).join(' ')).not.toMatch(/Applied|sign-ups/)
  })

  it('Pace needs no exception, with a length picked too', () => {
    expect(texts()['pace']).toMatch(/in every session that season ran\.$/)
    expect(texts({ byLength: true })['pace']).toMatch(/in every session of that length\.$/)
  })
})

describe('Today notes: Newly enrolled', () => {
  it('says waitlist joins are counted on the last line, not listed (OQ-122)', () => {
    const notes = todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      dash: false,
      fill: 'max',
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
  max: 72,
  goal: 70,
  prior: 100,
  compared_enrolled: 106,
  split_with: ['Session 3 South'],
  parts: [{ label: '', enrolled: 60, waitlisted: 1, prior: null }],
})
const SOUTH = row({
  session_cm_id: 1000302,
  session_name: 'Session 3 South',
  enrolled: 50,
  waitlisted: 0,
  max: 72,
  goal: 70,
  prior: null,
  split_with: ['Session 3 North'],
  parts: [{ label: '', enrolled: 50, waitlisted: 0, prior: null }],
})

describe('a split', () => {
  it('points at the other part by the name its row has', () => {
    setSessionNames(
      [NORTH, SOUTH].map((r) => ({
        year: 2027,
        cm_id: r.session_cm_id,
        name: r.session_name,
        session_type: 'main',
        parent_id: 0,
        short_name: r === NORTH ? 'Three N' : 'Three S',
        tiny_name: '',
      }))
    )
    const types = { 'Session 3 North': 'main', 'Session 3 South': 'main' }
    const rows = scopeRows([NORTH, SOUTH], false, types, 2027)
    storeSessionNames()
    expect(rows.map((r) => [r.name, r.splitWith])).toEqual([
      ['Three N', ['Three S']],
      ['Three S', ['Three N']],
    ])
  })

  it('compares its parts together, on the row that carries last year', () => {
    const [north, south] = scopeRows([NORTH, SOUTH], false, NO_TYPES, 2027)
    expect([north?.compared, north?.prior, north?.splitWith]).toEqual([
      106,
      100,
      ['Session 3 South'],
    ])
    expect([south?.prior, south?.splitWith]).toEqual([null, ['Session 3 North']])
  })

  it('one picked compares its parts as one, and the total says how many where Enrolled is not that', () => {
    const total = fillTotal(scopeRows([NORTH, SOUTH], false, NO_TYPES, 2027))
    expect([total.enrolled, total.compared, total.prior]).toEqual([60 + 50, 106, 100])
  })

  it('one part alone in a one-session scope stays a session, as its cabin groups have no comparison', () => {
    const north = { ...NORTH, parts: S2.parts }
    expect(scopeRows([north], true, NO_TYPES, 2027).map((r) => r.name)).toEqual(['Session 3 North'])
  })

  it('the note explains a split only when one shows', () => {
    const base = {
      basis: 'same_point' as const,
      dayOffset: 90,
      priorYear: 2026,
      dash: false,
      fill: 'max' as const,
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
      dash: false,
      fill: 'max' as const,
      recent: false,
      recentWaitlist: false,
    }
    const same = (merge: boolean) => todayNotes({ ...base, merge }).find((n) => n.key === 'same')
    expect(same(true)?.text).toContain(
      'When one 2027 session continues several 2026 sessions, a camper in more than one of them counts once.'
    )
    expect(same(false)?.text).not.toMatch(/continues several/)
  })
})

describe('a length picked (2026-12-23): the headline and Pace compare the length, each session its own match', () => {
  const length = {
    durations: ['2-week' as const],
    prior: 402,
    counted: [
      { name: 'Session 4', prior: 231, folded: false },
      { name: 'Session 2a', prior: 114, folded: false },
      { name: 'Session 3a', prior: 57, folded: false },
    ],
    missing_year: null,
  }
  const none = { durations: ['2.5-week' as const], prior: null, counted: [], missing_year: 2026 }

  it('says which season ran no session that long', () => {
    expect(noProgramWords(none)).toBe('No 2.5-week program in 2026')
    expect(noProgramWords(length)).toBeNull()
    expect(noProgramWords(null)).toBeNull()
  })

  it('says camp sessions did not run where a teen program of the length did', () => {
    const teens = {
      durations: ['4-week+' as const],
      prior: null,
      counted: [],
      missing_year: 2027,
      teens_only: true,
    }
    expect(noProgramWords(teens)).toBe('No camp session of 4+ weeks in 2027')
    expect(noProgramWords({ ...teens, teens_only: false })).toBe('No 4-week+ program in 2027')
  })

  const sameNote = (over: { noProgram?: string | null }) =>
    todayNotes({
      basis: 'same_point',
      dayOffset: 90,
      priorYear: 2026,
      dash: false,
      fill: 'max',
      recent: false,
      recentWaitlist: false,
      byLength: true,
      ...over,
    }).find((n) => n.key === 'same')?.text

  it('a length a season did not run: the note says what has no comparison and what still has one', () => {
    const text = sameNote({ noProgram: 'No 2.5-week program in 2026' })
    expect(text).toMatch(
      /^No 2.5-week program in 2026, so the headline, Pace and By program length show no gain or loss\./
    )
    expect(text).toMatch(/In Session fill, each session compares with its own match in 2026/)
    expect(text).not.toMatch(/with every one in 2026/)
  })

  it('the same-day note says which figures compare the length and which the session, once', () => {
    const text = sameNote({})
    expect(text).toMatch(/today is day 91/)
    expect(text).toMatch(
      /the headline, Pace and By program length compare every session of that length in 2027 with every one in 2026/
    )
    expect(text).toMatch(/In Session fill, each session compares with its own match in 2026/)
    expect(text).toMatch(/embedded session with no 2027 match is added/)
    expect(text?.match(/all-gender cabins with their session/g)).toHaveLength(1)
    expect(text).not.toMatch(/no row has|one session picked/)
  })
})

describe('Session fill by program length (owner, 2026-12-22)', () => {
  // The approved mock's season: 2026's Session 2a ran inside Session 2 and has no match, so Session 2 counts it
  const camp = (cm: number, name: string, enrolled: number, goal: number, prior: number) =>
    row({ session_cm_id: cm, session_name: name, enrolled, goal, max: goal + 4, prior, parts: [] })
  const STARTER = camp(1, 'Starter Camp', 50, 60, 46)
  const TWO = camp(2, 'Session 2', 68, 80, 77)
  const THREE = camp(3, 'Session 3', 74, 80, 70)
  const FOUR = camp(4, 'Session 4', 49, 64, 52)
  const FIVE = camp(5, 'Session 5', 58, 72, 55)
  const ROWS = [STARTER, TWO, THREE, FOUR, FIVE]
  const was = (name: string, prior: number) => ({ name, prior, folded: false })
  const LENGTHS: ApiTodayLengths = {
    rows: [
      {
        length: '1-week',
        session_cm_ids: [1],
        prior: 60,
        prior_sessions: [was('Starter Camp', 46), was('Session 2a', 14)],
      },
      {
        length: '2-week',
        session_cm_ids: [2, 3],
        prior: 118,
        prior_sessions: [was('Session 2', 63), was('Session 5', 55)],
      },
      { length: '2.5-week', session_cm_ids: [5], prior: null, prior_sessions: [] },
      {
        length: '3-week',
        session_cm_ids: [4],
        prior: 122,
        prior_sessions: [was('Session 3', 70), was('Session 4', 52)],
      },
    ],
  }
  const fillOf = (
    rows: readonly ApiTodaySessionRow[] = ROWS,
    lengths: ApiTodayLengths = LENGTHS
  ) => {
    const fill = lengthFill({ rows, lengths, year: 2027 })
    if (!fill) throw new Error('no table')
    return fill
  }

  it("adds up each length's sessions, and names them", () => {
    expect(
      fillOf().rows.map((r) => [r.name, r.sessions, r.enrolled, r.goal, r.max, r.prior])
    ).toEqual([
      ['1 week', 'Starter Camp', 50, 60, 64, 60],
      ['2 weeks', 'Session 2 · Session 3', 142, 160, 168, 118],
      ['2.5 weeks', 'Session 5', 58, 72, 76, null],
      ['3 weeks', 'Session 4', 49, 64, 68, 122],
    ])
    expect(fillOf().rows[1]?.priorSessions).toBe('Session 2 · Session 5')
  })

  it('its lengths add up to its total, and one line says how where a length has no match', () => {
    const { total, note } = fillOf()
    expect([total.enrolled, total.goal, total.compared, total.prior]).toEqual([299, 356, 299, 300])
    expect(note).toBe("\u221210, +24 and \u221273, plus 2.5 weeks' 58 with no match, make \u22121.")
  })

  it('says nothing more when every length has a match', () => {
    // A new session, one not offered and a camper in two linked ones are all in the lengths already
    const lengths = { rows: LENGTHS.rows.filter((r) => r.length !== '2.5-week') }
    const { total, note } = fillOf([STARTER, TWO, { ...THREE, prior: null }, FOUR], lengths)
    expect([total.compared, total.prior, note]).toEqual([241, 300, null])
  })

  it('a length this year does not run keeps its row, with last year in it', () => {
    const { rows, note } = fillOf([STARTER, TWO, THREE, FIVE], {
      rows: [...LENGTHS.rows.slice(0, 3), { ...LENGTHS.rows[3]!, session_cm_ids: [] }],
    })
    expect(rows[3]).toMatchObject({ name: '3 weeks', ran: false, sessions: '', prior: 122 })
    expect(note).toContain("less 3 weeks' 122 that 2027 doesn't run")
  })

  it('a length waiting on a goal or a Max names the session it waits on', () => {
    const { rows } = fillOf([STARTER, TWO, { ...THREE, goal: null, max: null }, FOUR, FIVE])
    expect(rows[1]).toMatchObject({
      goal: null,
      max: null,
      goalGap: 'goal not set yet for Session 3',
      maxGap: 'Max not set for Session 3',
    })
    // A length whose only session waits says it as Session fill does
    const none = fillOf([{ ...STARTER, goal: null, max: null }, TWO, THREE, FOUR, FIVE]).rows[0]
    expect(none).toMatchObject({ goalGap: 'goal not set yet', maxGap: 'Max not set' })
  })

  it('leaves out a quest and a teen program, from the rows and the total', () => {
    const { total } = fillOf([...ROWS, { ...QUEST, session_cm_id: 9 }])
    expect(total.enrolled).toBe(299)
  })

  it('says it counts camp only when the page lists a quest or a teen program, even with nobody in it', () => {
    expect(fillOf().campOnly).toBe(false)
    expect(fillOf([...ROWS, { ...QUEST, session_cm_id: 9, enrolled: 0 }]).campOnly).toBe(true)
  })

  it("counts a camp session of no length row in the total, as Session fill's does", () => {
    // CampMinder stopped returning it and nobody is in it, so no length ran it; its goal is still in Session fill's
    const closed = { ...camp(6, 'Session 6', 0, 40, 0), prior: null }
    const { total } = fillOf([...ROWS, closed])
    expect([total.enrolled, total.goal]).toEqual([299, 396])
  })

  it('keeps full names for two sessions that share a short one', () => {
    const rows = [
      { ...TWO, session_name: 'All-Gender Cabin-Session 2 (7th - 8th grades)' },
      { ...THREE, session_name: 'Session 2 (All-Gender Cabin)-7th & 8th grades' },
    ]
    const names = fillOf(rows, { rows: [LENGTHS.rows[1]!] }).rows[0]?.sessions
    expect(new Set(names?.split(' · ')).size).toBe(2)
  })

  it('is nothing with no lengths in the answer', () => {
    expect(lengthFill({ rows: ROWS, lengths: null, year: 2027 })).toBeNull()
  })

  it('has no sum to explain with no comparison', () => {
    const rows = ROWS.map((r) => ({ ...r, prior: null }))
    const lengths = {
      rows: LENGTHS.rows.map((r) => ({ ...r, prior: null, prior_sessions: [] })),
    }
    expect(fillOf(rows, lengths).note).toBeNull()
  })

  it('the same-day note says how a length compares', () => {
    const inputs = {
      basis: 'same_point',
      dayOffset: 40,
      priorYear: 2026,
      dash: false,
      fill: 'max',
      recent: false,
      recentWaitlist: false,
    } as const
    const words = (lengths: boolean) =>
      todayNotes({ ...inputs, lengths }).find((n) => n.key === 'same')?.text ?? ''
    expect(words(true)).toContain(
      'By program length sets every session of a length in 2027 beside every one in 2026, all-gender cabins with their session.'
    )
    expect(words(false)).not.toContain('By program length')
  })
})
