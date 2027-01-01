/**
 * An adult aid form that is already linked (owner 2026-12-23): which of a row's forms can be linked to someone else or
 * ignored, and what the panel and the two editors say becomes of the request it made. The outcome is the server's own
 * (`request.if_unlinked`). Fictional data (adultFormFixtures).
 */
import { describe, expect, it } from 'vitest'

import {
  ADULT_SESSIONS,
  ANA,
  CASEY,
  DANA_LINK,
  JORDAN,
  JORDAN_2,
  JORDAN_CHANGE,
  JORDAN_REPLACED,
  LIN,
  response,
  WW,
} from './adultFormFixtures'
import { gridRows, ignoreEffects, linkEffects, type RowForm } from './adultFormModel'
import { intakeRow } from './intakeFixtures'
import { sessionIndex } from './intakeModel'
import type { FormResponseOut } from './intakeTypes'
import { formFixes, ignoredStatus, unlinkedWords, unlinkLine } from './linkedForm'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const names = sessionIndex(ADULT_SESSIONS, 2027)
const NAME = 'Rachel Garcia'
type Outcome = NonNullable<FormResponseOut['request']>['if_unlinked']
const made = (if_unlinked: Outcome, over: Partial<FormResponseOut> = {}, session = WW) =>
  response({
    request: { request_id: 'reqrachel000001', session_cm_id: session, if_unlinked },
    ...over,
  })
const form = (response_: FormResponseOut, over: Partial<RowForm> = {}): RowForm => ({
  response: response_,
  flagged: null,
  change: null,
  ...over,
})
const fixesOf = (f: RowForm) =>
  formFixes(f).map((x) => [x.response.response_id, x.link, x.ignore, x.sent])

describe('which form can be changed', () => {
  it('a linked one takes both, however it was linked', () => {
    expect(fixesOf(form(made('withdrawn')))).toEqual([['resp-rachel', true, true, '']])
    expect(fixesOf(form(made('kept', { match_status: 'staff' })))).toEqual([
      ['resp-rachel', true, true, ''],
    ])
  })

  it('a flagged second one is the linked one: the first it replaced takes neither, and the day says which', () => {
    const f = form(JORDAN_REPLACED, { flagged: JORDAN_2, change: JORDAN_CHANGE })
    expect(fixesOf(f)).toEqual([['resp-jordan-2', true, true, 'Nov 10']])
  })

  it('two that staff linked each take both', () => {
    const f = form({ ...JORDAN, match_status: 'staff' }, { flagged: JORDAN_2 })
    expect(fixesOf(f)).toEqual([
      ['resp-jordan', true, true, 'Nov 4'],
      ['resp-jordan-2', true, true, 'Nov 10'],
    ])
  })

  it('one deleted in Google makes no request for anyone, so only Ignore…, and only while that does something', () => {
    const deleted = (outcome: Outcome) => fixesOf(form(made(outcome, { form_status: 'deleted' })))
    expect(deleted('withdrawn')).toEqual([['resp-rachel', false, true, '']])
    expect(deleted('repriced')).toEqual([['resp-rachel', false, true, '']])
    expect(deleted('kept')).toEqual([])
    expect(deleted('unchanged')).toEqual([])
    expect(fixesOf(form(ANA))).toEqual([])
  })

  it('an ignored one takes neither', () => {
    expect(fixesOf(form({ ...LIN, form_status: 'deleted' }))).toEqual([])
  })
})

describe('the line under the two buttons', () => {
  const line = (r: FormResponseOut) => unlinkLine(formFixes(form(r))[0]!, names)

  it('no decision yet: the request is withdrawn', () => {
    expect(line(made('withdrawn'))).toBe(
      'Either one withdraws the WW request it made: no decision on it yet.'
    )
  })

  it('after a decision: kept as decided, and flagged', () => {
    expect(line(made('kept'))).toBe(
      'The WW request it made has a decision, so either one keeps it as it is and flags it.'
    )
  })

  it('an earlier form of theirs makes the request again', () => {
    expect(line(made('repriced'))).toBe(
      'Either one puts the WW request back on their earlier form: no decision on it yet.'
    )
  })

  it('a request priced from another form of theirs does not change', () => {
    expect(line(made('unchanged'))).toBe(
      'The WW request is priced from their other form, so neither one changes it.'
    )
  })

  it('no request yet', () => {
    expect(line(response())).toBe('It has made no request yet.')
  })

  it('only Ignore… offered: the line names it', () => {
    expect(line(made('withdrawn', { form_status: 'deleted' }))).toBe(
      'Ignore… withdraws the WW request it made: no decision on it yet.'
    )
    expect(line(made('repriced', { form_status: 'deleted' }))).toBe(
      'Ignore… puts the WW request back on their earlier form: no decision on it yet.'
    )
  })

  it('a request whose session is unclear has no name to give', () => {
    expect(line(made('withdrawn', {}, 0))).toBe(
      'Either one withdraws the request it made: no decision on it yet.'
    )
  })
})

describe('what Ignore… says of a linked form', () => {
  const says = (r: FormResponseOut) => ignoreEffects(r, { name: NAME, names })

  it('before a decision', () => {
    expect(says(made('withdrawn'))).toEqual([
      {
        sym: 'ok',
        lead: "Leaves Rachel Garcia's row",
        then: '→ All forms shows it as Ignored, with your reason',
      },
      { sym: 'ok', lead: "Withdraws Rachel Garcia's WW request", then: '→ no decision on it yet' },
      { sym: 'ok', lead: '', rest: 'Never matched again', then: '→ Link… on its row undoes it' },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  it('after a decision', () => {
    expect(says(made('kept'))[1]).toEqual({
      sym: 'hand',
      lead: "Keeps Rachel Garcia's WW request as decided",
      then: '→ flagged “response no longer linked” until Mark Reviewed',
    })
  })

  it('with an earlier form, with another form, with no request', () => {
    expect(says(made('repriced'))[1]).toEqual({
      sym: 'ok',
      lead: "Puts Rachel Garcia's WW request back on their earlier form",
      then: '→ no decision on it yet',
    })
    expect(says(made('unchanged'))[1]).toEqual({
      sym: 'info',
      lead: '',
      rest: "Rachel Garcia's WW request doesn't change",
      then: '→ it is priced from their other form',
    })
    expect(says(response())[1]).toEqual({
      sym: 'info',
      lead: '',
      rest: 'It has made no request yet',
    })
  })

  // Its row has no Link… for it, and linked again it would make no request: the one ignore the page can't take back.
  const NO_UNDO = { sym: 'hand', lead: '', rest: "Can't be undone: Google no longer has the form" }

  it("one deleted in Google stays on the row, marked Ignored, and that can't be undone", () => {
    expect(says(made('withdrawn', { form_status: 'deleted' }))).toEqual([
      { sym: 'ok', lead: "Withdraws Rachel Garcia's WW request", then: '→ no decision on it yet' },
      { sym: 'info', lead: '', rest: "The form stays on Rachel Garcia's row, marked Ignored" },
      NO_UNDO,
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  it('one deleted in Google with an earlier form for the weekend leaves the row: the earlier one shows', () => {
    const deleted = made('repriced', {
      form_status: 'deleted',
      submitted_at: '2026-11-10T17:00:00Z',
    })
    expect(says(deleted)).toEqual([
      {
        sym: 'ok',
        lead: "Puts Rachel Garcia's WW request back on their earlier form",
        then: '→ no decision on it yet',
      },
      {
        sym: 'info',
        lead: '',
        rest: 'The form no longer shows: their earlier one takes its place',
      },
      NO_UNDO,
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
    // What the grid does once it is saved.
    const key = '1000009:1000091'
    const row = intakeRow({ key, became: [] })
    const earlier = response({ response_id: 'resp-rachel-0', row_key: key })
    const [shown] = gridRows(
      [row],
      [{ ...deleted, match_status: 'ignored', row_key: key }, earlier]
    )
    expect(shown?.kind === 'row' && shown.forms.map((f) => f.response.response_id)).toEqual([
      'resp-rachel-0',
    ])
  })

  it('a response no person holds reads as before', () => {
    expect(ignoreEffects(CASEY)[0]?.lead).toBe('Leaves Responses to link')
  })
})

describe('what Link to Someone Else… says', () => {
  const dana = { ...DANA_LINK.candidates![0]!, request_session_cm_ids: [WW] }
  const held = { name: NAME, names }

  it("the new person's request, then what becomes of the old one", () => {
    expect(linkEffects(made('withdrawn'), dana, names, false, held)).toEqual([
      {
        sym: 'ok',
        lead: 'Links the response to Dana Okafor',
        then: "→ makes the WW request, asking $400, priced from this form's own figures",
      },
      { sym: 'ok', lead: "Withdraws Rachel Garcia's WW request", then: '→ no decision on it yet' },
      {
        sym: 'ok',
        lead: '',
        rest: 'The hourly read never re-matches it',
        then: '→ a wrong link is fixed with Link to Someone Else… in their opened row',
      },
      { sym: 'info', lead: '', rest: 'Logged with your name' },
    ])
  })

  it('to someone who already has a request: what changes on both', () => {
    const request = { session_cm_id: WW, ask: 300, ask_after: 400, if_linked: 'repriced' as const }
    expect(linkEffects(made('withdrawn'), { ...dana, request }, names, false, held)).toEqual([
      {
        sym: 'ok',
        lead: "Changes Dana Okafor's WW request from $300 to $400",
        then: '→ priced from this form, not their earlier one',
      },
      { sym: 'ok', lead: "Withdraws Rachel Garcia's WW request", then: '→ no decision on it yet' },
    ])
  })

  it('no one picked: it stays where it is until someone is, whether or not others tie', () => {
    for (const tied of [false, true])
      expect(linkEffects(made('kept'), null, names, tied, held)).toEqual([
        {
          sym: 'hand',
          lead: '',
          rest: "Pick who it belongs to: until then it stays Rachel Garcia's",
          then: '→ not listed? Search under Someone else',
        },
        { sym: 'hand', lead: '', rest: 'A test or junk response: Ignore… instead' },
        { sym: 'info', lead: '', rest: 'Logged with your name' },
      ])
  })
})

describe("the toolbar's words once it is off its person", () => {
  it('Ignore… saved: where the response shows now, which for one deleted in Google is still its row', () => {
    expect(ignoredStatus(made('withdrawn'))).toBe(
      "✓ Ignored “Rachel Garcia”'s response: All forms shows it, never matched again"
    )
    expect(ignoredStatus(made('withdrawn', { form_status: 'deleted' }))).toBe(
      "✓ Ignored “Rachel Garcia”'s response, deleted in Google"
    )
  })

  it('say what became of the request, and nothing when nothing did', () => {
    expect(unlinkedWords(made('withdrawn'), NAME, names)).toBe(
      ". Rachel Garcia's WW request is withdrawn"
    )
    expect(unlinkedWords(made('kept'), NAME, names)).toBe(
      ". Rachel Garcia's WW request is kept as decided, and flagged"
    )
    expect(unlinkedWords(made('repriced'), NAME, names)).toBe(
      ". Rachel Garcia's WW request goes back to their earlier form"
    )
    expect(unlinkedWords(made('unchanged'), NAME, names)).toBe('')
    expect(unlinkedWords(response(), NAME, names)).toBe('')
  })
})
