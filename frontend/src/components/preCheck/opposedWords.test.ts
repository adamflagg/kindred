import { describe, expect, it } from 'vitest'
import { makeNotePair, makePair, makeSide, TOBIAS, WALTER } from '../../test/opposedRequests'
import type { OpposedAges } from '../../services/solver'
import {
  agesSentence,
  answerLabel,
  closedLine,
  declinedSides,
  flat,
  optimizeSentence,
  settledWords,
  staffLine,
  warningSentence,
  type PairAnswer,
} from './opposedWords'

describe('what a row says Optimize will do', () => {
  it.each([
    [makePair(), 'If you leave it: apart, unless a family would then get nothing it asked for.'],
    [
      makePair({
        code: 'neither',
        sides: [
          makeSide('w', 'bunk_with', 'bunk_request_form', { unused: true }),
          makeSide('a', 'not_bunk_with', 'bunk_request_form', { unused: true }),
        ],
      }),
      "If you leave it: neither of Tobias's two answers counts.",
    ],
    [
      makePair({ code: 'likely_together' }),
      'If you leave it: most likely together, because a note is only advice.',
    ],
    [
      makePair({ code: 'likely_apart' }),
      'If you leave it: most likely apart, because a note is only advice.',
    ],
    [makePair({ code: 'one_of_two' }), 'If you leave it: Optimize can keep only one of the two.'],
    [
      makePair({ friend_group: 7 }),
      "Staff's answer says apart, the friend group says together: Optimize can't do both.",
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

  it("warns only where staff's “not bunk with” stands", () => {
    const words =
      "While staff's “not bunk with” stands, Optimize may loosen its rules for everybody."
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
    "Staff's “not bunk with” on Tobias, Apr 24"
  )
  const note = makeNotePair().sides[1]!
  expect(note.answers.map((answer) => answerLabel(note, answer, [TOBIAS, WALTER], 2026))).toEqual([
    'Note on Walter, Jun 12',
    'Note on Walter, Apr 7, 2025',
    'Note on Walter, no date',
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
    "Staff's “not bunk with” on Tobias Jaramillo, Apr 24"
  )
  expect(settledWords(pair, 'not_bunk_with')).toBe(
    "Tobias Jaramillo's request and Tobias Ravenscroft's request declined, just now by you."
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
    "Staff's answer and the note declined, just now by you."
  )
  expect(declinedSides(pair, 'not_bunk_with').map((side) => side.request_id)).toEqual([
    'wish',
    'his',
  ])
  expect(settledWords(pair, 'not_bunk_with')).toBe(
    "Tobias's request and Walter's request declined, just now by you."
  )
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
    'The form counts, not the age dropdown.'
  )
  expect(agesSentence(ages({}, 'bunk_request_form', 'socialize_with', 'bunking_notes'))).toBe(
    'The form counts, not the age dropdown or note.'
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

describe('a pair that is closed', () => {
  const words = (kind: PairAnswer, pair = makePair()) => closedLine(pair, kind)

  it('says whose word it is without the day, and the words', () => {
    expect(words('bunk_with')).toEqual({
      soft: false,
      whose: "Tobias's form",
      text: 'Walter R. and Stellan, all in the same band',
      more: '',
    })
    expect(words('not_bunk_with').whose).toBe("Staff's “not bunk with” on Tobias")
  })

  it('names who else says it, or counts the other lines of the same note', () => {
    const also = makePair({
      sides: [
        ...makePair().sides,
        makeSide('his', 'bunk_with', 'bunk_request_form', { requester_cm_id: WALTER.cm_id }),
        makeSide('note', 'not_bunk_with', 'bunking_notes'),
      ],
    })
    expect(words('bunk_with', also).more).toBe("also Walter's form")
    expect(words('not_bunk_with', also)).toMatchObject({
      more: 'also a note on Tobias',
      soft: false,
    })
    expect(words('not_bunk_with', makeNotePair())).toMatchObject({ more: 'and 2 more', soft: true })
  })

  it('starts shortly before the words it is about, and shows the line of the note that has them', () => {
    const text = 'Please, please not the whole soccer team in one cabin: Walter, Cedric and Emeka'
    const long = makePair({
      sides: [
        makePair().sides[0]!,
        makeSide('a', 'not_bunk_with', 'bunking_notes', {
          fragment: 'Walter, Cedric',
          answers: [
            { source_field: 'bunking_notes', day: null, text: 'Called again' },
            { source_field: 'bunking_notes', day: null, text },
          ],
        }),
      ],
    })
    expect(words('not_bunk_with', long).text).toBe('… team in one cabin: Walter, Cedric and Emeka')
  })

  it('says whose words it shows when one request stands for a form and a note', () => {
    const merged = makePair({
      sides: [
        makeSide('m', 'bunk_with', 'bunk_request_form', {
          source_fields: ['bunk_request_form', 'internal_notes'],
          fragment: 'wants Walter',
          answers: [
            { source_field: 'bunk_request_form', day: '2026-04-21', text: 'Walter please' },
            { source_field: 'internal_notes', day: '2026-05-02', text: 'Mom called, wants Walter' },
          ],
        }),
        makePair().sides[1]!,
      ],
    })
    expect(words('bunk_with', merged)).toMatchObject({
      whose: 'Note on Tobias',
      text: 'Mom called, wants Walter',
      more: "also Tobias's form",
    })
  })

  it('puts the lines of a form on one line', () => {
    expect(flat('1. Walter\n2. Stellan')).toBe('1. Walter / 2. Stellan')
  })
})

it('names the pairs for which staff said "not bunk with", for the one line under them all', () => {
  const one = makePair()
  const other = makePair({ campers: [WALTER, { ...TOBIAS, name: 'Kenji Ugarte', cm_id: 15 }] })
  expect(staffLine([one], 1)).toBe(
    "While staff's “not bunk with” stands, Optimize may loosen its rules for everybody."
  )
  expect(staffLine([one, other], 3)).toBe(
    "Tobias and Walter, Walter and Kenji: while staff's “not bunk with” stands, Optimize may loosen its rules for everybody."
  )
  expect(staffLine([], 3)).toBeNull()
})
