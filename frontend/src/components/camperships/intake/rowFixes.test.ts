/**
 * Form intake B4 (owner 2026-12-08: "i agree with the eight recs, yes"): every row's main button is the fix itself,
 * opened in place, and each session is clickable, opening the same fix for that session. Tinted chips are a fix;
 * plain ones just open the request. Fictional households only (tests/CLAUDE.md).
 */
import { describe, expect, it } from 'vitest'

import type { FormIntakeRowOut, IntakeSessionOut } from './intakeTypes'
import { became, intakeRow } from './intakeFixtures'
import { sessionIndex } from './intakeModel'
import { chipFix, rowFixes } from './rowFixes'
import { sessionLines } from './sessionsAndTodo'

const S2 = 2000102
const S3 = 2000103
const S4 = 2000104
const TASTE_1 = 2000105
const TWR = 2000108
const FC3 = 2000203
const FC6 = 2000206

const SESSIONS: IntakeSessionOut[] = [
  { session_cm_id: S2, name: 'Session 2', session_type: 'main', program_key: 'summer' },
  { session_cm_id: S3, name: 'Session 3', session_type: 'main', program_key: 'summer' },
  { session_cm_id: S4, name: 'Session 4', session_type: 'main', program_key: 'summer' },
  {
    session_cm_id: TASTE_1,
    name: 'Taste of Camp 1',
    session_type: 'embedded',
    program_key: 'summer',
  },
  { session_cm_id: TWR, name: 'Teen Winter Retreat', session_type: 'teen', program_key: 'summer' },
  { session_cm_id: FC3, name: 'Family Camp 3', session_type: 'family', program_key: 'family_camp' },
  { session_cm_id: FC6, name: 'Family Camp 6', session_type: 'family', program_key: 'family_camp' },
]
const names = sessionIndex(SESSIONS)

const ruleMade = (over: Parameters<typeof became>[0]) =>
  became({
    origin: 'registration_ask',
    addition_id: 'add00000000001',
    reviewed: false,
    added_by: 'registration ask',
    ...over,
  })

const MATEO = intakeRow({
  key: '2:21',
  camper_name: 'Mateo Chen',
  enrolled_session_cm_ids: [TWR],
  became: [ruleMade({ request_id: 'r3', session_cm_id: TWR, ask: 900 })],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed'],
})

const EMMA = intakeRow({
  key: '1:11',
  camper_name: 'Emma Garcia',
  enrolled_session_cm_ids: [S2, TWR],
  became: [
    became({ request_id: 'r1', session_cm_id: S2, ask: 3000 }),
    ruleMade({
      request_id: 'r2',
      session_cm_id: TWR,
      ask: 290,
      ask_changed: { amount: 600, changed_on: '2027-10-05', made_at: 290, reviewed: false },
    }),
  ],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed', 'registration_ask_changed'],
})

const OLIVIA = intakeRow({
  key: '2:22',
  camper_name: 'Olivia Chen',
  enrolled_session_cm_ids: [S2, TWR],
  became: [became({ request_id: 'r12', session_cm_id: S2 })],
  why_not: 'enrolled_no_request',
  gap_sessions: [{ session_cm_id: TWR, program_key: 'summer', campminder_amount: null }],
  can_add: true,
  needs_look: true,
  look_reasons: ['enrolled_no_request'],
})

const NOAH = intakeRow({
  key: '1:12',
  camper_name: 'Noah Garcia',
  registration_ask: { amount: 1500, on: null },
  enrolled_session_cm_ids: [TASTE_1, FC3],
  why_not: 'registration_ask_ambiguous',
  gap_sessions: [
    { session_cm_id: TASTE_1, program_key: 'summer', campminder_amount: null },
    { session_cm_id: FC3, program_key: 'family_camp', campminder_amount: null },
  ],
  can_add: true,
  needs_look: true,
  look_reasons: ['enrolled_no_request'],
})

const LIAM = intakeRow({
  key: '5:53',
  camper_name: 'Liam Lee',
  enrolled_session_cm_ids: [],
  became: [
    became({ request_id: 'r7', session_cm_id: S3, ask: 2000 }),
    became({ request_id: 'r10', session_cm_id: TWR, ask: 585 }),
  ],
  left_sessions: [
    { session_cm_id: S3, status: 'not_registered', on: null, request_id: 'r7' },
    {
      session_cm_id: TWR,
      status: 'cancelled',
      on: '2027-11-02',
      request_id: 'r10',
      campminder_cancelled: true,
    },
  ],
  needs_look: true,
  look_reasons: ['request_left_session', 'cancelled_no_reason'],
})

const RILEY = intakeRow({
  key: '4:41',
  camper_name: 'Riley Sam',
  enrolled_session_cm_ids: [S2, S3],
  became: [
    became({
      request_id: 'r13',
      session_cm_id: 0,
      status: 'session_unclear',
      candidate_session_cm_ids: [S2, S3],
    }),
  ],
  needs_look: true,
  look_reasons: ['session_unclear'],
})

const SAMUEL = intakeRow({
  key: '3:31',
  camper_name: 'Samuel Johnson',
  enrolled_session_cm_ids: [FC3, FC6],
  became: [became({ request_id: 'r11', program_key: 'family_camp', session_cm_id: FC3 })],
  family_request_session_cm_ids: [FC6],
})

const fixes = (row: FormIntakeRowOut) =>
  rowFixes(row, names).map((f) =>
    [f.tag, f.label, f.requestId, f.sessionCmId].filter((x) => x !== undefined && x !== '')
  )

describe("rowFixes: the row's main buttons (the B4 CTA table)", () => {
  it('a new request from registration: Check Request…', () => {
    expect(fixes(MATEO)).toEqual([['Check Request…', 'r3', TWR]])
  })

  it('an amount the family changed since: Update Amount…', () => {
    expect(fixes(EMMA)).toEqual([['Update Amount…', 'r2', TWR]])
    const reviewed = {
      ...EMMA,
      became: [EMMA.became![0]!, { ...EMMA.became![1]!, reviewed: true }],
      look_reasons: ['registration_ask_changed' as const],
    }
    expect(fixes(reviewed)).toEqual([['Update Amount…', 'r2', TWR]])
  })

  it('an enrolled session with no request, or an amount we cannot place: Add a Request…', () => {
    expect(fixes(OLIVIA)).toEqual([['Add a Request…', null]])
    expect(fixes(NOAH)).toEqual([['Add a Request…', null]])
  })

  it('two left sessions: Cancel Request… and Give a Reason…, each tagged with its session', () => {
    expect(fixes(LIAM)).toEqual([
      ['S3', 'Cancel Request…', 'r7', S3],
      ['TWR', 'Give a Reason…', 'r10', TWR],
    ])
  })

  it('one left session is not tagged', () => {
    expect(fixes({ ...LIAM, left_sessions: [LIAM.left_sessions![0]!] })).toEqual([
      ['Cancel Request…', 'r7', S3],
    ])
  })

  it('a request whose session is unclear: Settle Session…', () => {
    expect(fixes(RILEY)).toEqual([['Settle Session…', 'r13', null]])
  })

  it('a row with nothing to do has no fix', () => {
    expect(fixes(SAMUEL)).toEqual([])
    expect(
      fixes({
        ...MATEO,
        look_reasons: [],
        needs_look: false,
        became: [{ ...MATEO.became![0]!, reviewed: true }],
      })
    ).toEqual([])
  })
})

describe('chipFix: what a session chip opens, and its tint', () => {
  const chips = (row: FormIntakeRowOut) =>
    sessionLines(row, names).map((l) => {
      const c = chipFix(row, l, names)
      return c === null ? null : [c.tint, c.fix.kind, c.fix.requestId, c.fix.sessionCmId]
    })

  it('a request to check is forest; a plain request just opens it', () => {
    expect(chips(EMMA)).toEqual([
      [null, 'view', 'r1', S2],
      ['ok', 'update', 'r2', TWR],
    ])
    expect(chips(MATEO)).toEqual([['ok', 'check', 'r3', TWR]])
  })

  it("a gap no form of the camper's own covers needs no look: a plain chip, still Add a Request… (owner 12-09)", () => {
    const row = {
      ...NOAH,
      gap_sessions: [
        { session_cm_id: TASTE_1, program_key: 'summer', campminder_amount: null },
        {
          session_cm_id: FC3,
          program_key: 'family_camp',
          campminder_amount: null,
          needs_look: false,
        },
      ],
    }
    expect(chips(row)).toEqual([
      ['amber', 'add', '', TASTE_1],
      [null, 'add', '', FC3],
    ])
  })

  it('a session with no request opens Add a Request… for that session, in amber', () => {
    expect(chips(OLIVIA)).toEqual([
      [null, 'view', 'r12', S2],
      ['amber', 'add', '', TWR],
    ])
    expect(chips(NOAH)).toEqual([
      ['amber', 'add', '', TASTE_1],
      ['amber', 'add', '', FC3],
    ])
  })

  it('a session someone marked reviewed is a plain chip that still opens Add a Request… (owner 2026-12-08)', () => {
    const reviewed = intakeRow({
      ...OLIVIA,
      gap_sessions: [
        { session_cm_id: TWR, program_key: 'summer', campminder_amount: null, reviewed: true },
      ],
      needs_look: false,
      look_reasons: [],
    })
    expect(chips(reviewed)).toEqual([
      [null, 'view', 'r12', S2],
      [null, 'add', '', TWR],
    ])
  })

  it('a left session and a CampMinder-cancelled one are stone', () => {
    expect(chips(LIAM)).toEqual([
      ['stone', 'cancel', 'r7', S3],
      ['stone', 'reason', 'r10', TWR],
    ])
  })

  it('a session that could be the unclear request settles it, in amber', () => {
    expect(chips(RILEY)).toEqual([
      ['amber', 'session', 'r13', S2],
      ['amber', 'session', 'r13', S3],
    ])
  })

  it("a weekend the family's request is on is not clickable on the camper row", () => {
    expect(chips(SAMUEL)).toEqual([[null, 'view', 'r11', FC3], null])
  })
})
