import { describe, expect, it } from 'vitest'

import { camper, request, SESSION_ID } from '../../test/requestsBench'
import { makeBook } from './model'
import { around, spot } from './spot'

const people = new Map(
  [camper(1, 'Pilar Birdsong'), camper(2, 'Quiana Voss')].map((p) => [p.cm_id, p])
)
const book = makeBook({
  requests: [],
  people,
  here: people,
  places: new Map(),
  cabins: new Map(),
  session: 'Session 2',
  sessionId: SESSION_ID,
})
const found = (text: string, more: object) => {
  const at = spot(text, request(1, more), book)
  return at && text.slice(...at)
}

describe('where a name stands in what was written', () => {
  it.each([
    [
      'the piece it was read from',
      'Please: Quiana V., thanks',
      { requestee_id: 2, source_fragment: 'Quiana V.' },
      'Quiana V.',
    ],
    ['the full name', 'She loves Quiana Voss a lot', { requestee_id: 2 }, 'Quiana Voss'],
    ['a name one letter off', 'She loves Quianna Voss a lot', { requestee_id: 2 }, 'Quianna Voss'],
    ['the first name alone', 'Quiana is her best friend', { requestee_id: 2 }, 'Quiana'],
    [
      'a name nobody was found for',
      'With Zora or anyone',
      { requested_person_name: 'Zora' },
      'Zora',
    ],
  ])('finds %s', (_what, text, more, piece) => expect(found(text, more)).toBe(piece))

  it('marks nothing when the text is only the name, or the name is not in it', () => {
    expect(found('Quiana Voss', { requestee_id: 2 })).toBeUndefined()
    expect(found('Somebody from her school', { requestee_id: 2 })).toBeUndefined()
  })
})

describe('a long text cut down', () => {
  const filler = 'She had a great time last summer and talks about it all year. '
  const text = `${filler.repeat(6)}Please put her with Quiana Voss. ${filler.repeat(6)}`

  it('keeps the whole sentence the name is in, and says that there is more', () => {
    const cut = around(text, text.indexOf('Quiana'), 11)
    expect(cut).toBe('… Please put her with Quiana Voss. …')
  })

  it('starts at the beginning when the name stands near it', () => {
    expect(around(`Quiana Voss, ${filler.repeat(8)}`, 0, 11)).toMatch(/^Quiana Voss,.* …$/)
  })
})
