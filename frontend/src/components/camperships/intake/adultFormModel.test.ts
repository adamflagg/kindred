/**
 * The adult aid form on Form intake (adult aid form design §10; approved mock v2, every knob at its ★): the words of
 * every cell, panel and editor, from the mock. Fictional data (adultFormFixtures).
 */
import { describe, expect, it } from 'vitest'

import {
  ADULT_SESSIONS,
  ANA,
  ANA_CHANGE,
  CASEY,
  DANA,
  DANA_LINK,
  EMMA_GF,
  FC3,
  FC4,
  FC4A,
  FC6,
  GRACE,
  HANNAH,
  JORDAN,
  JORDAN_2,
  JORDAN_CHANGE,
  JORDAN_REPLACED,
  LAST_READ,
  LIN,
  RILEY,
  NOAH,
  RACHEL_LEE,
  FAILED,
  REFUSED,
  response,
  WW,
} from './adultFormFixtures'
import {
  alsoLine,
  figureRows,
  gridCounts,
  gridRows,
  ignoreBody,
  ignoredWords,
  ignoreEffects,
  ignoreProblem,
  IGNORE_KINDS,
  inGridSegment,
  lastReadWords,
  linkedWords,
  linkEffects,
  matchEvidence,
  noteParts,
  preselected,
  PULLED_WORDS,
  refusedBand,
  responseBecame,
  responseCamper,
  responseLines,
  responseNoRequestLine,
  signedLine,
  typedLine,
  type IntakeGridRow,
} from './adultFormModel'
import { sessionIndex } from './intakeModel'
import { became, FC2, ROWS_2027, SESSIONS } from './intakeFixtures'
import type { FormChangeOut, FormIntakeRowOut, LinkRequestOut } from './intakeTypes'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

// One season has one Family Camp 2: the adult form's own
const names = sessionIndex(
  [...SESSIONS.filter((s) => s.session_cm_id !== FC2), ...ADULT_SESSIONS],
  2027
)
const text = (segs: ReadonlyArray<{ text: string }>) => segs.map((s) => s.text).join('')
const bold = (segs: ReadonlyArray<{ text: string; bold?: boolean }>) =>
  segs.filter((s) => s.bold === true).map((s) => s.text)

describe('figureRows (the opened row: five priced figures, the parse note beside its figure, K2 a)', () => {
  it('lists the priced figures with the season-relative years, money in whole dollars', () => {
    expect(figureRows(response(), 2027).map((f) => [f.label, f.value])).toEqual([
      ['Ask', '$400'],
      ['2026 gross income', '$80,000'],
      ['2027 expected income', '$72,000'],
      ['Savings and investments', '$30,000'],
      ['Medical out of pocket', '$2,000'],
    ])
  })

  it('notes beside a figure what a flagged second response says instead (mock v2 step 4)', () => {
    expect(figureRows(JORDAN, 2026 + 1, JORDAN_2)[1]).toEqual({
      label: '2026 gross income',
      value: '$62,000',
      note: 'the Nov 10 response says $58,000: flagged, not applied',
    })
    expect(figureRows(JORDAN, 2027, JORDAN_2)[0]?.note).toBe('')
  })

  it('keeps the cents when they are all a flagged second response changes', () => {
    const later = {
      ...JORDAN_2,
      figures: (JORDAN_2.figures ?? []).map((f) =>
        f.value === 58000 ? { ...f, value: 62000.4 } : f
      ),
    }
    expect(figureRows(JORDAN, 2027, later)[1]).toEqual({
      label: '2026 gross income',
      value: '$62,000',
      note: 'the Nov 10 response says $62,000.40: flagged, not applied',
    })
  })

  it('reads an unread figure as unknown, never $0, its note beside it', () => {
    const expected = figureRows(HANNAH, 2027)[2]
    expect(expected).toEqual({
      label: '2027 expected income',
      value: null,
      note: '“between 70 and 80k”: a range, not read',
    })
  })

  it("puts each hedged figure's own note beside it; a figure read cleanly has none", () => {
    expect(figureRows(GRACE, 2027).map((f) => f.note)).toEqual([
      '',
      'read “approx 85k” as $85,000',
      'read “85K” as $85,000',
      'read “none” as $0, reported',
      '',
    ])
    // The rules' own words ("above $5,000: …") are not in the read: no note is made up.
    expect(figureRows(DANA, 2027)[4]).toEqual({
      label: 'Medical out of pocket',
      value: '$6,400',
      note: '',
    })
  })
})

describe('noteParts (the typed words in a note stand out in plain ink)', () => {
  it('splits a note on its quoted typed text, curly or straight', () => {
    expect(noteParts('read “approx 85k” as $85,000')).toEqual([
      { text: 'read ', quoted: false },
      { text: '“approx 85k”', quoted: true },
      { text: ' as $85,000', quoted: false },
    ])
    expect(noteParts("read 'about 400' as $400")[1]).toEqual({ text: "'about 400'", quoted: true })
    expect(noteParts('a range: not read')).toEqual([{ text: 'a range: not read', quoted: false }])
  })
})

describe('alsoLine (the answers that price nothing, on one muted line)', () => {
  it('reads blank mortgage or rent as none, other figures as money, dependents and unemployment in words', () => {
    expect(alsoLine(response())).toBe(
      'Also: mortgage none · rent $2,200 · student loans $250 · 0 dependents · unemployment no'
    )
  })

  it('shows a monthly figure as typed with how it was read', () => {
    expect(alsoLine(GRACE)).toBe(
      'Also: mortgage none · rent $1,500/mo, read as $18,000 a year · student loans $0 · 0 dependents · unemployment no'
    )
  })

  it('says one dependent, and unknown for an answer not read', () => {
    const one = response({ num_children: 1, unemployment: null })
    expect(alsoLine(one)).toContain('1 dependent · unemployment unknown')
    expect(alsoLine(response({ num_children: null }))).toContain('dependents unknown')
  })
})

describe('signedLine', () => {
  it('quotes the typed signature with the agreement day', () => {
    expect(signedLine(response())).toBe('Signed “Rachel Garcia”, Nov 5')
  })
})

describe('matchEvidence (the Match panel)', () => {
  it('a confirmed response: the clues it matched on, and the registration', () => {
    const m = matchEvidence(response(), names, 2027)
    expect(text(m.segs)).toBe('Matched on name, birthdate and email')
    expect(bold(m.segs)).toEqual(['name, birthdate and email'])
    expect(m.muted).toBe("· enrolled, Women's Weekend")
  })

  it('names the typed name when the name was not a clue', () => {
    expect(text(matchEvidence(GRACE, names, 2027).segs)).toBe(
      'Matched on birthdate and email; the name was typed “Grace Whitfield”'
    )
    expect(matchEvidence(GRACE, names, 2027).muted).toBe(
      '· enrolled, Adult Reg: Family Camp 4 (Labor Day Weekend)'
    )
  })

  it('a staff link says who linked it and when', () => {
    const m = matchEvidence(
      response({
        match_status: 'staff',
        linked_by: 'pat.garcia@example.com',
        linked_at: '2026-11-07T18:00:00Z',
      }),
      names,
      2027
    )
    expect(text(m.segs)).toBe('Linked by Pat, Nov 7')
  })

  it('a staff link shows the registration of the person staff picked, not the first suggested', () => {
    const [okafor, reyes] = DANA.candidates ?? []
    const linked = {
      ...DANA,
      match_status: 'staff' as const,
      linked_by: 'pat.garcia@example.com',
      linked_at: '2026-11-07T18:00:00Z',
      candidates: [
        { ...okafor!, session_cm_ids: [WW], registration_status: 'waitlisted' as const },
        reyes!,
      ],
    }
    expect(matchEvidence({ ...linked, person_cm_id: reyes!.person_cm_id }, names, 2027).muted).toBe(
      '· applied, Adult Reg: Family Camp 4 (Labor Day Weekend)'
    )
    // Found with Someone else: not among the people suggested, so their registration is not known here.
    expect(matchEvidence({ ...linked, person_cm_id: 1000999 }, names, 2027).muted).toBe('')
  })

  it('suggested with two people: how many, the weekend, and the one clue', () => {
    const m = matchEvidence(DANA, names, 2027)
    expect(text(m.segs)).toBe(
      'Suggested: two people registered for Family Camp 4 match on name only'
    )
    expect(bold(m.segs)).toEqual(['two people', 'name'])
    // No household-email tie-break (Q1 = strict): nothing else to say.
    expect(m.muted).toBe('')
  })

  it('suggested with two people on different clues: each match two, never "name only"', () => {
    const m = matchEvidence(RACHEL_LEE, names, 2027)
    expect(text(m.segs)).toBe(
      'Suggested: two people registered for Family Camp 4 each match two clues'
    )
    expect(bold(m.segs)).toEqual(['two people', 'two clues'])
    expect(m.muted).toBe('')
  })

  it('suggested with people on different numbers of clues: how many match how many', () => {
    const third = { ...RACHEL_LEE.candidates![1]!, person_cm_id: 1000181, signals: ['birthdate'] }
    const m = matchEvidence(
      { ...RACHEL_LEE, candidates: [...RACHEL_LEE.candidates!, third] },
      names,
      2027
    )
    expect(text(m.segs)).toBe(
      'Suggested: three people registered for Family Camp 4 match: two on two clues, one on one clue'
    )
    expect(bold(m.segs)).toEqual(['three people', 'two on two clues, one on one clue'])
  })

  it('suggested with one person: who, their session and the clue', () => {
    const m = matchEvidence(NOAH, names, 2027)
    expect(text(m.segs)).toBe('Suggested: Noah Johnson (FC6 Adults) matches on name')
    expect(m.muted).toBe('')
  })

  it('registered elsewhere: the weekend chosen, and the one registered for', () => {
    const m = matchEvidence(EMMA_GF, names, 2027)
    expect(text(m.segs)).toBe('Chose Family Camp 2, registered for Family Camp 4 Adults')
    expect(m.muted).toBe('· Emma Johnson matches on name, birthdate and email, in another weekend')
  })

  it('not registered: no registration found, checked every hour', () => {
    const m = matchEvidence(CASEY, names, 2027)
    expect(text(m.segs)).toBe('No 2027 registration found')
    expect(m.muted).toBe('· checked every hour')
  })

  it('ignored: no match was tried after the ignore', () => {
    const m = matchEvidence(LIN, names, 2027)
    expect(text(m.segs)).toBe('Ignored')
    expect(m.muted).toBe('· no match was tried after Pat ignored it. Link… shows who it matches')
  })
})

describe('responseLines (the Responses panel)', () => {
  it('one response, filed', () => {
    expect(responseLines(response(), 2027)).toEqual([
      { text: 'This response, Nov 5', current: true },
    ])
  })

  it('an earlier response replaced before any decision, with what it said', () => {
    expect(responseLines(HANNAH, 2027)).toEqual([
      { text: 'This response, Nov 9', current: true },
      {
        text: 'Earlier response, Nov 5, replaced Nov 9, before any decision (ask $450, 2026 gross $67,000)',
        current: false,
      },
    ])
  })

  it("a second response after a decision (its request's form change): flagged, not applied; this one prices the request", () => {
    expect(responseLines(JORDAN, 2027, JORDAN_CHANGE)).toEqual([
      { text: 'This response, Nov 4 · prices the request', current: true },
      { text: 'Second response, Nov 10, after a decision: flagged, not applied', current: false },
    ])
  })

  it('a response deleted in Google is kept here, with the day its request learned it', () => {
    expect(responseLines(ANA, 2027, ANA_CHANGE)).toEqual([
      { text: 'This response, Nov 4 · deleted in Google Nov 11, kept here', current: true },
    ])
    expect(responseLines(ANA, 2027)).toEqual([
      { text: 'This response, Nov 4 · deleted in Google, kept here', current: true },
    ])
  })

  it('names what the flagged second response says, when it is in the read', () => {
    expect(responseLines(JORDAN, 2027, JORDAN_CHANGE, JORDAN_2)[1]).toEqual({
      text: 'Second response, Nov 10, after a decision (ask $600, 2026 gross $58,000): flagged, not applied',
      current: false,
    })
  })

  it('a reviewed change is history: no flagged line', () => {
    expect(responseLines(JORDAN, 2027, { ...JORDAN_CHANGE, reviewed: true })).toEqual([
      { text: 'This response, Nov 4', current: true },
    ])
  })
})

describe("a response sent in September or later, on its own season's page", () => {
  // The 2027 form offers weekends through October, so its responses can come in after Sept 1, 2027.
  const late = '2027-09-15T18:00:00Z'
  const page = 2027

  it('reads the season of the page, never the next one', () => {
    const casey = { ...CASEY, submitted_at: late }
    expect(text(matchEvidence(casey, names, page).segs)).toBe('No 2027 registration found')
    expect(matchEvidence({ ...RILEY, submitted_at: late }, names, page).muted).toBe(
      '· no clear match among 2027 registrations'
    )
    expect(responseBecame(casey, names, page)).toMatchObject({
      why: 'No 2027 registration found · checked hourly',
      title:
        'Not registered: no one registered for any 2027 session matches. The dashboard checks again every hour and links it once they register.',
    })
    expect(responseCamper(casey, page).chipTitle).toBe(
      'No person yet: Link… picks one from the 2027 registrations'
    )
    expect(ignoredWords({ ...LIN, submitted_at: late }, page).kind).toBe('not asking for 2027 aid')
    expect(responseNoRequestLine({ ...LIN, submitted_at: late }, page)).toContain(
      'not asking for 2027 aid'
    )
    expect(responseLines({ ...HANNAH, submitted_at: late }, page)[1]?.text).toContain(
      '2026 gross $67,000'
    )
  })
})

describe('responseCamper (a response no person holds: the typed name and a dashed "not linked" chip)', () => {
  it('quotes the typed name, its title saying where it came from', () => {
    expect(responseCamper(DANA, 2027)).toEqual({
      name: '“Dana Okafor”',
      title: 'Typed on the form: “Dana Okafor”',
      chip: 'not linked',
      chipTitle: 'No person yet: Link… picks one from the 2027 registrations',
    })
  })
})

describe('responseBecame (the Became cell of a response with no person)', () => {
  it('suggested: amber, the candidates and the clue', () => {
    expect(responseBecame(DANA, names, 2027)).toMatchObject({
      tone: 'amber',
      words: 'Suggested',
      why: 'Dana Okafor or Dana Okafor-Reyes · name only',
    })
    expect(responseBecame(NOAH, names, 2027).why).toBe('Noah Johnson · name')
  })

  it('suggested on different clues: says each matched two, not the one they share', () => {
    expect(responseBecame(RACHEL_LEE, names, 2027)).toMatchObject({
      why: 'Rachel Lee or Rachel Lee · each match two clues',
      title:
        'Suggested: two people registered for Family Camp 4 each match two clues. Link… shows them with their evidence.',
    })
    expect(responseBecame(DANA, names, 2027).title).toBe(
      'Suggested: two people registered for Family Camp 4 match on name only. Link… shows them with their evidence.'
    )
  })

  it('registered elsewhere: amber, the weekend chosen and the one registered for, tiny', () => {
    expect(responseBecame(EMMA_GF, names, 2027)).toMatchObject({
      tone: 'amber',
      words: 'Registered elsewhere',
      why: 'Chose FC2, registered for FC4 Adults',
    })
  })

  it('not registered: sky, checked hourly', () => {
    expect(responseBecame(CASEY, names, 2027)).toMatchObject({
      tone: 'sky',
      words: 'Not registered',
      why: 'No 2027 registration found · checked hourly',
    })
  })

  it('ignored: stone, who, when and the reason', () => {
    const b = responseBecame(LIN, names, 2027)
    expect(b).toMatchObject({
      tone: 'stone',
      words: 'Ignored',
      why: "Pat, Nov 7: not asking for 2027 aid, “Called: says she doesn't need aid this year”",
    })
    expect(b.title).toContain('Never matched again. Link… undoes it.')
  })
})

describe("responseNoRequestLine (the opened row's second line, for a response no person holds)", () => {
  it('says no request until it is linked, and what was typed', () => {
    expect(responseNoRequestLine(DANA, 2027)).toBe(
      'No request until the response is linked · typed “Dana Okafor”'
    )
  })

  it('an ignored one says who, when, why and that it is never matched again', () => {
    expect(responseNoRequestLine(LIN, 2027)).toBe(
      "Ignored by Pat, Nov 7 · not asking for 2027 aid: “Called: says she doesn't need aid this year” · never matched again"
    )
  })
})

describe('the K4 status slot: Last read from Google, beside Pull Now', () => {
  it('reads the last read in camp time, the title saying it reads hourly', () => {
    expect(lastReadWords(LAST_READ)).toEqual({
      text: 'Last read 2:20 PM',
      title:
        'Adult aid form last read from Google Nov 12, 2:20 PM. The dashboard reads it every hour.',
      tone: 'muted',
    })
  })

  it('turns amber when Google sent an incomplete list', () => {
    expect(lastReadWords(REFUSED)).toEqual({
      text: '⚠ Incomplete list from Google',
      title:
        'Google sent back none of the 12 aid forms at 2:20 PM, so nothing was removed from this list. The dashboard tries again every hour. To try now, press Pull Now.',
      tone: 'warn',
    })
  })

  it('says nothing in a season with no adult aid form', () => {
    expect(lastReadWords(null)).toBeNull()
  })

  it("Pull Now's result: the read started, and the list refreshes when it lands", () => {
    expect(PULLED_WORDS).toBe(
      '✓ Reading the adult aid form from Google: the list refreshes when it lands'
    )
  })
})

describe('refusedBand (the warn row on the grid, in every segment)', () => {
  it('says what Google sent back and that nothing was removed, then what happens next', () => {
    expect(refusedBand(REFUSED)).toEqual({
      lead: '⚠ Google sent back none of the 12 aid forms at 2:20 PM, so nothing was removed from this list.',
      meta: 'The dashboard tries again every hour. To try now, press Pull Now.',
    })
  })

  it('leaves the counts out when they are not sent or would not read as fewer, and draws nothing for a good read', () => {
    expect(
      refusedBand({
        last_pulled_at: '2026-11-12T22:20:00Z',
        refused: true,
        returned: null,
        expected: null,
        last_pull_status: 'refused: 4 of 6 responses missing',
      })?.lead
    ).toBe('⚠ Google sent back an incomplete list at 2:20 PM, so nothing was removed.')
    expect(refusedBand({ ...REFUSED, returned: 9, expected: 12 })?.lead).toBe(
      '⚠ Google sent back only 9 of 12 aid forms at 2:20 PM, so nothing was removed from this list.'
    )
    expect(refusedBand({ ...REFUSED, returned: 0, expected: 1 })?.lead).toBe(
      '⚠ Google sent back no aid forms at 2:20 PM, where there was 1, so nothing was removed from this list.'
    )
    expect(refusedBand({ failed: true, last_pulled_at: '' })?.lead).toBe(
      "⚠ Couldn't get new aid forms from Google. This is the list from the last time it worked."
    )
    // Enough new forms can make up the number while others are still missing.
    expect(refusedBand({ ...REFUSED, returned: 14, expected: 12 })?.lead).toBe(
      '⚠ Google sent back an incomplete list at 2:20 PM, so nothing was removed.'
    )
    expect(refusedBand(LAST_READ)).toBeNull()
    expect(refusedBand(null)).toBeNull()
  })
})

describe('Ignore…', () => {
  it("offers the mock's four reasons", () => {
    expect(IGNORE_KINDS(2027).map((k) => k.label)).toEqual([
      'A test or junk response',
      'A duplicate of another response',
      'Not asking for 2027 aid',
      'Other',
    ])
  })

  it('needs a reason picked, and words for Other', () => {
    expect(ignoreProblem({ kind: null, reason: '' })).toBe('A reason is required')
    expect(ignoreProblem({ kind: 'other', reason: '  ' })).toBe('Say why in Reason')
    expect(ignoreProblem({ kind: 'test', reason: '' })).toBeNull()
  })

  it('sends the kind and the trimmed reason', () => {
    expect(ignoreBody({ kind: 'test', reason: " Ben's test " })).toEqual({
      kind: 'test',
      reason: "Ben's test",
    })
  })

  it('says what ignoring does, one effect per line', () => {
    expect(ignoreEffects(CASEY)).toEqual([
      {
        sym: 'ok',
        lead: 'Leaves Responses to link',
        then: '→ All forms shows it as Ignored, with your reason',
      },
      { sym: 'ok', lead: '', rest: 'Never matched again, even if Casey Sam registers later' },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  it("an ignored response's words: who, when, its kind and its reason", () => {
    expect(ignoredWords(LIN, 2027)).toEqual({
      who: 'Pat',
      day: 'Nov 7',
      kind: 'not asking for 2027 aid',
      reason: "Called: says she doesn't need aid this year",
    })
  })
})

describe('an ignore with no reason typed', () => {
  const quiet = { ...LIN, ignored_kind: 'duplicate' as const, ignored_reason: '' }

  it('shows the Why, never empty quotes', () => {
    const became = responseBecame(quiet, names, 2027)
    expect(became.why).toBe('Pat, Nov 7: a duplicate')
    expect(became.title).toBe(
      'Ignored by Pat, Nov 7: a duplicate. Never matched again. Link… undoes it.'
    )
    expect(responseNoRequestLine(quiet, 2027)).toBe(
      'Ignored by Pat, Nov 7 · a duplicate · never matched again'
    )
  })

  it('shows the reason after the Why when there is one', () => {
    expect(responseBecame(LIN, names, 2027).why).toBe(
      "Pat, Nov 7: not asking for 2027 aid, “Called: says she doesn't need aid this year”"
    )
  })

  it('a kind of Other with a reason is the reason alone', () => {
    const other = {
      ...LIN,
      ignored_kind: 'other' as const,
      ignored_reason: 'Sent to the wrong camp',
    }
    expect(responseBecame(other, names, 2027).why).toBe('Pat, Nov 7: “Sent to the wrong camp”')
  })
})

describe('a form whose weekend could not be read', () => {
  it('says the weekend could not be read, never that no one is registered', () => {
    const became = responseBecame(RILEY, names, 2027)
    expect(became.words).toBe('Weekend not read')
    expect(became.why).toBe("Couldn't read the weekend: “Fall Family Weekend”")
    expect(became.title).not.toMatch(/not registered|registration found/i)
    expect(became.title).toBe(
      "Couldn't read the weekend: “Fall Family Weekend”, so it was not matched. No one registered clearly matches it: Link… finds someone by name."
    )
    expect(matchEvidence(RILEY, names, 2027).muted).toBe(
      '· no clear match among 2027 registrations'
    )
    expect(
      matchEvidence(RILEY, names, 2027)
        .segs.map((s) => s.text)
        .join('')
    ).toBe("Couldn't read the weekend: “Fall Family Weekend”")
  })

  it('says so when the form named no weekend at all', () => {
    expect(responseBecame({ ...RILEY, program_choice: '' }, names, 2027).why).toBe(
      'The form names no weekend'
    )
  })

  it('Link… never promises the hourly read will link it', () => {
    const then = linkEffects(RILEY, null, names)
      .map((e) => e.then ?? '')
      .join(' ')
    expect(then).not.toContain('the hourly read links it')
  })
})

describe('a form deleted in Google that staff ignored', () => {
  it('says who ignored it, and offers no Link… where there is none', () => {
    const m = matchEvidence({ ...LIN, form_status: 'deleted' }, names, 2027)
    expect(text(m.segs)).toBe('Ignored')
    expect(m.muted).toBe('· by Pat, Nov 7')
  })
})

describe('a form whose weekend could not be read, but someone matches it', () => {
  const maybe = {
    ...RILEY,
    candidates: [
      {
        person_cm_id: 1000301,
        household_cm_id: 1000030,
        camper_name: 'Riley Sam',
        signals: ['name' as const, 'birthdate' as const],
        session_cm_ids: [FC4],
      },
    ],
  }

  it('names them, never saying no one matches', () => {
    expect(responseBecame(maybe, names, 2027).title).toBe(
      "Couldn't read the weekend: “Fall Family Weekend”, so it was not matched. It may be from Riley Sam: Link… shows the evidence."
    )
    expect(matchEvidence(maybe, names, 2027).muted).toBe(
      '· Riley Sam matches on name and birthdate'
    )
  })
})

describe('a form that names no program', () => {
  const none = { ...RILEY, program_key: '', program_choice: '' }

  it('points to Ignore…, since it can never be linked', () => {
    expect(responseBecame(none, names, 2027).title).toBe(
      "The form names no weekend, so it can't be linked. Ignore… clears it."
    )
    expect(linkEffects(none, null, names)[0]).toEqual({
      sym: 'hand',
      lead: '',
      rest: "This form names no Family Camp or adult weekend, so it can't be linked",
      then: '→ Ignore… on its row clears it',
    })
  })
})

describe('the words after Link Response', () => {
  it('say what became of the request', () => {
    expect(linkedWords(DANA, [FC4])).toBe(
      "✓ Linked “Dana Okafor”'s response: its request is made from its own figures"
    )
    expect(linkedWords(DANA, [])).toBe(
      "✓ Linked “Dana Okafor”'s response: its request is made once they enroll"
    )
    expect(linkedWords(DANA, [FC4, FC6])).toBe(
      "✓ Linked “Dana Okafor”'s response: its request is made, and needs its session settled"
    )
  })
})

describe('a read from Google that failed', () => {
  it('a form with a question changed says so, since trying again never mends it', () => {
    expect(refusedBand({ ...FAILED, form_changed: true })).toEqual({
      lead: "⚠ Couldn't get new aid forms at 2:20 PM: a question the dashboard needs is missing from the Google form, or is on it twice. Nothing was changed.",
      meta: 'Fix the question on the form, then press Pull Now.',
    })
    expect(lastReadWords({ ...FAILED, form_changed: true })?.title).toBe(
      "Couldn't get new aid forms at 2:20 PM: a question the dashboard needs is missing from the Google form, or is on it twice. Nothing was changed. Fix the question on the form, then press Pull Now."
    )
  })

  it('says the last try did not work, and which list this is', () => {
    expect(lastReadWords(FAILED)).toEqual({
      text: "⚠ Couldn't get new forms",
      title:
        "Couldn't get new aid forms from Google at 2:20 PM. This is the list from the last time it worked. The dashboard tries again every hour. To try now, press Pull Now.",
      tone: 'warn',
    })
    expect(refusedBand(FAILED)).toEqual({
      lead: "⚠ Couldn't get new aid forms from Google at 2:20 PM. This is the list from the last time it worked.",
      meta: 'The dashboard tries again every hour. To try now, press Pull Now.',
    })
  })
})

describe('Link…', () => {
  const at = (ids: number[], over: object = {}) =>
    linkEffects(DANA, { ...DANA_LINK.candidates![0]!, request_session_cm_ids: ids, ...over }, names)

  it('someone not enrolled: no request until they enroll', () => {
    const effects = at([], { registration_status: 'waitlisted' })
    expect(effects[0]).toEqual({
      sym: 'ok',
      lead: 'Links the response to Dana Okafor',
      then: '→ no request yet: they are enrolled for no weekend of this kind. It is made once they enroll',
    })
    expect(effects.some((e) => (e.rest ?? '').includes('follows the registration'))).toBe(false)
  })

  it('enrolled for two other weekends: the request waits for staff to settle its session', () => {
    const effects = at([FC3, FC6])
    expect(effects[0]?.then).toContain('makes the request with its session not settled')
    expect(effects[1]?.sym).toBe('hand')
    expect(effects[1]?.then).toBe('→ pick one with Settle Session… on its row')
  })

  it('the typed line: what the response says, the respondent email only here', () => {
    expect(typedLine(DANA_LINK)).toEqual([
      { label: 'Typed: ', value: '“Dana Okafor”' },
      { label: ' · born ', value: '1986-03-12' },
      { label: ' · ', value: 'sam.lee@example.com' },
      { label: ' · chose ', value: 'Family Camp 4: Labor Day (Sep 3-6)' },
    ])
  })

  it('a tie between the people offered (owner, 12-06): nothing is picked, so staff choose', () => {
    // Both on name only.
    expect(preselected(DANA_LINK.candidates ?? [])).toBeNull()
    // Each on two clues, but not the same two: still a tie, by how many each matched.
    expect(preselected(RACHEL_LEE.candidates ?? [])).toBeNull()
  })

  it('one clear best (more clues than anyone else), or only one person: that one is picked', () => {
    const [a, b] = RACHEL_LEE.candidates ?? []
    expect(preselected([a!, { ...b!, signals: ['name'] }])).toBe(a!.person_cm_id)
    // Best first is the matcher's order, but the pick does not lean on it.
    expect(preselected([{ ...b!, signals: ['name'] }, a!])).toBe(a!.person_cm_id)
    expect(preselected([b!])).toBe(b!.person_cm_id)
    expect(preselected([])).toBeNull()
  })

  it('on a tie with nothing picked yet: says to pick one, not that there is nothing to link', () => {
    expect(linkEffects(DANA, null, names, true)).toEqual([
      {
        sym: 'hand',
        lead: '',
        rest: 'Pick one: they match equally, so no one is picked for you',
        then: '→ or leave it here until you know which',
      },
      { sym: 'hand', lead: '', rest: 'A test or junk response: Ignore… instead' },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  it('with a pick: links, makes the request priced from this form, never re-matched, logged', () => {
    expect(
      linkEffects(DANA, { ...DANA.candidates![0]!, request_session_cm_ids: [FC4] }, names)
    ).toEqual([
      {
        sym: 'ok',
        lead: 'Links the response to Dana Okafor',
        then: "→ makes the FC4 request, asking $600, priced from this form's own figures",
      },
      {
        sym: 'ok',
        lead: '',
        rest: 'The hourly read never re-matches it',
        // Once linked, the form is on its person's row: the button there says it (owner 2026-12-23).
        then: '→ a wrong link is fixed with Link to Someone Else… in their opened row',
      },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  describe('someone who already has a request for the weekend: only what changes, with the amounts', () => {
    const second = (request: LinkRequestOut, r = DANA) =>
      linkEffects(r, { ...DANA.candidates![0]!, request_session_cm_ids: [FC4], request }, names)
    const has = (
      if_linked: LinkRequestOut['if_linked'],
      ask: number | null = 800,
      after = ask
    ) => ({
      session_cm_id: FC4,
      ask,
      ask_after: after,
      if_linked,
    })

    it('no decision yet: the request takes this form, and its ask changes', () => {
      expect(second(has('repriced', 800, 600))).toEqual([
        {
          sym: 'ok',
          lead: "Changes Dana Okafor's FC4 request from $800 to $600",
          then: '→ priced from this form, not their earlier one',
        },
      ])
    })

    it('two amounts only cents apart keep them', () => {
      expect(second(has('repriced', 600.4, 600))[0]?.lead).toBe(
        "Changes Dana Okafor's FC4 request from $600.40 to $600"
      )
    })

    it('the same ask: says so, since the income behind it changes', () => {
      expect(second(has('repriced', 600, 600))).toEqual([
        {
          sym: 'ok',
          lead: "Dana Okafor's FC4 request still asks $600",
          then: '→ priced from this form, not their earlier one',
        },
      ])
    })

    it('an ask nobody could read is unknown, never $0', () => {
      expect(second(has('repriced', null, 600))[0]?.lead).toBe(
        "Changes Dana Okafor's FC4 request from an unknown amount to $600"
      )
    })

    it('decided: it stays, and is flagged', () => {
      expect(second(has('kept'))).toEqual([
        {
          sym: 'hand',
          lead: "Keeps Dana Okafor's FC4 request as decided, asking $800",
          then: '→ this form asks $600: flagged, not applied. Mark Reviewed keeps the request as it is',
        },
      ])
    })

    it('a newer form of theirs makes the request: nothing changes', () => {
      expect(second(has('unchanged'))).toEqual([
        { sym: 'info', lead: '', rest: "Dana Okafor's FC4 request doesn't change: it asks $800" },
      ])
    })

    it('a form for another weekend: a second request on the one they are in', () => {
      expect(second(has('second'))).toEqual([
        {
          sym: 'hand',
          lead: 'Makes a second FC4 request for Dana Okafor, asking $600',
          then: '→ the one they have asks $800. One of the two waits as a possible duplicate',
        },
      ])
    })

    it('still says it undoes an ignore', () => {
      expect(second(has('repriced', 800, 600), LIN).map((e) => e.lead)).toEqual([
        'Undoes the ignore',
        "Changes Dana Okafor's FC4 request from $800 to $600",
      ])
    })

    it("the toolbar's words say the same once it is saved", () => {
      const words = (r: LinkRequestOut) => linkedWords(DANA, [FC4], r, names)
      const linked = "✓ Linked “Dana Okafor”'s response: "
      expect(words(has('repriced', 800, 600))).toBe(`${linked}the FC4 request now asks $600`)
      expect(words(has('repriced', 600.4, 600))).toBe(`${linked}the FC4 request now asks $600`)
      expect(words(has('repriced', 600, 600.4))).toBe(`${linked}the FC4 request now asks $600.40`)
      expect(words(has('repriced', 700, 700))).toBe(`${linked}the FC4 request still asks $700`)
      expect(words(has('repriced', 800, null))).toBe(
        `${linked}the FC4 request now asks an unknown amount`
      )
      expect(words(has('kept'))).toBe(`${linked}the FC4 request is kept as decided, and flagged`)
      expect(words(has('unchanged'))).toBe(`${linked}the FC4 request doesn't change`)
      expect(words(has('second'))).toBe(
        `${linked}there are two FC4 requests now, and one waits as a possible duplicate`
      )
    })
  })

  it('registered elsewhere: the request follows the registration, noted', () => {
    const fx = linkEffects(
      EMMA_GF,
      { ...EMMA_GF.candidates![0]!, request_session_cm_ids: [FC4] },
      names
    )
    expect(fx[1]).toEqual({
      sym: 'hand',
      lead: '',
      rest: 'The request follows the registration, Family Camp 4, not the Family Camp 2 the form chose',
      then: '→ noted "session differs from the answer"',
    })
  })

  it('on an ignored response: undoes the ignore first', () => {
    const fx = linkEffects(
      LIN,
      { ...EMMA_GF.candidates![0]!, camper_name: 'Lin Chen', session_cm_ids: [FC4A] },
      names
    )
    expect(fx[0]).toEqual({
      sym: 'ok',
      lead: 'Undoes the ignore',
      then: "→ it leaves Ignored; the log keeps Pat's ignore and your link",
    })
  })

  it('with no one to pick: leave it, or Ignore…', () => {
    expect(linkEffects(CASEY, null, names)).toEqual([
      {
        sym: 'hand',
        lead: '',
        rest: 'Nothing to link yet: leave it',
        then: '→ the hourly read links it once Casey Sam registers',
      },
      { sym: 'hand', lead: '', rest: 'A test or junk response: Ignore… instead' },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })
})

describe('gridRows (Form intake with the responses no person holds)', () => {
  const rows: FormIntakeRowOut[] = ROWS_2027
  const grid = gridRows(rows, [
    DANA,
    CASEY,
    LIN,
    response(),
    { ...HANNAH, match_status: 'superseded', row_key: '' },
  ])
  const keys = (list: readonly IntakeGridRow[]) => list.map((r) => r.key)

  it("keeps every Form intake row, then adds a row for each live response no person holds; a superseded one shows in its successor's Responses only", () => {
    expect(grid.length).toBe(rows.length + 3)
    expect(keys(grid.filter((r) => r.kind === 'response'))).toEqual([
      'response:resp-dana',
      'response:resp-casey',
      'response:resp-lin',
    ])
  })

  it('lists responses to link first (suggested, registered elsewhere, not registered), then the rows, then the ignored (mock v2 step 15)', () => {
    const order = gridRows(rows.slice(0, 1), [LIN, CASEY, EMMA_GF, DANA]).map((r) => r.key)
    expect(order).toEqual([
      'response:resp-dana',
      'response:resp-emma',
      'response:resp-casey',
      rows[0]!.key,
      'response:resp-lin',
    ])
  })

  it("opens a person's row onto their live response, never an older or newer one deleted in Google", () => {
    const row = { ...rows[0]!, key: ANA.row_key ?? '' }
    const live = {
      ...ANA,
      id: 'rec000000000011',
      response_id: 'resp-ana-2',
      submitted_at: '2026-11-12T18:00:00Z',
      form_status: 'live' as const,
      look_reasons: [],
    }
    for (const read of [
      [live, ANA],
      [ANA, live],
    ]) {
      const opened = gridRows([row], read).find((r) => r.kind === 'row')
      expect(
        opened?.kind === 'row' ? opened.forms.map((f) => f.response.response_id) : null
      ).toEqual(['resp-ana-2'])
    }
  })

  it('keeps a response whose row is not in the read as a row of its own, so it never vanishes', () => {
    const orphan = { ...response(), row_key: '1000099:1000991' }
    expect(gridRows([], [orphan]).map((r) => r.kind)).toEqual(['response'])
  })

  it('a row whose request was decided on an earlier response opens onto that one, the second flagged beside it', () => {
    const row = {
      ...rows[0]!,
      key: '1000018:1000181',
      became: [became({ form_change: JORDAN_CHANGE })],
    }
    const [g] = gridRows([row], [JORDAN_REPLACED, JORDAN_2])
    expect(g).toMatchObject({
      kind: 'row',
      forms: [
        { response: { response_id: 'resp-jordan' }, flagged: { response_id: 'resp-jordan-2' } },
      ],
    })
  })

  it('opens onto the response the request was decided on, not a later one it replaced, when three came', () => {
    const row = {
      ...rows[0]!,
      key: '1000018:1000181',
      became: [became({ form_change: { ...JORDAN_CHANGE, decided_response_id: 'resp-jordan' } })],
    }
    // The job points every older response at the newest: the first (decided on) and the second, both replaced by a third.
    const second = {
      ...JORDAN_2,
      id: 'rec000000000099',
      match_status: 'superseded' as const,
      superseded_by: 'resp-jordan-3',
    }
    const third = {
      ...JORDAN_2,
      id: 'rec000000000098',
      response_id: 'resp-jordan-3',
      submitted_at: '2026-11-11T18:00:00Z',
    }
    const first = { ...JORDAN_REPLACED, superseded_by: 'resp-jordan-3' }
    const [g] = gridRows([row], [third, second, first])
    expect(g).toMatchObject({
      kind: 'row',
      forms: [
        { response: { response_id: 'resp-jordan' }, flagged: { response_id: 'resp-jordan-3' } },
      ],
    })
  })

  it('attaches a linked response to its row by row key', () => {
    const linked = gridRows([{ ...rows[0]!, key: '1000009:1000091' }], [response()])
    expect(linked[0]).toMatchObject({
      kind: 'row',
      forms: [{ response: { response_id: 'resp-rachel' } }],
    })
  })

  describe('an adult with a form for each of two weekends', () => {
    const key = JORDAN.row_key ?? ''
    /** Women's Weekend, the newest of all, undecided. */
    const ww = response({
      id: 'rec000000000020',
      response_id: 'resp-jordan-ww',
      row_key: key,
      name_typed: 'Jordan Sam',
      submitted_at: '2026-11-12T18:00:00Z',
    })
    const row = (changes: ReadonlyArray<Partial<FormChangeOut>> = []): FormIntakeRowOut => ({
      ...rows[0]!,
      key,
      became: changes.map((c, i) =>
        became({
          request_id: `reqjordan00000${String(i)}`,
          form_change: { ...JORDAN_CHANGE, ...c },
        })
      ),
    })
    const formsOf = (r: FormIntakeRowOut, read: Parameters<typeof gridRows>[1]) => {
      const grid = gridRows([r], read)
      // Every response is on the person's row: none is a row of its own, so none is lost or doubled.
      expect(grid.map((g) => g.kind)).toEqual(['row'])
      return grid
        .flatMap((g) => (g.kind === 'row' ? g.forms : []))
        .map((f) => ({
          response: f.response.response_id,
          flagged: f.flagged?.response_id ?? null,
          change: f.change?.kind ?? null,
        }))
    }
    const plain = (id: string) => ({ response: id, flagged: null, change: null })

    it('holds both, the newest first', () => {
      expect(formsOf(row(), [ww, JORDAN])).toEqual([plain('resp-jordan-ww'), plain('resp-jordan')])
    })

    it('puts a flagged change on the form it came from, and leaves the other alone', () => {
      expect(
        formsOf(row([{ decided_response_id: 'resp-jordan' }]), [ww, JORDAN_2, JORDAN_REPLACED])
      ).toEqual([
        plain('resp-jordan-ww'),
        {
          response: 'resp-jordan',
          flagged: 'resp-jordan-2',
          change: 'changed_after_decision',
        },
      ])
    })

    it('a decided form staff linked is not superseded: the newer one still sits beside it, once', () => {
      const staff = { ...JORDAN, match_status: 'staff' as const }
      expect(formsOf(row([{ decided_response_id: 'resp-jordan' }]), [ww, JORDAN_2, staff])).toEqual(
        [
          plain('resp-jordan-ww'),
          {
            response: 'resp-jordan',
            flagged: 'resp-jordan-2',
            change: 'changed_after_decision',
          },
        ]
      )
    })

    it('two forms for one weekend, neither replaced (a staff link stands): both show', () => {
      const staff = { ...JORDAN, match_status: 'staff' as const }
      expect(formsOf(row(), [JORDAN_2, staff])).toEqual([
        plain('resp-jordan-2'),
        plain('resp-jordan'),
      ])
    })

    it('keeps the form a request was decided on when it is deleted in Google, after the live one', () => {
      const deleted = { ...JORDAN, form_status: 'deleted' as const }
      const change = { kind: 'deleted' as const, decided_response_id: 'resp-jordan' }
      expect(formsOf(row([change]), [ww, deleted])).toEqual([
        plain('resp-jordan-ww'),
        { response: 'resp-jordan', flagged: null, change: 'deleted' },
      ])
    })

    // The hourly read stops updating a response once it is deleted in Google, so the one a request was decided on can
    // still point at a response that was itself replaced since.
    const stranded = { ...JORDAN_REPLACED, form_status: 'deleted' as const, row_key: key }
    const second = { ...JORDAN_2, match_status: 'superseded' as const, row_key: '' }
    const third = {
      ...JORDAN_2,
      id: 'rec000000000022',
      response_id: 'resp-jordan-3',
      submitted_at: '2026-11-14T18:00:00Z',
      superseded: [],
    }

    it('a deleted decided form whose replacement was replaced too still prices, the newest beside it', () => {
      const change = { decided_response_id: 'resp-jordan' }
      expect(
        formsOf(row([change]), [third, ww, { ...second, superseded_by: 'resp-jordan-3' }, stranded])
      ).toEqual([
        { response: 'resp-jordan', flagged: 'resp-jordan-3', change: 'changed_after_decision' },
        plain('resp-jordan-ww'),
      ])
    })

    it('a decided form deleted in Google with the one that replaced it keeps its own change', () => {
      const change = { kind: 'deleted' as const, decided_response_id: 'resp-jordan' }
      expect(
        formsOf(row([change]), [ww, { ...JORDAN_2, form_status: 'deleted' as const }, stranded])
      ).toEqual([
        plain('resp-jordan-ww'),
        plain('resp-jordan-2'),
        { response: 'resp-jordan', flagged: null, change: 'deleted' },
      ])
    })

    it('each of two changes sits on its own form', () => {
      const wwOld = {
        ...ww,
        id: 'rec000000000021',
        response_id: 'resp-jordan-ww-1',
        match_status: 'superseded' as const,
        superseded_by: 'resp-jordan-ww',
        submitted_at: '2026-11-03T18:00:00Z',
      }
      expect(
        formsOf(
          row([
            { decided_response_id: 'resp-jordan-ww-1' },
            { decided_response_id: 'resp-jordan' },
          ]),
          [ww, JORDAN_2, JORDAN_REPLACED, wwOld]
        )
      ).toEqual([
        {
          response: 'resp-jordan-ww-1',
          flagged: 'resp-jordan-ww',
          change: 'changed_after_decision',
        },
        {
          response: 'resp-jordan',
          flagged: 'resp-jordan-2',
          change: 'changed_after_decision',
        },
      ])
    })

    it("claims nothing for a form the request was not decided on: that one is someone else's now", () => {
      const moved = { ...JORDAN, match_status: 'staff' as const, row_key: '1000099:1000991' }
      const grid = gridRows(
        [row([{ decided_response_id: 'resp-jordan' }]), { ...rows[1]!, key: '1000099:1000991' }],
        [ww, moved]
      )
      expect(grid[0]).toMatchObject({
        forms: [{ response: { response_id: 'resp-jordan-ww' }, flagged: null, change: null }],
      })
    })
  })

  it('puts responses to link in their own segment, ignored ones under All forms only', () => {
    const link = grid.filter((r) => inGridSegment(r, 'link'))
    expect(keys(link)).toEqual(['response:resp-dana', 'response:resp-casey'])
    expect(grid.filter((r) => inGridSegment(r, 'all')).length).toBe(grid.length)
    expect(inGridSegment(grid[grid.length - 1]!, 'look')).toBe(false)
  })

  it('counts each segment, the chip still narrowing only Form intake rows', () => {
    const counts = gridCounts(grid, false)
    expect(counts.link).toBe(2)
    expect(counts.all).toBe(grid.length)
    expect(gridCounts(grid, true).link).toBe(0)
  })
})

describe('becameFlag', () => {
  it('a response deleted in Google says so, as the approved mock does', async () => {
    const { becameFlag } = await import('./adultFormModel')
    const flag = becameFlag(
      became({
        form_change: {
          kind: 'deleted',
          cause: 'deleted_in_google',
          at: '2026-11-11T18:00:00Z',
          reviewed: false,
        },
      })
    )
    expect(flag?.words).toBe('response deleted in Google')
    expect(flag?.title).toMatch(
      /^The adult aid form response this request was priced from was deleted in Google on Nov 11\. /
    )
    expect(
      becameFlag(
        became({
          form_change: { kind: 'deleted', cause: 'deleted_in_google', at: '', reviewed: false },
        })
      )?.title
    ).toMatch(/^The adult aid form response this request was priced from was deleted in Google\. /)
  })

  it('a response staff ignored or linked to someone else reads "response no longer linked"', async () => {
    const { becameFlag } = await import('./adultFormModel')
    const flag = becameFlag(
      became({ form_change: { kind: 'deleted', cause: 'unlinked', at: '', reviewed: false } })
    )
    expect(flag?.words).toBe('response no longer linked')
    expect(flag?.title).toMatch(
      /^The adult aid form response this request was priced from is no longer linked to it: it was ignored, or linked to someone else\. /
    )
    expect(flag?.title).not.toContain('deleted in Google')
  })

  it('with no cause (an older read), neutral words that never claim Google deleted it', async () => {
    const { becameFlag } = await import('./adultFormModel')
    const flag = becameFlag(became({ form_change: { kind: 'deleted', at: '', reviewed: false } }))
    expect(flag?.words).toBe('response no longer linked')
    expect(
      becameFlag(
        became({ form_change: { kind: 'deleted', at: '2026-11-11T18:00:00Z', reviewed: false } })
      )?.title
    ).toContain('no longer linked to it since Nov 11')
  })
})

describe('became helpers stay compatible with 2026 rows (no source, no flags)', () => {
  it('a 2026 became has no adult-form flag', async () => {
    const { becameFlag } = await import('./adultFormModel')
    expect(becameFlag(became({}))).toBeNull()
  })
})

describe('the segments with Responses to link (mock v2 step 5)', () => {
  it('puts Responses to link second, titled as the mock does', async () => {
    const { GRID_SEGMENTS } = await import('./adultFormModel')
    expect(GRID_SEGMENTS.map((s) => s.label)).toEqual([
      'Needs a look',
      'Responses to link',
      'Registration ask only',
      'All forms',
    ])
    expect(GRID_SEGMENTS[0]?.title).toContain(
      'an adult aid form response deleted in Google or no longer linked'
    )
    expect(GRID_SEGMENTS[1]?.title).toContain('Link… or Ignore… each')
    // No request is ever made from an amount typed at registration (owner 2026-12-25): nothing to review.
    expect(GRID_SEGMENTS[0]?.title).not.toContain('registration ask')
    expect(GRID_SEGMENTS[3]?.title).toContain('Ignored responses show here, with the reason')
  })

  it('reads ?show=link, and the default otherwise', async () => {
    const { readGridSegment } = await import('./adultFormModel')
    expect(readGridSegment('link')).toBe('link')
    expect(readGridSegment('reg')).toBe('reg')
    expect(readGridSegment(null)).toBe('look')
    expect(readGridSegment('nope', true)).toBe('all')
  })
})

describe('gridFooterWords (a response with no person counts as its own family)', () => {
  it('counts rows and families, a response no person holds as one each', async () => {
    const { gridFooterWords, gridRows: build } = await import('./adultFormModel')
    expect(gridFooterWords(build([], [DANA, CASEY]))).toBe('2 rows · 2 families')
  })
})

const PROGRAMS = { family_camp: 'Family Camp' }

describe('responseAsked (Form asked for a response no person holds: the weekend chosen and its ask)', () => {
  it('names the weekend the short way, no program prefix (callout 2)', async () => {
    const { responseAsked } = await import('./adultFormModel')
    expect(responseAsked(DANA, names, PROGRAMS).main).toBe('Family Camp 4 · $600')
    expect(responseAsked(DANA, names, PROGRAMS).title).toBe(
      'Family Camp “Family Camp 4: Labor Day (Sep 3-6)” · $600 · the adult aid form (the Google form)'
    )
  })

  it('a choice that names no session keeps what was typed; an unread ask is unknown, never $0', async () => {
    const { responseAsked } = await import('./adultFormModel')
    const odd = { ...DANA, weekend_session_cm_id: 0, ask: null }
    expect(responseAsked(odd, names, PROGRAMS).main).toBe(
      'Family Camp 4: Labor Day (Sep 3-6) · ask unknown'
    )
  })
})
