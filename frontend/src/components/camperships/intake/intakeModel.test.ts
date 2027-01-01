import { describe, expect, it } from 'vitest'

import {
  CHEN_HH,
  EMMA,
  LIAM,
  LUCAS,
  MATEO,
  OKAFOR_HH,
  OLIVIA,
  RILEY,
  ROWS_2027,
  S2,
  S3,
  SESSIONS,
  THEO,
  TLI,
  TWR,
  WFC,
  FC2,
  aidOnNoRequestRead,
  became,
} from './intakeFixtures'
import { ADULT_SESSIONS, FC4 } from './adultFormFixtures'
import {
  addBody,
  addEffects,
  addProblem,
  addedStatus,
  askSource,
  amberAid,
  askedTitle,
  becameSession,
  INTAKE_WORDS,
  enrolledWords,
  footerWords,
  inSegment,
  originOf,
  originReason,
  readSegment,
  defaultSegment,
  removeBlock,
  round1Of,
  segmentCounts,
  cellName,
  sessionIndex,
  shortName,
  tinyName,
  askFor,
  sessionOptions,
  startDraft,
  targetFromLine,
  targetFromRow,
  whyWords,
  linesInPool,
  formEvidence,
  noAidFormWords,
  SEGMENTS,
} from './intakeModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const names = sessionIndex(SESSIONS, 2027)
const programs = { summer: 'At Camp', twr: 'Teen Programs', tbm: 'TBM', family_camp: 'Family Camp' }

describe('segments (owner Q3-A: the server decides Needs a look)', () => {
  it('reads ?show=, Needs a look when absent or unknown', () => {
    expect(readSegment(null)).toBe('look')
    expect(readSegment('reg')).toBe('reg')
    expect(readSegment('all')).toBe('all')
    expect(readSegment('bogus')).toBe('look')
  })

  // CLOSED-SEASONS-DONE (owner ruling CSD-6): a closed season opens on All forms; Needs a look at 0 reads as broken.
  it('reads All forms when absent on a closed season, Needs a look only when asked for', () => {
    expect(readSegment(null, true)).toBe('all')
    expect(readSegment('bogus', true)).toBe('all')
    expect(readSegment('look', true)).toBe('look')
    expect(readSegment('reg', true)).toBe('reg')
    expect(defaultSegment(true)).toBe('all')
    expect(defaultSegment(false)).toBe('look')
  })

  it('puts a row in Needs a look only when the server says so', () => {
    expect(inSegment(RILEY, 'look')).toBe(true)
    // Registration only, no CampMinder aid: not a look row (Q3-A), but in Registration ask only.
    expect(inSegment(MATEO, 'look')).toBe(false)
    expect(inSegment(MATEO, 'reg')).toBe(true)
    expect(inSegment(LIAM, 'all')).toBe(true)
    expect(inSegment(LIAM, 'reg')).toBe(false)
  })

  it('counts each filter over the rows, narrowed by the CampMinder-aid chip', () => {
    expect(segmentCounts(ROWS_2027, false)).toEqual({ look: 5, reg: 2, all: 8 })
    // The chip from Season's line keeps only rows with CampMinder aid on no request (Riley).
    expect(segmentCounts(ROWS_2027, true)).toEqual({ look: 1, reg: 1, all: 1 })
  })
})

// Ruling 98: a session reads here as on every other page, so the clash is the season's, not this list's.
describe('sessionIndex over the season', () => {
  // Two Adult Reg sessions of one weekend both read by its name, so each is a step longer.
  const ADULTS = {
    session_cm_id: 9300201,
    name: 'Adult Reg: Family Weekend 1',
    session_type: 'family_adult',
    program_key: 'family_camp',
  }
  const WOMENS = {
    session_cm_id: 9300202,
    name: "Women's Weekend",
    session_type: 'adult',
    program_key: 'adult_weekend',
  }
  const list = [ADULTS, WOMENS]
  const season = [
    ...list,
    { name: 'Adult Reg: Family Weekend 1 (new)', session_type: 'family_adult' },
    { name: 'Session 2', session_type: 'main' },
  ]
  const words = (index: ReturnType<typeof sessionIndex>) =>
    list.map(({ session_cm_id: id }) => [
      tinyName(id, index),
      shortName(id, index),
      cellName(id, index),
    ])

  it('takes the longer name when only the season holds the session it clashes with', () => {
    expect(words(sessionIndex(list, 2027, season))).toEqual([
      [ADULTS.name, ADULTS.name, ADULTS.name],
      ['WW', "Women's Weekend", "Women's Weekend"],
    ])
  })

  it('names from its own list until the season is read', () => {
    const adults = 'Family Weekend 1 Adults'
    expect(words(sessionIndex(list, 2027))).toEqual([
      [adults, adults, adults],
      ['WW', "Women's Weekend", "Women's Weekend"],
    ])
  })

  it('still names a session the season read leaves out', () => {
    expect(tinyName(9300202, sessionIndex(list, 2027, season.slice(2)))).toBe('WW')
  })

  it('keeps both in-training sessions the one SCIT', () => {
    const cit = {
      session_cm_id: 9300203,
      name: 'Counselor In-Training',
      session_type: 'scit',
      program_key: 'summer',
    }
    const index = sessionIndex([cit], 2027, [
      cit,
      { name: 'Specialist In-Training', session_type: 'scit' },
    ])
    expect([tinyName, shortName, cellName].map((name) => name(9300203, index))).toEqual([
      'SCIT',
      'SCIT',
      'SCIT',
    ])
  })
})

describe('cells', () => {
  it('lists the enrolled sessions in the tiny form, and says none', () => {
    expect(enrolledWords(EMMA, names).text).toBe('TLI · TWR')
    expect(enrolledWords(EMMA, names).title).toBe('Teen Leadership Institute · Teen Winter Retreat')
    expect(enrolledWords({ ...EMMA, enrolled_session_cm_ids: [] }, names).text).toBe('none')
  })

  it('says why a row made no request, short in the cell and whole in the title', () => {
    expect(whyWords(RILEY, names)?.short).toBe('No aid form: asked $2,500 when registering')
    expect(whyWords(THEO, names)?.short).toBe('No request: no household in CampMinder')
    expect(whyWords(EMMA, names)?.short).toBe('None for TWR: asked $290 at registration')
    expect(whyWords(LIAM, names)).toBeNull()
  })

  it('says why the registration-ask rule made no request (PR 4b)', () => {
    // OD-19 (owner 2026-12-08): the one ask is shared by summer, B*Mitzvah and Family Camp, and an ask is ambiguous
    // over the open enrolled registrations whatever the dates, so "that day" is no longer the reason.
    const ambiguous = whyWords({ ...EMMA, why_not: 'registration_ask_ambiguous' }, names)
    expect(ambiguous?.short).toBe('None for TWR: one ask, two or more sessions')
    expect(ambiguous?.long).toBe(
      "No request for Teen Winter Retreat. They asked $290 for financial assistance when registering, but summer, B*Mitzvah and Family Camp registrations share that one ask and it could be for more than one of theirs, so the dashboard can't tell which one it was for. Add a Request… if it was for this one."
    )
    const differ = whyWords(
      { ...EMMA, why_not: 'registration_ask_ambiguous', why_not_detail: 'family_asks_differ' },
      names
    )
    expect(differ?.short).toBe("None for TWR: the family's asks differ")
    expect(differ?.long).toBe(
      "No request for Teen Winter Retreat. The family's campers asked different amounts for financial assistance when registering for it, so the dashboard can't tell what the family is asking for. Add a Request… with the right amount."
    )
    const predates = whyWords(
      {
        ...EMMA,
        why_not: 'registration_ask_unattributed',
        why_not_detail: 'ask_predates_registration',
      },
      names
    )
    expect(predates?.short).toBe('None for TWR: the ask predates this registration')
    expect(predates?.long).toBe(
      'No request for Teen Winter Retreat. Their registration ask of $290 was typed before they registered for it, so it belongs to an earlier registration. Add a Request… if they asked for this one too.'
    )
    const elsewhere = whyWords({ ...EMMA, why_not: 'registration_ask_unattributed' }, names)
    expect(elsewhere?.short).toBe('None for TWR: the ask was typed at no registration of it')
    expect(elsewhere?.long).toBe(
      "No request for Teen Winter Retreat. Their registration ask of $290 was not typed within a day of registering for it, so the dashboard can't tell it was for this session. Add a Request… if it was."
    )
    // A camper with no aid-form row of their own: the ask has no amount on the row.
    expect(
      whyWords({ ...EMMA, registration_ask: null, why_not: 'registration_ask_ambiguous' }, names)
        ?.long
    ).toContain('They asked for financial assistance when registering, but')
  })

  it("blames the camper's own form for an enrolment it doesn't name, never the household's (owner 12-09)", () => {
    // Per-camper filing: an enrolment needs a look only in a kind of program the camper's OWN form covers, so the form
    // that names no session for it is theirs. A row with no answers of its own (2026's household reading) keeps the
    // household's words.
    const own = whyWords({ ...EMMA, registration_ask: null }, names)
    expect(own?.short).toBe("None for TWR: the form doesn't name it")
    expect(own?.long).toBe(
      'No request for Teen Winter Retreat. The camper is enrolled, but their aid form names no program for it.'
    )
    const household = whyWords({ ...EMMA, registration_ask: null, answers: [] }, names)
    expect(household?.long).toBe(
      "No request for Teen Winter Retreat. The camper is enrolled, but the household's aid form names no program for it."
    )
  })

  it('names only the gaps that need a look in the why (owner 12-09)', () => {
    const row = {
      ...EMMA,
      registration_ask: null,
      gap_sessions: [
        { session_cm_id: TLI, program_key: 'bmitzvah', campminder_amount: null, needs_look: false },
        ...(EMMA.gap_sessions ?? []),
      ],
    }
    expect(whyWords(row, names)?.short).toBe("None for TWR: the form doesn't name it")
  })

  it('totals the amber CampMinder aid: on no request only', () => {
    expect(amberAid(RILEY)).toBe(2200)
    expect(amberAid(LIAM)).toBe(0)
  })

  it('counts rows and families in the footer', () => {
    expect(footerWords([EMMA, OLIVIA, RILEY])).toBe('3 rows · 3 families')
    expect(footerWords([OLIVIA, CHEN_HH])).toBe('2 rows · 1 family')
    expect(footerWords([EMMA])).toBe('1 row · 1 family')
  })
})

describe('origin marks (owner Q2-A; 2026-12-24)', () => {
  it('maps a request to its mark, or none for a form request', () => {
    expect(originOf(became({}))).toBeNull()
    expect(originOf(CHEN_HH.became![0]!)).toBe('added')
    expect(originOf(became({ origin: 'match' }))).toBe('match')
  })

  it('says in one line who added a request, when and why', () => {
    expect(originReason(CHEN_HH.became![0]!)).toBe(
      'Added by Jordan Chen, Jan 22: “Called in before the form opened”'
    )
  })

  it('says nothing for a request the aid form made', () => {
    expect(originReason(became({}))).toBe('')
  })
})

describe('Add a Request… (the editor)', () => {
  it('limits the picker to the gap sessions, and shows held sessions switched off under Already held', () => {
    const target = targetFromRow(EMMA)
    expect(sessionOptions(target, names)).toEqual([
      {
        value: String(TWR),
        label: 'Teen Winter Retreat',
        group: 'Enrolled, no request',
        title: 'Teen Winter Retreat',
      },
      {
        value: `held:${String(TLI)}`,
        label: 'Teen Leadership Institute · holds a request',
        group: 'Already held',
        disabled: true,
        title: 'Teen Leadership Institute holds an Active request',
      },
    ])
  })

  it('names a session CampMinder already paid, and a household row lists its Family Camp weekends', () => {
    expect(sessionOptions(targetFromRow(RILEY), names)[0]?.label).toBe(
      'Session 3 · CampMinder aid here'
    )
    const hh = sessionOptions(targetFromRow(OKAFOR_HH), names)
    expect(hh.map((o) => o.group)).toEqual([
      'Family Camp weekends, no request',
      'Family Camp weekends, no request',
    ])
  })

  it('pre-fills a registration-ask row with its session and its ask', () => {
    expect(startDraft(targetFromRow(EMMA))).toEqual({
      session: TWR,
      ask: '290',
      reason: '',
      recordRound1: true,
    })
    expect(startDraft(targetFromRow(MATEO)).ask).toBe('300')
  })

  // B4 (owner 2026-12-08): a session chip opens Add a Request… for its session; kids' differing amounts are a choice.
  it("opens with the session a chip asked for, and keeps that session's CampMinder money", () => {
    expect(startDraft(targetFromRow(OKAFOR_HH, WFC)).session).toBe(WFC)
    expect(startDraft(targetFromRow(OKAFOR_HH, FC2))).toEqual({
      session: FC2,
      ask: '450',
      reason: '',
      recordRound1: true,
    })
    // A session that is no gap is ignored: the row's own first pick stands.
    expect(startDraft(targetFromRow(OKAFOR_HH, S3)).session).toBe(FC2)
  })

  it("offers the kids' different amounts for the session as a choice, with none picked", () => {
    const sam = {
      ...OKAFOR_HH,
      campminder_aid: [],
      gap_sessions: [{ session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null }],
      why_not: 'registration_ask_ambiguous' as const,
      why_not_detail: 'family_asks_differ' as const,
      family_asks: [{ session_cm_id: WFC, amounts: [800, 1200, 800] }],
    }
    const target = targetFromRow(sam)
    expect(target.askChoices).toEqual([1200, 800])
    expect(startDraft(target)).toEqual({ session: WFC, ask: '', reason: '', recordRound1: true })
    expect(targetFromRow(EMMA).askChoices).toEqual([])
  })

  it('pre-fills a D170 line: the posting suggests the session, the registration ask leads, Round 1 ticked', () => {
    const read = aidOnNoRequestRead()
    const target = targetFromLine(read.lines[0]!, LUCAS)
    expect(startDraft(target)).toEqual({ session: S3, ask: '2500', reason: '', recordRound1: true })
    expect(target.campminder.get(S3)).toBe(2200)
    // No Form intake row (not loaded): the line's own pre-fill, the posted amount.
    expect(startDraft(targetFromLine(read.lines[0]!, undefined)).ask).toBe('2200')
    expect(startDraft(targetFromLine(read.lines[1]!, OKAFOR_HH)).session).toBe(FC2)
  })

  it("a D170 line whose session takes no request starts on the next one, never with the first one's amount", () => {
    const line = aidOnNoRequestRead().lines[1]!
    const target = targetFromLine(
      { ...line, gap_sessions: line.gap_sessions!.filter((g) => g.session_cm_id === WFC) },
      undefined
    )
    expect(startDraft(target)).toMatchObject({ session: WFC, ask: '' })
  })

  it('money CampMinder names no session for goes with any session picked, unless that one has its own', () => {
    const line = aidOnNoRequestRead().lines[1]!
    const target = targetFromLine(
      {
        ...line,
        session_cm_id: 0,
        amount: 812.5,
        prefill: { ...line.prefill, session_cm_id: 0, ask: 812.5, round1_campminder: null },
        gap_sessions: [
          { session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null },
          { session_cm_id: FC2, program_key: 'family_camp', campminder_amount: 458.25 },
          { session_cm_id: S3, program_key: 'summer', campminder_amount: null },
        ],
      },
      undefined
    )
    expect(startDraft(target)).toMatchObject({ session: WFC, ask: '812.5' })
    expect(askFor(target, S3)).toBe(812.5)
    expect(askFor(target, FC2)).toBe(458.25)
    expect(askFor(target, WFC)).toBe(812.5)
    expect(askSource(target, { ...startDraft(target), session: S3 })).toBe(
      'CampMinder posted $812.50, naming no session'
    )
  })

  it("a line's own amount comes back with its own session, when no gap carries it", () => {
    const line = aidOnNoRequestRead().lines[1]!
    const target = targetFromLine(
      {
        ...line,
        gap_sessions: line.gap_sessions!.map((g) => ({ ...g, campminder_amount: null })),
      },
      undefined
    )
    expect(askFor(target, WFC)).toBeNull()
    expect(askFor(target, line.prefill.session_cm_id)).toBe(line.prefill.ask)
    // Round 1 is offered only on money the server put on the session.
    expect(round1Of(target, startDraft(target))).toBeNull()
  })

  it('refuses as the kit does: one problem at a time', () => {
    const draft = {
      session: TWR,
      ask: '290',
      reason: 'Asked at TWR registration',
      recordRound1: true,
    }
    expect(addProblem(draft)).toBeNull()
    expect(addProblem({ ...draft, session: null })).toBe('Pick a session')
    expect(addProblem({ ...draft, ask: '' })).toBe('Enter the Ask')
    expect(addProblem({ ...draft, ask: 'lots' })).toBe('Not an amount')
    expect(addProblem({ ...draft, ask: '0' })).toBe('The ask must be above $0')
    expect(addProblem({ ...draft, reason: '  ' })).toBe('Reason is required')
    expect(addProblem({ ...draft, ask: '$1,250.50' })).toBeNull()
  })

  it('sends round1_campminder only when the box is ticked on a session CampMinder paid (Q5-A)', () => {
    const target = targetFromRow(RILEY)
    const draft = { session: S3, ask: '2,500', reason: 'Assessed by phone', recordRound1: true }
    expect(addBody(target, draft)).toEqual({
      household_cm_id: 1000004,
      person_cm_id: 1000041,
      session_cm_id: S3,
      ask: 2500,
      reason: 'Assessed by phone',
      round1_campminder: 2200,
    })
    expect(addBody(target, { ...draft, recordRound1: false }).round1_campminder).toBeNull()
    expect(addBody(targetFromRow(EMMA), { ...draft, session: TWR }).round1_campminder).toBeNull()
  })

  it('states what each choice does to the money', () => {
    const target = targetFromRow(RILEY)
    const draft = { session: S3, ask: '2500', reason: '', recordRound1: true }
    const ticked = addEffects(target, draft, names, 'Camp & Quest')
    expect(ticked[0]?.then).toBe('→ Round 1 $2,200, posted: the money counts in Camp & Quest')
    expect(ticked.some((e) => e.sym === 'hand')).toBe(true)
    const unticked = addEffects(target, { ...draft, recordRound1: false }, names, 'Camp & Quest')
    expect(unticked[0]?.then).toBe(
      "→ Needs an offer, Round 1; CampMinder's $2,200 counts once Round 1 is decided"
    )
    const plain = addEffects(targetFromRow(EMMA), { ...draft, session: TWR }, names, null)
    expect(plain[0]?.then).toBe('→ Needs an offer, Round 1')
    expect(plain.some((e) => e.sym === 'hand')).toBe(false)
  })

  it("keeps the cents of CampMinder's own figure, and shows an ask in whole dollars (D74)", () => {
    const riley = targetFromRow(RILEY)
    const target = { ...riley, campminder: new Map([[S3, 2200.4]]), registration_ask: null }
    const draft = { session: S3, ask: '2500.40', reason: '', recordRound1: true }
    expect(askSource(target, draft)).toBe('CampMinder posted $2,200.40 here')
    const [made] = addEffects(target, draft, names, 'Camp & Quest')
    expect(made?.rest).toBe(', asking $2,500')
    expect(made?.then).toBe('→ Round 1 $2,200.40, posted: the money counts in Camp & Quest')
    const [later] = addEffects(target, { ...draft, recordRound1: false }, names, null)
    expect(later?.then).toContain("CampMinder's $2,200.40 counts once Round 1 is decided")
    expect(addedStatus(target, S3, 2500.4, 2200.4, names, null)).toContain('$2,200.40 now counts')
    expect(addedStatus(target, S3, 2500.4, null, names, null)).toContain('$2,200.40 counts once')
    expect(addedStatus(targetFromRow(EMMA), TWR, 290.4, null, names, null)).toContain('ask $290')
  })

  it('makes no blank application for a registration-ask-only row whose household filed for another bucket', () => {
    // IN-BUCKETS: an adult's adult-weekend ask is registration-ask only even when the household filed the summer
    // form for a child. That household already has its application and income, so Add a Request… makes none.
    const adult = targetFromRow({ ...RILEY, filed: true })
    expect(adult.noForm).toBe(false)
    const draft = { session: S3, ask: '400', reason: '', recordRound1: false }
    expect(addEffects(adult, draft, names, null).some((e) => e.sym === 'hand')).toBe(false)
    expect(targetFromRow(RILEY).noForm).toBe(true)
  })

  it('words the toolbar status after a save', () => {
    expect(addedStatus(targetFromRow(EMMA), TWR, 290, null, names, null)).toBe(
      '✓ Added a TWR request for Emma Johnson · ask $290'
    )
    expect(addedStatus(targetFromRow(RILEY), S3, 2500, 2200, names, 'Camp & Quest')).toBe(
      '✓ Riley Sam · S3 added · $2,200 now counts as Posted in Camp & Quest'
    )
    expect(addedStatus(targetFromRow(OKAFOR_HH), WFC, 900, null, names, null)).toBe(
      '✓ Added a household WFC request for Daniel & Priya Chen-Okafor · ask $900'
    )
  })
})

describe('Remove… (the household card)', () => {
  it('refuses up front while a round is posted, naming it', () => {
    expect(removeBlock({ ...CHEN_HH.became![0]!, posted_rounds: [1] })).toBe(
      'Round 1 is posted: undo Posted first'
    )
    expect(removeBlock(CHEN_HH.became![0]!)).toBeNull()
  })

  it('refuses up front on a request cancelled in Kindred: reopen it first, or the cancellation stays', () => {
    const refusal =
      'The request is cancelled: Reopen… it first (the cancellation would stay), then remove it'
    expect(removeBlock({ posted_rounds: [], cancelled: true })).toBe(refusal)
    expect(removeBlock({ posted_rounds: [], cancelled: false })).toBeNull()
    // A posted round is named first: Undo Posted is the first step either way.
    expect(removeBlock({ posted_rounds: [1], cancelled: true })).toBe(
      'Round 1 is posted: undo Posted first'
    )
  })

  it('reads S2 as the tiny form', () => {
    // A guard on the fixture's session table, which the cells read.
    expect(names.get(S2)?.name).toBe('Session 2')
  })
})

describe('the visual audit (2026-10-15)', () => {
  it('words a form request whose camper is enrolled in nothing it could be: no empty session, no broken title', () => {
    const notEnrolled = became({
      session_cm_id: 0,
      status: 'session_unclear',
      candidate_session_cm_ids: [],
      why: 'not_enrolled',
    })
    expect(becameSession(notEnrolled, names)).toBe('')
  })

  it('names who added a request from their email and the day at camp', () => {
    const added = became({
      origin: 'added',
      added_by: 'pat.garcia@example.com',
      added_at: '2027-03-04 02:00:00.000Z',
      added_reason: 'Assessed by phone',
    })
    expect(originReason(added, INTAKE_WORDS)).toBe('Added by Pat, Mar 3: “Assessed by phone”')
    const loaded = { ...added, added_reason: 'Weekend request; ask = sheet row 12 col G' }
    expect(originReason(loaded, INTAKE_WORDS)).toBe(
      "Added by Pat, Mar 3: “From the season's sheet, with its ask”"
    )
  })

  it('draws "No aid form: a blank application is made" as a plain line, not a bold lead', () => {
    const draft = { session: S3, ask: '2500', reason: '', recordRound1: true }
    const effects = addEffects(targetFromRow(RILEY), draft, names, 'Camp & Quest')
    const blank = effects.find((e) => `${e.lead}${e.rest}`.startsWith('No aid form'))
    expect(blank).toMatchObject({ lead: '', rest: 'No aid form: a blank application is made' })
  })

  it('names every step to the buttons the household page really has, the folded answers included', () => {
    const draft = { session: S3, ask: '2500', reason: '', recordRound1: true }
    const effects = addEffects(targetFromRow(RILEY), draft, names, 'Camp & Quest')
    const blank = effects.find((e) => `${e.lead}${e.rest}`.startsWith('No aid form'))
    expect(blank?.then).toBe(
      '→ type income later on the household: Income, then “All … answers match”, then Correct… on each answer'
    )
    expect(JSON.stringify(effects)).not.toContain('Income correction…')
  })
})

describe("linesInPool: Season's ?pool= scopes the D170 lines it opens onto", () => {
  const base = aidOnNoRequestRead().lines[0]!
  const line = (row: string, pool: string | null, session = 1000103) => ({
    ...base,
    row_key: row,
    pool,
    session_cm_id: session,
  })
  const lines = [
    line('a', 'camp_pool'),
    line('b', 'weekend_pool'),
    line('c', null), // a session no program claims: Season's No pool
    line('d', null, 0), // no session can be told: Season's TOTAL only
  ]
  const keys = (pool: string | null) => linesInPool(lines, pool).map((l) => l.row_key)

  it('keeps every line with no pool selected', () => {
    expect(keys(null)).toEqual(['a', 'b', 'c', 'd'])
  })
  it("keeps only the selected pool's lines", () => {
    expect(keys('camp_pool')).toEqual(['a'])
    expect(keys('weekend_pool')).toEqual(['b'])
  })
  it('keeps the No pool line its sessions-no-program-claims money, never the money with no session', () => {
    expect(keys('')).toEqual(['c'])
  })
})

// IN-BUCKETS (owner 2026-10-28), 2027 on: a registration ask is judged per kind of program. A household that filed the
// aid form for another kind is not a family that "never filed"; the words name the kind it has no aid form for.
describe('registration ask only, per kind of program (IN-BUCKETS)', () => {
  const words = { ...programs, adult_weekend: 'Adult weekends', bmitzvah: 'B*Mitzvah' }
  const filedElsewhere = {
    ...RILEY,
    filed: true,
    registration_only_programs: ['adult_weekend'],
  }

  it('says which kind has no aid form when the household filed for another', () => {
    const why = whyWords(filedElsewhere, names, words)
    expect(why?.short).toBe('No aid form for Adult weekends: asked $2,500 when registering')
    expect(why?.long).toBe(
      // Per-camper filing (owner 2026-12-09): a sibling's form covers nothing for this camper, so the words never
      // say the household's form is what's missing.
      'No aid form for Adult weekends. They asked $2,500 for financial assistance when registering (Nov 12), but they have no aid form of their own for Adult weekends, so the dashboard made no request.'
    )
    expect(askedTitle(filedElsewhere, names, words)).toBe(
      'No aid form for Adult weekends. The registration form\'s "financial assistance" ask: $2,500, answered Nov 12.'
    )
    expect(noAidFormWords(filedElsewhere, words)).toBe('No aid form for Adult weekends')
  })

  it('names two or more kinds together', () => {
    const two = { ...filedElsewhere, registration_only_programs: ['summer', 'bmitzvah'] }
    expect(noAidFormWords(two, words)).toBe('No aid form for At Camp and B*Mitzvah')
    expect(whyWords(two, names, words)?.short).toBe(
      'No aid form for At Camp and B*Mitzvah: asked $2,500 when registering'
    )
  })

  it("keeps today's words when the household filed nothing", () => {
    expect(whyWords(RILEY, names, words)?.long).toBe(
      'No aid form. They asked $2,500 for financial assistance when registering (Nov 12) and never filed the aid form, so the dashboard made no request.'
    )
    expect(askedTitle(RILEY, names, words)).toBe(
      'No aid form. The registration form\'s "financial assistance" ask: $2,500, answered Nov 12.'
    )
    expect(noAidFormWords(RILEY, words)).toBe('No aid form, this season or any earlier one')
    // A 2026 row carries no programs (the server leaves the field out): today's words too, filed or not.
    expect(noAidFormWords({ ...RILEY, filed: true }, words)).toBe(
      'No aid form, this season or any earlier one'
    )
  })

  it("titles the list by kind of program, not 'never filed'", () => {
    const reg = SEGMENTS.find((s) => s.value === 'reg')
    expect(reg?.title).toBe(
      'People who asked for aid when registering, with no aid form for that kind of program (At Camp, B*Mitzvah, Family Camp or Adult Weekends): a follow-up list'
    )
  })

  // Owner 2026-12-09 ("reword the family's form piece"): the title must not say the family's form names nothing for a
  // Family Camp camper whose household filed Family Camp.
  it("titles a Family Camp camper on the family's form without saying it names no program for them", () => {
    const kid = {
      ...RILEY,
      registration_only: false,
      filed: true,
      answers: [],
      on_family_form: true,
    }
    expect(askedTitle(kid, names, words)).toBe(
      "Family Camp is on the family's aid form, which the household filed once for everyone"
    )
    expect(askedTitle({ ...kid, not_on_form_programs: ['summer'] }, names, words)).toBe(
      "Family Camp is on the family's aid form, which the household filed once for everyone. No aid form of their own for At Camp"
    )
    // Without it (a sibling's summer form), the old words stay.
    expect(askedTitle({ ...kid, on_family_form: false }, names, words)).toBe(
      'The household filed the aid form, but it names no program for this camper'
    )
  })

  it('keeps a filed answer in Form asked beside a registration ask only for another kind', () => {
    // Emma answered the form for one kind; her ask is registration ask only for another. The cell still shows her answer.
    const both = { ...EMMA, registration_only: true, registration_only_programs: ['bmitzvah'] }
    expect(askedTitle(both, names, words)).toBe(askedTitle(EMMA, names, words))
  })

  it('lists the filed form and the kind with no aid form, both, in the detail', () => {
    const both = {
      ...EMMA,
      filed: true,
      registration_only: true,
      registration_only_programs: ['bmitzvah'],
    }
    expect(formEvidence(both, words)).toEqual({ noForm: 'No aid form for B*Mitzvah', filed: true })
    // Today's single lines where only one is true.
    expect(formEvidence(RILEY, words)).toEqual({
      noForm: 'No aid form, this season or any earlier one',
      filed: false,
    })
    expect(formEvidence({ ...RILEY, registration_only: false }, words)).toEqual({
      noForm: 'No aid form and no registration ask, this season or any earlier one',
      filed: false,
    })
    expect(formEvidence({ ...EMMA, filed: true, registration_only: false }, words)).toEqual({
      noForm: null,
      filed: true,
    })
  })

  it('says why an ask from someone not registered or not enrolled made no request (2027 on)', () => {
    const notRegistered = whyWords(
      {
        ...RILEY,
        filed: true,
        registration_only: false,
        why_not: 'registration_ask_not_registered',
      },
      names,
      words
    )
    expect(notRegistered?.short).toBe('No request: registered for nothing the ask could be for')
    expect(notRegistered?.long).toBe(
      "No request. They asked $2,500 for financial assistance when registering (Nov 12), but aren't registered for any session the ask could be for. An ask counts only for the kind of program someone is registered for."
    )
    const notEnrolled = whyWords(
      { ...RILEY, filed: true, registration_only: false, why_not: 'registration_ask_not_enrolled' },
      names,
      words
    )
    expect(notEnrolled?.short).toBe('No request: registered, not enrolled')
    expect(notEnrolled?.long).toBe(
      "No request. They asked $2,500 for financial assistance when registering (Nov 12), but are not enrolled (status 2) in any session the ask could be for. Only an enrolled camper's aid is processed."
    )
    expect(
      whyWords(
        { ...RILEY, registration_ask: null, why_not: 'registration_ask_not_enrolled' },
        names,
        words
      )?.long
    ).toContain('They asked for financial assistance when registering, but')
  })
})

describe('Form asked for the adult aid form (adult aid form mock v2, K1 a and callout 2)', () => {
  const adultNames = sessionIndex([...SESSIONS, ...ADULT_SESSIONS], 2027)
  const words = { ...programs, adult_weekend: 'Adult Weekends' }
  const grace = {
    ...EMMA,
    registration_ask: null,
    answers: [
      {
        program_key: 'family_camp',
        option_text: 'Family Camp 4: Labor Day (Sep 3-6)',
        ask: 700,
        named_session_cm_id: FC4,
        form_source: 'google_form' as const,
      },
    ],
  }

  it("keeps the prefix in the title, and says it is the adult aid form's", () => {
    expect(askedTitle(grace, adultNames, words)).toBe(
      'Family Camp: Family Camp 4: Labor Day Weekend · $700 · the adult aid form (the Google form)'
    )
  })
})
