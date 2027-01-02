import { describe, expect, it } from 'vitest'
import { makeNotePair, makePair, makeSide, TOBIAS, WALTER } from '../../test/opposedRequests'
import type { OpposedAges } from '../../services/solver'
import {
  agesSentence,
  answerLabel,
  declinedSides,
  leftWords,
  optimizeSentence,
  settledWords,
  warningSentence,
} from './opposedWords'

describe('what a row says Optimize will do', () => {
  it.each([
    [makePair(), 'Optimize keeps them apart, unless a family would then get none of its wishes.'],
    [
      makePair({
        code: 'neither',
        sides: [
          makeSide('w', 'bunk_with', 'bunk_request_form', { unused: true }),
          makeSide('a', 'not_bunk_with', 'bunk_request_form', { unused: true }),
        ],
      }),
      "Optimize uses neither of Tobias's two answers until you decline one.",
    ],
    [
      makePair({ code: 'likely_together' }),
      'Optimize will most likely put them together: a note is advice.',
    ],
    [
      makePair({ code: 'likely_apart' }),
      'Optimize will most likely keep them apart: a note is advice.',
    ],
    [makePair({ code: 'one_of_two' }), 'Optimize can keep only one of the two.'],
    [
      makePair({ friend_group: 7 }),
      "Staff's line says apart, the friend group says together: Optimize can't do both.",
    ],
    [
      makePair({ code: 'likely_apart', friend_group: 7 }),
      'They are in one friend group. Optimize keeps them together unless you let it split groups.',
    ],
    [
      makePair({ code: 'locked', friend_group: 7 }),
      'Optimize uses neither answer while one of them is in a locked cabin.',
    ],
  ])('%#', (pair, words) => {
    expect(optimizeSentence(pair)).toBe(words)
  })

  it("warns only where staff's line stands", () => {
    const words =
      "As long as staff's line stands, Optimize may have to loosen its rules for the whole board."
    expect(warningSentence(makePair())).toBe(words)
    expect(warningSentence(makePair({ code: 'neither' }))).toBeNull()
    expect(warningSentence(makePair({ code: 'locked' }))).toBeNull()
    expect(warningSentence(makePair(), 'bunk_with')).toBeNull()
    expect(warningSentence(makePair(), 'not_bunk_with')).toBe(words)
  })

  it('warns that a pair settled as apart still stands in one friend group', () => {
    const pair = makeNotePair({ friend_group: 3 })
    expect(warningSentence(pair, 'not_bunk_with')).toBe(
      'They are still in one friend group. Optimize keeps them together unless you let it split groups.'
    )
    expect(warningSentence(pair, 'bunk_with')).toBeNull()
  })
})

it('says on whose record an answer stands', () => {
  const [wish, field] = makePair().sides
  expect(answerLabel(wish!, wish!.answers[0]!, [TOBIAS, WALTER], 2026)).toBe(
    "Tobias's form, Apr 21"
  )
  expect(answerLabel(field!, field!.answers[0]!, [TOBIAS, WALTER], 2026)).toBe(
    'Do NOT Share Bunk With, on Tobias, Apr 24'
  )
  const note = makeNotePair().sides[1]!
  expect(note.answers.map((answer) => answerLabel(note, answer, [TOBIAS, WALTER], 2026))).toEqual([
    'Bunking Notes, on Walter, Jun 12',
    'Bunking Notes, on Walter, Apr 7, 2025',
    'Bunking Notes, on Walter, no date',
  ])
})

it('gives two campers with the same first name their whole names', () => {
  const campers = [TOBIAS, { ...WALTER, name: 'Tobias Ravenscroft' }]
  const pair = makePair({
    campers,
    sides: [
      ...makePair().sides,
      makeSide('his', 'bunk_with', 'bunk_request_form', { requester_cm_id: WALTER.cm_id }),
    ],
  })
  const field = pair.sides[1]!
  expect(answerLabel(field, field.answers[0]!, campers, 2026)).toBe(
    'Do NOT Share Bunk With, on Tobias Jaramillo, Apr 24'
  )
  expect(settledWords(pair, 'not_bunk_with')).toBe(
    "Tobias Jaramillo's wish and Tobias Ravenscroft's wish declined, just now by you."
  )
})

it('declines the other side, and says which', () => {
  const pair = makePair({
    sides: [
      ...makePair().sides,
      makeSide('note', 'not_bunk_with', 'internal_notes'),
      makeSide('his', 'bunk_with', 'bunk_request_form', { requester_cm_id: WALTER.cm_id }),
    ],
  })
  expect(declinedSides(pair, 'bunk_with').map((side) => side.request_id)).toEqual(['field', 'note'])
  expect(settledWords(pair, 'bunk_with')).toBe(
    "Staff's line and the note declined, just now by you."
  )
  expect(declinedSides(pair, 'not_bunk_with').map((side) => side.request_id)).toEqual([
    'wish',
    'his',
  ])
  expect(settledWords(pair, 'not_bunk_with')).toBe(
    "Tobias's wish and Walter's wish declined, just now by you."
  )
})

describe('a pair left as it is', () => {
  const left = { by: 'Robin Thistlewood', day: '2026-06-03' }

  it('declines nothing', () => {
    expect(declinedSides(makePair(), 'left')).toEqual([])
  })

  it('says who left it and when, with the year only when it is not this season', () => {
    expect(leftWords(makePair({ left }), false, 2026)).toBe('By Robin Thistlewood, Jun 3.')
    expect(leftWords(makePair({ left: { ...left, day: '2025-11-20' } }), false, 2026)).toBe(
      'By Robin Thistlewood, Nov 20, 2025.'
    )
    expect(leftWords(makePair({ left }), true, 2026)).toBe('Just now by you.')
  })

  it('says when Optimize then uses neither', () => {
    const pair = makePair({ code: 'neither', left })
    expect(leftWords(pair, true, 2026)).toBe('Optimize uses neither, just now by you.')
    expect(leftWords(pair, false, 2026)).toBe('By Robin Thistlewood, Jun 3. Optimize uses neither.')
  })

  it("warns only while staff's line stands: the friend group is no surprise, nobody was kept apart", () => {
    expect(warningSentence(makePair(), 'left')).toMatch(/^As long as staff's line stands/)
    expect(warningSentence(makeNotePair({ friend_group: 3 }), 'left')).toBeNull()
  })
})

it('says which of older and younger counts', () => {
  const ages = (over: Partial<OpposedAges>, ...sources: string[]): OpposedAges => ({
    camper: TOBIAS,
    sides: sources.map((source) => makeSide(source, 'age_preference', source)),
    code: 'form_counts',
    friend_first: false,
    ...over,
  })
  expect(agesSentence(ages({}, 'bunk_request_form', 'socialize_with'))).toBe(
    'The form counts, not the dropdown.'
  )
  expect(agesSentence(ages({}, 'bunk_request_form', 'socialize_with', 'bunking_notes'))).toBe(
    'The form counts, not the dropdown or the note.'
  )
  expect(agesSentence(ages({ code: 'none_counts' }, 'socialize_with', 'internal_notes'))).toBe(
    'Optimize uses neither.'
  )
  expect(
    agesSentence(
      ages({ code: 'none_counts', friend_first: true }, 'bunk_request_form', 'bunking_notes')
    )
  ).toBe('Optimize uses neither. Their friend requests come first.')
})
