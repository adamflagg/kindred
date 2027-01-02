import { describe, expect, it } from 'vitest'
import { makeNotePair, makePair, makeSide, TOBIAS, WALTER } from '../../test/opposedRequests'
import type { OpposedAges, OpposedPair } from '../../services/solver'
import {
  ageSource,
  agesSentence,
  answerLabel,
  banLine,
  closedLine,
  declinedSides,
  flat,
  optimizeSentence,
  settledWords,
  warningSentence,
  type PairAnswer,
} from './opposedWords'

/** Walter's form asks for Tobias, and Tobias's family told us no: staff typed that in. */
const toldUs = (over: Partial<OpposedPair> = {}) =>
  makePair({
    sides: [
      makeSide('wish', 'bunk_with', 'bunk_request_form', {
        requester_cm_id: WALTER.cm_id,
        requestee_cm_id: TOBIAS.cm_id,
      }),
      makeSide('told', 'not_bunk_with', 'manual', {
        answers: [{ source_field: 'manual', day: '2026-05-02', text: 'Dad called, they fell out' }],
      }),
    ],
    ...over,
  })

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

  it("says whose “not with” stands when a family told us, never staff's", () => {
    expect(warningSentence(toldUs())).toBe(
      "While Tobias's “not with” stands, Optimize may loosen its rules for everybody."
    )
    expect(warningSentence(toldUs(), 'bunk_with')).toBeNull()
    expect(optimizeSentence(toldUs({ friend_group: 7 }))).toBe(
      "Tobias's family says apart, the friend group says together: Optimize can't do both."
    )
    // Staff say it too: theirs is named, as before.
    const [, field] = makePair().sides
    expect(warningSentence(toldUs({ sides: [...toldUs().sides, field!] }))).toBe(
      warningSentence(makePair())
    )
    const his = makeSide('his', 'not_bunk_with', 'manual', { requester_cm_id: WALTER.cm_id })
    expect(warningSentence(toldUs({ sides: [...toldUs().sides, his] }))).toBe(
      "While both families' “not with” stands, Optimize may loosen its rules for everybody."
    )
  })

  it('says that what a family told us counts, not its own form, and nothing else lifts it', () => {
    const [form, told] = toldUs().sides
    const own = toldUs({
      sides: [{ ...form!, requester_cm_id: TOBIAS.cm_id, unused: true }, told!],
    })
    expect(optimizeSentence(own)).toBe(
      "If you leave it: apart. Of Tobias's two answers, the “not with” counts."
    )
    // The other family asks for it too: then it can still give way.
    expect(optimizeSentence({ ...own, sides: [...own.sides, form!] })).toBe(
      'If you leave it: apart, unless a family would then get nothing it asked for.'
    )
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

it('says that a family told us what was typed in by hand, and declines it as theirs', () => {
  const told = toldUs().sides[1]!
  expect(answerLabel(told, told.answers[0]!, [TOBIAS, WALTER], 2026)).toBe(
    "Tobias's family told us, May 2"
  )
  expect(closedLine(toldUs(), 'not_bunk_with')).toEqual({
    soft: false,
    whose: "Tobias's family told us",
    text: 'Dad called, they fell out',
    more: '',
  })
  expect(settledWords(toldUs(), 'bunk_with')).toBe("Tobias's “not with” declined, just now by you.")
  const asked = makePair({
    sides: [makeSide('told', 'bunk_with', 'manual'), makePair().sides[1]!],
  })
  expect(settledWords(asked, 'not_bunk_with')).toBe("Tobias's request declined, just now by you.")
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
  // Typed in by hand is the family's, so it counts like the form.
  expect(agesSentence(ages({}, 'manual', 'socialize_with'))).toBe(
    'What the family told us counts, not the age dropdown.'
  )
  expect(agesSentence(ages({}, 'bunk_request_form', 'manual', 'bunking_notes'))).toBe(
    'The form counts, not the note.'
  )
  expect(ageSource(makeSide('t', 'age_preference', 'manual'))).toBe('Family told us')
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
  expect(banLine([one], 1)).toBe(
    "While staff's “not bunk with” stands, Optimize may loosen its rules for everybody."
  )
  expect(banLine([one, other], 3)).toBe(
    "Tobias and Walter, Walter and Kenji: while staff's “not bunk with” stands, Optimize may loosen its rules for everybody."
  )
  expect(banLine([], 3)).toBeNull()
  expect(banLine([toldUs()], 1)).toBe(
    "While Tobias's “not with” stands, Optimize may loosen its rules for everybody."
  )
  // Staff's in one sentence, what families told us in another.
  const his = toldUs({
    campers: [WALTER, { ...TOBIAS, name: 'Kenji Ugarte', cm_id: 15 }],
    sides: [makeSide('his', 'not_bunk_with', 'manual', { requester_cm_id: WALTER.cm_id })],
  })
  expect(banLine([one, toldUs(), other], 3)).toBe(
    "Tobias and Walter, Walter and Kenji: while staff's “not bunk with” stands, Optimize may loosen its rules for everybody. " +
      "Tobias and Walter: while Tobias's “not with” stands, Optimize may loosen its rules for everybody."
  )
  expect(banLine([toldUs(), his], 3)).toBe(
    "Tobias and Walter, Walter and Kenji: while the family's “not with” stands, Optimize may loosen its rules for everybody."
  )
})
