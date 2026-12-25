/**
 * Form intake B3 (owner 2026-12-08: "this is too much lingo. contemplate what the registrar actually needs to know to do his job
 * for each type of scenario"; then "lgtm" on B3). On the aid form, Sessions and What to do, in the registrar's words.
 * The six B3 rows are pinned to the mock's sentences; every other Needs a look reason has its own plain sentence.
 * Fictional households only (tests/CLAUDE.md).
 */
import { rowFixes } from './rowFixes'
import { describe, expect, it } from 'vitest'

import type { FormIntakeRowOut, FormResponseOut, IntakeSessionOut } from './intakeTypes'
import { became, intakeRow } from './intakeFixtures'
import { enrolledWords, sessionIndex } from './intakeModel'
import {
  freeChoices,
  OPEN_HOUSEHOLD,
  JARGON,
  REASON_TODO,
  onFormLines,
  responseTodo,
  sessionLines,
  todoParts,
  todoText,
} from './sessionsAndTodo'

const S2 = 2000102
const S3 = 2000103
const S4 = 2000104
const TASTE_1 = 2000105
const QUEST = 2000106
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
  {
    session_cm_id: QUEST,
    name: "River 'n' Ridge Quest",
    session_type: 'quest',
    program_key: 'summer',
  },
  { session_cm_id: TWR, name: 'Teen Winter Retreat', session_type: 'teen', program_key: 'summer' },
  { session_cm_id: FC3, name: 'Family Camp 3', session_type: 'family', program_key: 'family_camp' },
  { session_cm_id: FC6, name: 'Family Camp 6', session_type: 'family', program_key: 'family_camp' },
]
const names = sessionIndex(SESSIONS)
const programs = { summer: 'At Camp', family_camp: 'Family Camp' }
const PROGRAMS = { ...programs, bmitzvah: 'B*Mitzvah' }

const ruleMade = (over: Parameters<typeof became>[0]) =>
  became({
    origin: 'registration_ask',
    addition_id: 'add00000000001',
    reviewed: false,
    added_by: 'registration ask',
    ...over,
  })

// -- the six B3 rows ---------------------------------------------------------------------------------------------

const EMMA = intakeRow({
  key: '1:11',
  camper_name: 'Emma Garcia',
  answers: [
    { program_key: 'summer', option_text: 'Session 2', ask: 3000, named_session_cm_id: S2 },
  ],
  registration_ask: { amount: 290, on: null },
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

const MATEO = intakeRow({
  key: '2:21',
  camper_name: 'Mateo Chen',
  answers: [],
  registration_ask: { amount: 900, on: null },
  enrolled_session_cm_ids: [QUEST],
  became: [ruleMade({ request_id: 'r3', session_cm_id: QUEST, ask: 900 })],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed'],
})

const NOAH = intakeRow({
  key: '1:12',
  camper_name: 'Noah Garcia',
  answers: [],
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

const JOHNSON_FAMILY = intakeRow({
  key: '3:0',
  person_cm_id: 0,
  camper_name: '',
  household_label: 'The Johnson Family',
  answers: [
    {
      program_key: 'family_camp',
      option_text: 'Family Camp 3',
      ask: 1000,
      named_session_cm_id: FC3,
    },
  ],
  enrolled_session_cm_ids: [FC3, FC6],
  became: [
    became({ request_id: 'r4', program_key: 'family_camp', session_cm_id: FC3, ask: 1000 }),
    ruleMade({ request_id: 'r5', program_key: 'family_camp', session_cm_id: FC6, ask: 1200 }),
  ],
  family_asks: [{ session_cm_id: FC6, amounts: [1200, 1200] }],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed'],
})

const SAM_FAMILY = intakeRow({
  key: '4:0',
  person_cm_id: 0,
  camper_name: '',
  household_label: 'The Sam Family',
  answers: [
    {
      program_key: 'family_camp',
      option_text: 'Family Camp 3',
      ask: 1000,
      named_session_cm_id: FC3,
    },
  ],
  enrolled_session_cm_ids: [FC3, FC6],
  became: [became({ request_id: 'r6', program_key: 'family_camp', session_cm_id: FC3, ask: 1000 })],
  why_not: 'registration_ask_ambiguous',
  why_not_detail: 'family_asks_differ',
  gap_sessions: [{ session_cm_id: FC6, program_key: 'family_camp', campminder_amount: null }],
  family_asks: [{ session_cm_id: FC6, amounts: [1200, 800] }],
  can_add: true,
  needs_look: true,
  look_reasons: ['enrolled_no_request'],
})

const LIAM = intakeRow({
  key: '5:51',
  camper_name: 'Liam Lee',
  answers: [
    { program_key: 'summer', option_text: 'Session 3', ask: 2000, named_session_cm_id: S3 },
  ],
  registration_ask: { amount: 1800, on: null },
  enrolled_session_cm_ids: [S4],
  became: [
    became({ request_id: 'r7', session_cm_id: S3, ask: 2000, why: 'not_enrolled' }),
    ruleMade({ request_id: 'r8', session_cm_id: S4, ask: 1800 }),
  ],
  left_sessions: [{ session_cm_id: S3, status: 'cancelled', on: '2027-03-02' }],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed'],
})

const line = (row: FormIntakeRowOut) =>
  sessionLines(row, names).map(
    (l) =>
      `${l.mark} ${l.name} ${l.request}${l.amount === null ? '' : ` ${String(l.amount)}`}${l.note === null ? '' : ` (${l.note})`}`
  )

describe('On the aid form (B3)', () => {
  it('says the session and amount without a program prefix, and "Not on the form"', () => {
    expect(onFormLines(EMMA, names)).toEqual([{ text: 'Session 2 · $3,000', muted: false }])
    expect(onFormLines(MATEO, names)).toEqual([{ text: 'Not on the form', muted: true }])
    expect(onFormLines(JOHNSON_FAMILY, names)).toEqual([{ text: 'FC3 · $1,000', muted: false }])
  })

  it('a registration-only row says no aid form, and keeps the amount entered at registration', () => {
    const riley = intakeRow({
      key: '6:61',
      filed: false,
      registration_only: true,
      registration_ask: { amount: 2500, on: '2027-11-12' },
    })
    expect(onFormLines(riley, names)).toEqual([
      { text: 'No aid form', muted: true },
      { text: '$2,500 entered at registration (Nov 12)', muted: true },
    ])
    expect(onFormLines(intakeRow({ key: '7:71', filed: false }), names)).toEqual([
      { text: 'No aid form', muted: true },
    ])
  })

  // Per-camper filing (owner 2026-12-09: "each child needs their own form"). A sibling's form is not this camper's:
  // their amount is a signal on Registration ask only, shown the same way whatever else the household filed.
  it("a registration-only camper on a sibling's form keeps the amount entered at registration", () => {
    const noah = intakeRow({
      key: '1:12',
      filed: true,
      registration_only: true,
      registration_only_programs: ['summer', 'family_camp'],
      not_on_form_programs: ['summer'],
      registration_ask: { amount: 1500, on: '2027-11-12' },
    })
    expect(onFormLines(noah, names, PROGRAMS)).toEqual([
      { text: 'Not on the form', muted: true },
      { text: '$1,500 entered at registration (Nov 12)', muted: true },
    ])
  })

  it('says "Not on the form" per kind of program beside the answers the camper has', () => {
    const emma = intakeRow({
      key: '1:11',
      answers: EMMA.answers ?? [],
      not_on_form_programs: ['bmitzvah'],
    })
    expect(onFormLines(emma, names, PROGRAMS)).toEqual([
      { text: 'Session 2 · $3,000', muted: false },
      { text: 'Not on the form: B*Mitzvah', muted: true },
    ])
    const asked = intakeRow({
      key: '1:11',
      answers: EMMA.answers ?? [],
      not_on_form_programs: ['bmitzvah'],
      registration_only: true,
      registration_only_programs: ['bmitzvah'],
      registration_ask: { amount: 500, on: null },
    })
    expect(onFormLines(asked, names, PROGRAMS).map((l) => l.text)).toEqual([
      'Session 2 · $3,000',
      'Not on the form: B*Mitzvah',
      '$500 entered at registration',
    ])
    // A row whose own form covers every kind it is in says only its answers.
    expect(onFormLines(EMMA, names, PROGRAMS).map((l) => l.text)).toEqual(['Session 2 · $3,000'])
  })

  // Owner 2026-12-09 ("reword the family's form piece"): Family Camp is the family's, so a Family Camp camper whose
  // household filed it reads "On the family's form". A summer or B*Mitzvah kind no form of their own covers is still
  // "Not on the form"; Noah (a sibling's summer form, no Family Camp filing) keeps "Not on the form".
  it('a Family Camp camper whose household filed Family Camp is "On the family\'s form"', () => {
    const kid = intakeRow({
      key: '3:31',
      filed: true,
      answers: [],
      on_family_form: true,
      registration_ask: { amount: 1200, on: null },
      enrolled_session_cm_ids: [FC3],
    })
    expect(onFormLines(kid, names, PROGRAMS)).toEqual([
      { text: "On the family's form", muted: true },
    ])
    const alsoSummer = {
      ...kid,
      not_on_form_programs: ['summer'],
      enrolled_session_cm_ids: [FC3, TASTE_1],
    }
    expect(onFormLines(alsoSummer, names, PROGRAMS)).toEqual([
      { text: "On the family's form", muted: true },
      { text: 'Not on the form: At Camp', muted: true },
    ])
    const noah = intakeRow({
      key: '1:12',
      filed: true,
      answers: [],
      not_on_form_programs: ['summer'],
    })
    expect(onFormLines(noah, names, PROGRAMS)).toEqual([{ text: 'Not on the form', muted: true }])
  })

  it("names an adult aid form's weekend in its cell form, as before", () => {
    const adult = intakeRow({
      key: '11:1',
      answers: [
        {
          program_key: 'family_camp',
          option_text: 'Family Camp 6 adults',
          ask: 700,
          named_session_cm_id: FC6,
          form_source: 'google_form',
        },
      ],
    })
    expect(onFormLines(adult, names)).toEqual([{ text: 'Family Camp 6 · $700', muted: false }])
  })

  it('lists two answers on two lines', () => {
    const two = {
      ...EMMA,
      answers: [
        ...(EMMA.answers ?? []),
        {
          program_key: 'summer',
          option_text: 'Teen Winter Retreat',
          ask: 300,
          named_session_cm_id: TWR,
        },
      ],
    }
    expect(onFormLines(two, names).map((l) => l.text)).toEqual([
      'Session 2 · $3,000',
      'Teen Winter Retreat · $300',
    ])
  })
})

describe('Sessions (B3)', () => {
  it('draws the six rows as the mock does', () => {
    expect(line(EMMA)).toEqual(['enrolled S2 request', 'enrolled TWR request 290'])
    expect(line(MATEO)).toEqual(["enrolled River 'n' Ridge Quest request 900"])
    expect(line(NOAH)).toEqual(['enrolled Taste 1 none', 'enrolled FC3 none'])
    expect(line(JOHNSON_FAMILY)).toEqual(['enrolled FC3 request', 'enrolled FC6 request 1200'])
    expect(line(SAM_FAMILY)).toEqual(['enrolled FC3 request', 'enrolled FC6 none'])
    expect(line(LIAM)).toEqual(['left S3 request', 'enrolled S4 request 1800'])
  })

  it('shows a request status that is not active, and never says active', () => {
    const pending = {
      ...EMMA,
      became: [became({ session_cm_id: S2, status: 'duplicate_pending' })],
    }
    expect(line(pending)[0]).toBe('enrolled S2 request (duplicate pending)')
    const cancelled = { ...EMMA, became: [became({ session_cm_id: S2, status: 'cancelled' })] }
    expect(line(cancelled)[0]).toBe('enrolled S2 request (cancelled)')
    expect(line(EMMA).join(' ')).not.toMatch(/active/i)
  })

  it('a request whose session is unclear shows on each session it could be', () => {
    const olivia = intakeRow({
      key: '8:81',
      enrolled_session_cm_ids: [S2, S3],
      became: [
        became({ session_cm_id: 0, status: 'session_unclear', candidate_session_cm_ids: [S2, S3] }),
      ],
    })
    expect(line(olivia)).toEqual(['enrolled S2 unclear', 'enrolled S3 unclear'])
  })

  it('a withdrawn request is no request, and a waitlisted session with nothing on it is not listed', () => {
    const moved = {
      ...EMMA,
      became: [became({ session_cm_id: S2, status: 'withdrawn', why: 'answer_edited' })],
    }
    expect(line(moved)[0]).toBe('enrolled S2 none')
    expect(line(MATEO)).toHaveLength(1)
  })

  it("titles each line in whole words: the session's full name and where the camper stands", () => {
    const [s3, s4] = sessionLines(LIAM, names)
    expect(s3?.title).toBe(
      'Session 3: cancelled in CampMinder (Mar 2). A request is still open on it.'
    )
    expect(s4?.title).toBe(
      'Session 4: enrolled. A request, from the $1,800 entered at registration.'
    )
  })

  it('says "no fee yet", in amber, for a live request whose session has no fee (owner, round 5)', () => {
    const row = {
      ...MATEO,
      became: [ruleMade({ request_id: 'r3', session_cm_id: QUEST, ask: 900, price_missing: true })],
    }
    const [quest] = sessionLines(row, names)
    expect(quest?.note).toBe('no fee yet')
    expect(quest?.noteAmber).toBe(true)
    expect(quest?.title).toContain(
      ' No fee yet: the program has no rates or tuition entered for the season'
    )
  })
})

// Owner, question 128: an adult who signed up through a weekend's Adult Reg session reads "FC6 Adults", as they did
// before their registration was counted as the weekend's. The line itself stays on the weekend.
describe('an adult registered through Adult Reg', () => {
  const FC6_ADULTS = 2000306
  const withAdults = sessionIndex([
    ...SESSIONS,
    {
      session_cm_id: FC6_ADULTS,
      name: 'Adult Reg: Family Camp 6',
      session_type: 'family_adult',
      program_key: '',
    },
  ])
  const grace = intakeRow({
    key: '9:91',
    camper_name: 'Grace Okafor',
    enrolled_session_cm_ids: [FC6],
    adult_reg_session_cm_ids: { [FC6]: FC6_ADULTS },
    became: [became({ request_id: 'r9', session_cm_id: FC6, ask: 600 })],
  })

  it('says Adults on the line and its hover, on the weekend the request is on', () => {
    const [line, ...rest] = sessionLines(grace, withAdults)
    expect(rest).toEqual([])
    expect(line?.name).toBe('FC6 Adults')
    expect(line?.title).toBe('Adult Reg: Family Camp 6: enrolled. A request.')
    expect([line?.session_cm_id, line?.request, line?.requestId]).toEqual([FC6, 'request', 'r9'])
  })

  it('says it on a weekend they left too, and not for someone on the weekend itself', () => {
    const left = intakeRow({
      ...grace,
      enrolled_session_cm_ids: [],
      left_sessions: [
        { session_cm_id: FC6, status: 'cancelled', request_id: 'r9', campminder_cancelled: true },
      ],
    })
    expect(sessionLines(left, withAdults).map((l) => l.name)).toEqual(['FC6 Adults'])
    const { adult_reg_session_cm_ids: _, ...weekend } = grace
    expect(sessionLines(weekend, withAdults).map((l) => l.name)).toEqual(['FC6'])
  })

  it('says it in Find a Camper', () => {
    expect(enrolledWords(grace, withAdults)).toEqual({
      text: 'FC6 Adults',
      title: 'Adult Reg: Family Camp 6',
    })
  })
})

describe("What to do (B3): the six rows, in the mock's words", () => {
  it.each([
    [
      'Emma',
      EMMA,
      'New TWR request from the $290 entered at registration. The family has since changed that to $600 (Oct 5). Update the request if needed.',
    ],
    ['Mateo', MATEO, 'New request from the $900 entered at registration. Check it.'],
    [
      'Noah',
      NOAH,
      "The family entered $1,500 at registration, but Noah is in Taste 1 and FC3, so we can't tell which it's for. Add the request to the right one.",
    ],
    [
      'Johnson',
      JOHNSON_FAMILY,
      'New FC6 request: both kids entered $1,200 at registration. Check it.',
    ],
    [
      'Sam',
      SAM_FAMILY,
      'The kids entered different amounts for FC6 at registration ($1,200 and $800). Add one request with the right amount.',
    ],
    [
      'Liam',
      LIAM,
      'Liam cancelled S3 (Mar 2) but its request is still open: cancel it. S4 has its own new request, from the $1,800 entered at registration.',
    ],
  ])('%s', (_who, row, words) => {
    expect(todoText(row, names, programs)).toBe(words)
  })

  it('bolds the amounts staff act on, as the mock does', () => {
    const bold = (row: FormIntakeRowOut) =>
      todoParts(row, names, programs)
        .filter((p) => typeof p !== 'string')
        .map((p) => (typeof p === 'string' ? p : 'bold' in p ? p.bold : ''))
    expect(bold(EMMA)).toEqual(['$600'])
    expect(bold(NOAH)).toEqual(['$1,500'])
    expect(bold(SAM_FAMILY)).toEqual(['$1,200', '$800'])
  })

  it('a new request on the session the camper left is not called "its own new request"', () => {
    const row = intakeRow({
      key: '5:52',
      camper_name: 'Liam Lee',
      answers: [],
      enrolled_session_cm_ids: [],
      became: [ruleMade({ request_id: 'r9', session_cm_id: TWR, ask: 585 })],
      left_sessions: [{ session_cm_id: TWR, status: 'cancelled', on: '2027-11-02' }],
      needs_look: true,
      look_reasons: ['registration_ask_unreviewed'],
    })
    expect(todoText(row, names, programs)).toBe(
      'Liam cancelled TWR (Nov 2) but its request is still open: cancel it.'
    )
  })

  it("names every session the amount could be for, though a Family Camp weekend's gap sits on the household row", () => {
    // The API's shape on the preview: Noah's FC3 gap is the household's, so his row's gaps list Taste 1 alone.
    const row = {
      ...NOAH,
      gap_sessions: [{ session_cm_id: TASTE_1, program_key: 'summer', campminder_amount: null }],
    }
    expect(todoText(row, names, programs)).toMatch(
      /Noah is in (Taste 1 and FC3|FC3 and Taste 1), so/
    )
  })
})

describe('What to do: every other reason in plain words', () => {
  const look = (over: Partial<FormIntakeRowOut>) =>
    intakeRow({ key: '9:91', camper_name: 'Riley Sam', needs_look: true, ...over })

  it('a reviewed request whose amount changed since', () => {
    const row = look({
      enrolled_session_cm_ids: [TWR],
      became: [
        ruleMade({
          session_cm_id: TWR,
          ask: 290,
          reviewed: true,
          ask_changed: { amount: 600, changed_on: '2027-10-05', made_at: 290, reviewed: false },
        }),
      ],
      look_reasons: ['registration_ask_changed'],
    })
    expect(todoText(row, names, programs)).toBe(
      'The family changed the amount entered at registration to $600 (Oct 5). This request is $290: update it if needed.'
    )
  })

  it('CampMinder aid with no request behind it', () => {
    const row = look({
      enrolled_session_cm_ids: [S4],
      gap_sessions: [{ session_cm_id: S4, program_key: 'summer', campminder_amount: 500 }],
      campminder_aid: [
        { session_cm_id: S4, amount: 500, posted_on: '2027-03-09', on_request: false },
      ],
      why_not: 'enrolled_no_request',
      look_reasons: ['campminder_aid', 'enrolled_no_request'],
    })
    expect(todoText(row, names, programs)).toBe(
      'CampMinder shows $500 of aid on S4 with no request behind it. Add a request for S4 so it counts.'
    )
  })

  it('CampMinder aid on a session the dashboard cannot tell', () => {
    const row = look({
      campminder_aid: [{ session_cm_id: 0, amount: 500, posted_on: null, on_request: false }],
      look_reasons: ['campminder_aid'],
    })
    expect(todoText(row, names, programs)).toBe(
      'CampMinder shows $500 of aid with no request behind it, on no session we can tell. Add a request for the right session so it counts.'
    )
  })

  it('an enrolled session the form does not list', () => {
    const row = look({
      enrolled_session_cm_ids: [S4],
      gap_sessions: [{ session_cm_id: S4, program_key: 'summer', campminder_amount: null }],
      why_not: 'enrolled_no_request',
      look_reasons: ['enrolled_no_request'],
    })
    expect(todoText(row, names, programs)).toBe(
      "Riley is in S4, but the aid form doesn't list it. Add a request if the family wants aid for it."
    )
    const asked = { ...row, registration_ask: { amount: 700, on: null } }
    expect(todoText(asked, names, programs)).toBe(
      "Riley is in S4, but the aid form doesn't list it. The family entered $700 at registration. Add a request if the family wants aid for it."
    )
  })

  it("names only the gaps that need a look: one no form of the camper's own covers is left out (owner 12-09)", () => {
    const row = look({
      enrolled_session_cm_ids: [S3, S4],
      gap_sessions: [
        { session_cm_id: S3, program_key: 'bmitzvah', campminder_amount: null, needs_look: false },
        { session_cm_id: S4, program_key: 'summer', campminder_amount: null },
      ],
      why_not: 'enrolled_no_request',
      look_reasons: ['enrolled_no_request'],
    })
    expect(todoText(row, names, programs)).toBe(
      "Riley is in S4, but the aid form doesn't list it. Add a request if the family wants aid for it."
    )
  })

  it('a session someone marked reviewed (owner 2026-12-08, gap rows) leaves the sentence and reads "reviewed"', () => {
    const row = look({
      enrolled_session_cm_ids: [S3, S4],
      gap_sessions: [
        { session_cm_id: S3, program_key: 'summer', campminder_amount: null, reviewed: true },
        { session_cm_id: S4, program_key: 'summer', campminder_amount: null },
      ],
      why_not: 'enrolled_no_request',
      look_reasons: ['enrolled_no_request'],
    })
    expect(todoText(row, names, programs)).toBe(
      "Riley is in S4, but the aid form doesn't list it. Add a request if the family wants aid for it."
    )
    const lines = sessionLines(row, names)
    expect(lines.find((l) => l.session_cm_id === S3)).toMatchObject({
      request: 'none',
      note: 'reviewed',
    })
    expect(lines.find((l) => l.session_cm_id === S4)).toMatchObject({ request: 'none', note: null })
  })

  it('an amount entered before the camper signed up, or at no registration of the session', () => {
    const row = look({
      registration_ask: { amount: 700, on: null },
      enrolled_session_cm_ids: [S4],
      gap_sessions: [{ session_cm_id: S4, program_key: 'summer', campminder_amount: null }],
      why_not: 'registration_ask_unattributed',
      why_not_detail: 'ask_predates_registration',
      look_reasons: ['enrolled_no_request'],
    })
    expect(todoText(row, names, programs)).toBe(
      'The family entered $700 at registration before Riley signed up for S4, so it was for another session. Add a request if they want aid for S4 too.'
    )
    expect(todoText({ ...row, why_not_detail: null }, names, programs)).toBe(
      "The family entered $700 at registration, but not when Riley signed up for S4, so we can't tell it's for S4. Add a request if it is."
    )
  })

  it('a request whose session is unclear', () => {
    const row = look({
      enrolled_session_cm_ids: [S2, S3],
      became: [
        became({ session_cm_id: 0, status: 'session_unclear', candidate_session_cm_ids: [S2, S3] }),
      ],
      look_reasons: ['session_unclear'],
    })
    expect(todoText(row, names, programs)).toBe(
      // B4 (owner 2026-12-08): Settle Session… opens on the row now, so the sentence no longer sends staff away.
      "The aid form doesn't say which session, and Riley is in S2 and S3. Pick the right one."
    )
  })

  it('an adult aid form that names a weekend they are not in never reads as naming none', () => {
    const row = look({
      enrolled_session_cm_ids: [S2, S3],
      answers: [
        {
          program_key: 'summer',
          option_text: 'Session 4',
          ask: 350,
          named_session_cm_id: S4,
          form_source: 'google_form',
        },
      ],
      became: [
        became({
          session_cm_id: 0,
          status: 'session_unclear',
          candidate_session_cm_ids: [S2, S3],
          form_source: 'google_form',
        }),
      ],
      look_reasons: ['session_unclear'],
    })
    expect(todoText(row, names, programs)).toBe(
      'The aid form asks for S4, but Riley is in S2 and S3. Pick the right one.'
    )
    // Two forms, each naming a weekend they are not in.
    const two = [
      ...row.answers!,
      { ...row.answers![0]!, option_text: 'TWR', named_session_cm_id: TWR },
    ]
    expect(todoText({ ...row, answers: two }, names, programs)).toContain(
      'but Riley is in S2 and S3. Pick the right one.'
    )
    expect(todoText({ ...row, answers: two }, names, programs)).toMatch(
      /^The aid form asks for S4 and TWR, but/
    )
  })

  it('an adult aid form is said to name no session only when it names none', () => {
    const answer = (named: number) => ({
      program_key: 'summer',
      option_text: 'as typed',
      ask: 350,
      named_session_cm_id: named,
      form_source: 'google_form' as const,
    })
    const waiting = (named: readonly number[], could: number[]) =>
      todoText(
        look({
          enrolled_session_cm_ids: could,
          answers: named.map(answer),
          became: [
            became({
              session_cm_id: 0,
              status: 'session_unclear',
              candidate_session_cm_ids: could,
              form_source: 'google_form',
            }),
          ],
          look_reasons: ['session_unclear'],
        }),
        names,
        programs
      )
    // Decided on another weekend, and now in the one the form asked for: staff confirm it.
    expect(waiting([S3], [S3])).toBe(
      'The aid form asks for S3, and Riley is in S3. Confirm the session.'
    )
    expect(waiting([S3], [S2, S3])).toBe(
      'The aid form asks for S3, and Riley is in S2 and S3. Confirm the session.'
    )
    expect(waiting([S3, S4], [S3])).toBe(
      'The aid form asks for S3 and S4, and Riley is in S3. Confirm the session.'
    )
    expect(waiting([0], [S2, S3])).toBe(
      "The aid form doesn't say which session, and Riley is in S2 and S3. Pick the right one."
    )
    // The form it was decided on is no longer theirs, so there is no form to speak for.
    expect(waiting([], [S3])).toBe('Riley is in S3. Confirm the session.')
    expect(waiting([], [S2, S3])).toBe('Riley is in S2 and S3. Pick the right one.')
  })

  it("never sends staff to settle on a session the adult's other request already holds", () => {
    // Decided on S4, then the adult moved to S3 and sent a form for it: S3 has that form's own request.
    const answer = (named: number) => ({
      program_key: 'summer',
      option_text: 'as typed',
      ask: 350,
      named_session_cm_id: named,
      form_source: 'google_form' as const,
    })
    const lost = became({
      request_id: 'lost',
      session_cm_id: 0,
      status: 'session_unclear',
      candidate_session_cm_ids: [S3],
      form_source: 'google_form',
    })
    const row = look({
      enrolled_session_cm_ids: [S3],
      answers: [answer(S4), answer(S3)],
      became: [
        lost,
        became({
          request_id: 'other',
          session_cm_id: S3,
          status: 'active',
          form_source: 'google_form',
        }),
      ],
      look_reasons: ['session_unclear'],
    })
    expect(todoText(row, names, programs)).toBe(
      'The aid form asks for S4, but Riley is in S3, which already has a request. Decide which one stands.'
    )
    expect(todoParts(row, names, programs)).toContainEqual({ household: OPEN_HOUSEHOLD })
    expect(rowFixes(row, names)).toEqual([])
    // A cancelled request still holds its session on the server, and a form that names no weekend changes nothing.
    const cancelled = {
      ...row,
      became: [lost, { ...row.became![1]!, status: 'cancelled' as const }],
    }
    expect(rowFixes(cancelled, names)).toEqual([])
    expect(todoText(cancelled, names, programs)).toBe(
      'The aid form asks for S4, but Riley is in S3, which already has a cancelled request. Decide which one stands.'
    )
    // One cancelled before it had a session holds none, so a form that names none still says so.
    const never = {
      ...row,
      answers: [answer(0)],
      became: [lost, { ...row.became![1]!, session_cm_id: 0, status: 'cancelled' as const }],
    }
    expect(todoText(never, names, programs)).toBe(
      "The aid form doesn't say which session, and Riley is in S3. Pick the right one."
    )
    const unnamed = { ...row, answers: [answer(0), answer(S3)] }
    expect(todoText(unnamed, names, programs)).toBe(
      'Riley is in S3, which already has a request. Decide which one stands.'
    )
    // With another choice free, there is still a session to settle.
    const two = {
      ...row,
      became: [{ ...lost, candidate_session_cm_ids: [S2, S3] }, row.became![1]!],
    }
    expect(todoText(two, names, programs)).toBe(
      'The aid form asks for S4, but Riley is in S2. Pick the right one.'
    )
    expect(freeChoices(two, two.became[0]!)).toEqual([S2])
    expect(rowFixes(two, names).map((f) => f.kind)).toEqual(['session'])
  })

  it('the adult aid form: sent again, deleted in Google, unlinked, and a weekend choice that matches none', () => {
    const changed = look({ look_reasons: ['form_changed_after_decision'] })
    expect(todoText(changed, names, programs)).toBe(
      'The family sent the adult aid form again after the decision, with different answers. The request still uses the first one. Compare them, update the request if needed, then Mark Reviewed.'
    )
    // Flagged before a decision too (GF-4), when the opened row says there is none yet.
    expect(todoText(look({ look_reasons: ['form_response_deleted'] }), names, programs)).toBe(
      'The adult aid form that made this request was deleted in Google. The request still uses it. Check with the family, then Mark Reviewed.'
    )
    expect(todoText(look({ look_reasons: ['form_response_unlinked'] }), names, programs)).toBe(
      'The adult aid form this request was decided on is no longer linked to Riley: it was ignored, or linked to someone else. The request still uses it. Check it, then Mark Reviewed.'
    )
    expect(todoText(look({ look_reasons: ['form_choice_unclear'] }), names, programs)).toBe(
      "The adult aid form's weekend choice doesn't match one weekend. Find out which weekend they mean, then add the request for it."
    )
  })

  it('a row with nothing to do says nothing', () => {
    expect(todoParts(intakeRow({ key: '10:1' }), names, programs)).toEqual([])
  })

  it('a closed season says nothing', () => {
    expect(todoParts(LIAM, names, programs, true)).toEqual([])
  })

  it('has a sentence for every Needs a look reason, and none uses the old lingo', () => {
    for (const [reason, words] of Object.entries(REASON_TODO)) {
      expect(words, reason).not.toBe('')
      for (const jargon of JARGON) expect(words.toLowerCase(), reason).not.toContain(jargon)
    }
    for (const row of [EMMA, MATEO, NOAH, JOHNSON_FAMILY, SAM_FAMILY, LIAM]) {
      const text = todoText(row, names, programs).toLowerCase()
      for (const jargon of JARGON) expect(text).not.toContain(jargon)
    }
  })
})

describe('B4 (owner 2026-12-08): left sessions, CampMinder cancellations, the current ask, family requests', () => {
  const LIAM_B4 = intakeRow({
    key: '5:53',
    household_cm_id: 5,
    camper_name: 'Liam Lee',
    answers: [
      { program_key: 'summer', option_text: 'Session 3', ask: 2000, named_session_cm_id: S3 },
    ],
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

  it("a session the camper is no longer registered for, and one CampMinder cancelled: the mock's two sentences", () => {
    expect(todoText(LIAM_B4, names, programs)).toBe(
      'Liam is no longer registered for S3, but its request is still open: cancel it. Liam cancelled TWR in CampMinder (Nov 2), so its request counts as cancelled. Give the reason.'
    )
  })

  it('the CampMinder sentence ends with an Open household link, which the text (CSV, search) leaves out', () => {
    const parts = todoParts(LIAM_B4, names, programs)
    expect(parts[parts.length - 1]).toEqual({ household: 'Open household ›' })
    expect(parts.filter((p) => typeof p !== 'string' && 'household' in p)).toHaveLength(1)
  })

  it('a withdrawal CampMinder recorded reads "withdrew from"', () => {
    const row = {
      ...LIAM_B4,
      left_sessions: [
        {
          session_cm_id: TWR,
          status: 'withdrawn' as const,
          on: '2027-11-02',
          request_id: 'r10',
          campminder_cancelled: true,
        },
      ],
      look_reasons: ['cancelled_no_reason' as const],
    }
    expect(todoText(row, names, programs)).toBe(
      'Liam withdrew from TWR in CampMinder (Nov 2), so its request counts as cancelled. Give the reason.'
    )
  })

  it('Sessions: the request CampMinder cancelled reads "cancelled", the one left open still reads "request"', () => {
    expect(line(LIAM_B4)).toEqual(['left S3 request', 'left TWR cancelled'])
    const twr = sessionLines(LIAM_B4, names)[1]
    expect(twr?.title).toBe(
      'Teen Winter Retreat: cancelled in CampMinder (Nov 2). Its request counts as cancelled; it needs a reason.'
    )
  })

  it("ruling 7: an already-reviewed change names the request's current amount, a correction included", () => {
    const row = intakeRow({
      key: '9:92',
      camper_name: 'Riley Sam',
      needs_look: true,
      enrolled_session_cm_ids: [TWR],
      became: [
        ruleMade({
          session_cm_id: TWR,
          ask: 290,
          reviewed: true,
          ask_changed: {
            amount: 600,
            changed_on: '2027-10-05',
            made_at: 290,
            reviewed: false,
            request_ask: 450,
          },
        }),
      ],
      look_reasons: ['registration_ask_changed'],
    })
    expect(todoText(row, names, programs)).toBe(
      'The family changed the amount entered at registration to $600 (Oct 5). This request is $450: update it if needed.'
    )
  })

  it('ruling 6: a camper\'s Family Camp weekend the family\'s request is on reads "family request", not "no request"', () => {
    const samuel = intakeRow({
      key: '3:31',
      household_cm_id: 3,
      camper_name: 'Samuel Johnson',
      enrolled_session_cm_ids: [FC3, FC6],
      became: [became({ request_id: 'r11', program_key: 'family_camp', session_cm_id: FC3 })],
      family_request_session_cm_ids: [FC6],
    })
    expect(line(samuel)).toEqual(['enrolled FC3 request', 'enrolled FC6 family'])
    expect(sessionLines(samuel, names)[1]?.title).toBe(
      "Family Camp 6: enrolled. The family's request is on it."
    )
    expect(todoText(samuel, names, programs)).toBe('')
  })

  it('has a sentence for the two new reasons', () => {
    expect(REASON_TODO['request_left_session']).toBe(
      '<Camper> is no longer registered for S3, but its request is still open: cancel it.'
    )
    expect(REASON_TODO['cancelled_no_reason']).toBe(
      '<Camper> cancelled TWR in CampMinder (Nov 2), so its request counts as cancelled. Give the reason. Open household ›'
    )
  })
})

describe('the amount a Sessions line shows (B4 mock: "After Save, Emma\'s TWR line reads request $600")', () => {
  it('shows a request made from registration at its amount now, once Update Amount moved it', () => {
    const updated = {
      ...EMMA,
      became: [
        EMMA.became![0]!,
        (({ ask_changed: _gone, ...rest }) => ({ ...rest, reviewed: true, current_ask: 600 }))(
          EMMA.became![1]!
        ),
      ],
      look_reasons: [],
      needs_look: false,
    }
    expect(line(updated)).toContain('enrolled TWR request 600')
  })

  it('keeps the amount it was made from when nobody changed it', () => {
    const made = { ...EMMA, became: [EMMA.became![0]!, { ...EMMA.became![1]!, current_ask: 290 }] }
    expect(line(made)).toContain('enrolled TWR request 290')
  })
})

describe('What to do for an adult aid form response no person holds', () => {
  const response = (over: Partial<FormResponseOut>): FormResponseOut => ({
    id: 'x',
    response_id: 'resp1',
    match_status: 'unmatched',
    form_status: 'live',
    candidates: [],
    ...over,
  })

  it('a weekend that could not be read asks for the weekend, not for a registration', () => {
    expect(
      responseTodo(
        response({
          match_status: 'unmatched',
          weekend_session_cm_id: 0,
          program_choice: 'Fall Family Weekend',
          candidates: [],
        }),
        names
      )
    ).toBe(
      "This adult aid form's weekend couldn't be read, so it was not matched. Link it to the right person or Ignore it."
    )
  })

  it('a form that names no program asks to be ignored, never linked', () => {
    expect(
      responseTodo(
        response({
          match_status: 'unmatched',
          weekend_session_cm_id: 0,
          program_choice: '',
          program_key: '',
          candidates: [],
        }),
        names
      )
    ).toBe(
      "This adult aid form names no Family Camp or adult weekend, so it can't be linked. Ignore it, and ask them to send it again if they want aid."
    )
  })

  it('says to Link or Ignore, in words', () => {
    expect(responseTodo(response({ match_status: 'not_registered' }), names)).toBe(
      'No one registered matches this adult aid form yet. The dashboard checks every hour: Link it if you know who it is, or Ignore it.'
    )
    expect(
      responseTodo(
        response({
          match_status: 'suggested',
          candidates: [{ person_cm_id: 1, household_cm_id: 2, camper_name: 'Dana Lee' }],
        }),
        names
      )
    ).toBe(
      'This adult aid form may be from Dana Lee. Check the evidence, then Link it to the right person or Ignore it.'
    )
    expect(responseTodo(response({ match_status: 'ignored' }), names)).toBe('')
  })
})
