import { describe, expect, it } from 'vitest'

import { camper, request, SESSION_ID } from '../../test/requestsBench'
import {
  ask,
  bare,
  isFirst,
  isFound,
  kindredSays,
  makeBook,
  noteWord,
  opposite,
  stands,
  titleOf,
  type Req,
} from './model'

const GRETA = camper(1, 'Greta Nakagawa', { school: 'Bluestem Elementary' })
const CAMILLE = camper(2, 'Camille Yilmaz')
const CAMILLE_F = camper(3, 'Camille Finch', { school: 'Bluestem Elementary' })
const DIEGO = camper(4, 'Diego Kingsolver', { gender: 'M' })
const THEO = camper(5, 'Theodore Winterbourne', { preferred_name: 'Teddy', gender: 'M', grade: 8 })
const SOREN = camper(6, 'Søren Østergaard', { gender: 'M' })
const ALL = [GRETA, CAMILLE, CAMILLE_F, DIEGO, THEO, SOREN]

const book = (requests: Req[], more: Partial<Parameters<typeof makeBook>[0]> = {}) =>
  makeBook({
    requests,
    people: new Map(ALL.map((p) => [p.cm_id, p])),
    here: new Map(ALL.map((p) => [p.cm_id, p])),
    places: new Map(),
    cabins: new Map(),
    session: 'Session 2',
    sessionId: SESSION_ID,
    ...more,
  })

describe('who may be meant', () => {
  const who = (written: string, asker = 1, extra: Req[] = []) => {
    const r = request(asker, { requested_person_name: written })
    const b = book([r, ...extra])
    return { asked: ask(r, b), title: titleOf(r, ask(r, b), b) }
  }

  it('offers everybody with the first name, the one from the same school first and green', () => {
    const { asked, title } = who('Camille')
    expect(asked.choices.map((c) => [c.key, c.label, c.strong])).toEqual([
      ['1', 'Camille Finch', true],
      ['2', 'Camille Yilmaz', false],
    ])
    expect(asked.short).toBe('2 fit')
    expect(title).toBe('Which Camille does Greta Nakagawa mean?')
  })
  it('goes by the first letter of the last name', () => {
    expect(who('Camille Y').asked.choices.map((c) => c.label)).toEqual(['Camille Yilmaz'])
  })
  it('finds a called name, a name with an accent and one typed a letter off', () => {
    expect(who('teddy').asked.choices.map((c) => c.label)).toEqual(['Theodore Winterbourne'])
    expect(who('Soren Ostergard').asked.choices.map((c) => c.label)).toEqual(['Søren Østergaard'])
    expect(who('Camile Yilmas').asked.choices.map((c) => c.label)).toEqual(['Camille Yilmaz'])
  })
  it('finds a first name typed a letter off when no last name was given', () => {
    expect(who('Camile').asked.choices.map((c) => c.label)).toEqual([
      'Camille Finch',
      'Camille Yilmaz',
    ])
  })
  it('finds a camper by the last name alone, or with the first letter in front', () => {
    expect(who('Yilmaz').asked.choices.map((c) => c.label)).toEqual(['Camille Yilmaz'])
    expect(who('C. Finch').asked.choices.map((c) => c.label)).toEqual(['Camille Finch'])
    expect(who('D. Finch').asked.choices).toEqual([])
  })
  it('never offers the camper who asks', () => {
    expect(who('Camille', 2).asked.choices.map((c) => c.label)).toEqual(['Camille Finch'])
  })
  it('passes over the number in front of a name', () => {
    expect(bare('2. Camille')).toBe('Camille')
    expect(bare('3) Camille')).toBe('Camille')
    expect(who('2. Camille Y').title).toContain('“Camille Y”')
  })
  it('says nobody fits only once the campers are read', () => {
    const r = request(1, { requested_person_name: 'Bruno' })
    const read = book([r])
    expect(ask(r, read).short).toBe('nobody')
    expect(titleOf(r, ask(r, read), read)).toBe(
      'Greta Nakagawa asked for “Bruno”. Nobody in Session 2 fits.'
    )
    const loading = book([r], { here: undefined })
    expect(ask(r, loading).short).toBe('')
    expect(titleOf(r, ask(r, loading), loading)).toBe('Greta Nakagawa asked for “Bruno”.')
  })
  it('puts one who asked back before one from the same school', () => {
    const back = request(2, { requestee_id: 1, status: 'resolved' })
    const cabins = new Map([
      [1, 'Session 2|G-5'],
      [2, 'Session 2|G-5'],
    ])
    const r = request(1, { requested_person_name: 'Camille' })
    const [best] = ask(r, book([r, back], { cabins })).choices
    expect(best?.label).toBe('Camille Yilmaz')
    expect(best?.clues.map((c) => c.text)).toEqual([
      'asked for Greta too',
      'same cabin last summer',
    ])
  })
})

describe('a camper Kindred found, but not for sure', () => {
  const sure = (more: Partial<Req>, extra = {}) => {
    const r = request(1, { requestee_id: 2, ...more })
    const b = book([r], extra)
    return { asked: ask(r, b), title: titleOf(r, ask(r, b), b) }
  }
  it('asks whether the words mean that camper', () => {
    expect(sure({ source_fragment: 'Cami' }).title).toBe(
      'Greta Nakagawa asked for “Cami”. Is that Camille Yilmaz?'
    )
    expect(sure({ requested_person_name: 'camille yilmaz' }).title).toBe(
      'Greta Nakagawa asked for Camille Yilmaz. The right camper?'
    )
    expect(sure({ request_type: 'not_bunk_with' }).title).toBe(
      'Keep Greta Nakagawa apart from Camille Yilmaz?'
    )
  })
  it('warns of a boy and a girl, and leaves the button white', () => {
    const { asked } = sure({ requestee_id: 4 })
    expect(asked.short).toBe('boy, girl')
    expect(asked.choices[0]?.strong).toBe(false)
  })
  it('does not warn of it when the two are to be kept apart', () => {
    expect(sure({ requestee_id: 4, request_type: 'not_bunk_with' }).asked.short).toBe('')
  })
  it('warns of two grades apart, not of one', () => {
    const inGrade = (grade: number) => {
      const here = new Map([GRETA, { ...CAMILLE, grade }].map((p) => [p.cm_id, p]))
      return sure({}, { here, people: here }).asked.choices[0]?.clues.map((c) => c.text)
    }
    expect(inGrade(6)).toEqual([])
    expect(inGrade(7)).toEqual(['2 grades apart'])
  })
  it('warns of no grades when one of the two has none', () => {
    const none = { ...CAMILLE, grade: 0, grade_name: '' }
    const here = new Map([GRETA, none].map((p) => [p.cm_id, p]))
    expect(sure({}, { here, people: here }).asked.choices[0]?.clues).toEqual([])
  })
  it('does not warn of it inside one all-gender cabin', () => {
    const ag = (p: typeof GRETA) => ({ ...p, session_cm_id: 99 })
    const here = new Map([GRETA, DIEGO].map((p) => [p.cm_id, ag(p)]))
    expect(sure({ requestee_id: 4 }, { here }).asked.short).toBe('')
  })
  it('says where a camper is who is not in the session', () => {
    const here = new Map([[1, GRETA]])
    const at = (place?: string) =>
      sure({}, { here, places: new Map(place === undefined ? [] : [[2, place]]) }).asked
    expect(at('Session 3').short).toBe('in S3')
    expect(at('').short).toBe('not enrolled')
    expect(at('waitlist').short).toBe('waitlist')
    expect(at().short).toBe('')
    // Not read yet, or not readable: nothing speaks against it, and nothing for it either.
    expect(at().choices[0]?.strong).toBe(false)
  })
  it('names what changed when enrollment did', () => {
    const { asked, title } = sure({ disposition_reason: 'target_waitlisted' })
    expect([asked.kind, asked.short]).toEqual(['changed', 'waitlist'])
    expect(title).toBe('Greta Nakagawa asked for Camille Yilmaz, who is on the waitlist')
  })
})

it('asks an age request which way, with the one it leans to in green', () => {
  const r = request(1, {
    request_type: 'age_preference' as Req['request_type'],
    age_preference_target: 'younger',
  })
  expect(ask(r, book([r])).choices.map((c) => [c.key, c.label, c.strong])).toEqual([
    ['1', 'Older kids', false],
    ['2', 'Younger kids', true],
  ])
})

describe('what counts first', () => {
  const from = (source_field: string, source_fields = [source_field]) =>
    request(1, { source_field, source_fields })
  it('is the form, what the family told us and staff’s field; a note is not', () => {
    for (const field of ['bunk_request_form', 'manual', 'staff_not_bunk_with']) {
      expect(isFirst(from(field), book([])), field).toBe(true)
    }
    const note = from('bunking_notes')
    expect(isFirst(note, book([note]))).toBe(false)
    expect(noteWord(note)).toBe('note')
    expect(isFirst(from('bunking_notes', ['bunking_notes', 'manual']), book([]))).toBe(true)
  })
  it('is the age checkbox only when the family wrote no form', () => {
    const box = from('socialize_with')
    expect(isFirst(box, book([box]))).toBe(true)
    expect(isFirst(box, book([box, from('bunk_request_form')]))).toBe(false)
    expect(noteWord(box)).toBe('')
  })
})

it('finds the opposite request between two campers, from either side', () => {
  const friend = request(1, { requestee_id: 2 })
  const apart = request(2, {
    requestee_id: 1,
    request_type: 'not_bunk_with' as Req['request_type'],
  })
  const other = request(2, {
    requestee_id: 4,
    request_type: 'not_bunk_with' as Req['request_type'],
  })
  expect(opposite(friend, book([friend, apart, other]))).toEqual([apart])
})

describe('where a request stands', () => {
  it('says who and the day its status changed, never the day of the last save', () => {
    const changed = { status_changed_at: '2027-06-04T02:00:00Z' } // June 3 in camp
    expect(
      stands(request(1, { status: 'resolved', staff_touched: true, metadata: changed }))
    ).toEqual({ tone: 'ok', label: 'Approved', words: 'by staff, Jun 3' })
    expect(stands(request(1, { status: 'resolved' })).words).toBe('by Kindred, May 14')
  })
  it('leaves the day out where it was never kept', () => {
    expect(stands(request(1, { status: 'declined', staff_touched: true })).words).toBe('by staff')
  })
  const declined = (disposition_reason: string, more: Partial<Req> = {}) =>
    stands(request(1, { status: 'declined', disposition_reason, ...more })).words
  it('says why Kindred declined it, and no old reason on what staff declined', () => {
    expect(declined('session_mismatch')).toBe('by Kindred, May 14: different sessions')
    expect(declined('stale_dated_note', { staff_touched: true })).toBe('by staff')
  })
  it('says so too when the nightly job declined what staff had approved', () => {
    const overnight = {
      staff_touched: true,
      metadata: { status_changed_at: '2027-06-04T10:00:00Z' },
    }
    expect(declined('target_not_attending', overnight)).toBe('by Kindred, Jun 4: not attending')
    expect(declined('session_mismatch', overnight)).toBe('by Kindred, Jun 4: different sessions')
  })
  it('says since when it waits, and that it waits again', () => {
    expect(stands(request(1)).words).toBe('since May 14')
    const again = { metadata: { status_changed_at: '2027-06-04T20:00:00Z' } }
    expect(stands(request(1, again)).words).toBe('again since Jun 4')
  })
})

it('repeats Kindred’s note only when it says something, and how sure only of an open guess', () => {
  const r = { requestee_id: 2, parse_notes: 'Direct bunk request' }
  expect(kindredSays(request(1, r))).toEqual({ sure: '80% sure', note: '' })
  expect(kindredSays(request(1, { ...r, confidence_score: 1 }))).toBeUndefined()
  expect(kindredSays(request(1, { ...r, staff_touched: true }))).toBeUndefined()
  expect(kindredSays(request(1, { parse_notes: 'No last name given.' }))).toEqual({
    sure: '',
    note: 'No last name given.',
  })
})

it('searches by the start of any name, of one camper or of a pair', () => {
  expect(isFound('gret', GRETA)).toBe(true)
  expect(isFound('reta', GRETA)).toBe(false)
  expect(isFound('greta cami', GRETA, CAMILLE)).toBe(true)
  expect(isFound('greta diego', GRETA, CAMILLE)).toBe(false)
  expect(isFound('ostergaard', SOREN)).toBe(true)
  expect(isFound('Theodore "Teddy" Winterbourne', THEO)).toBe(true)
})
