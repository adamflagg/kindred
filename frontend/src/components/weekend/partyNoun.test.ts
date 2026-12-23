import { describe, expect, it } from 'vitest'

import { partyNoun } from './partyNoun'

describe('partyNoun', () => {
  it('says guest on an adult weekend, whole or plural', () => {
    expect(partyNoun('adult', 1)).toBe('guest')
    expect(partyNoun('adult', 0)).toBe('guests')
    expect(partyNoun('adult', 2)).toBe('guests')
  })

  it.each(['family', 'family_adult', '', undefined])('says family on %s', (sessionType) => {
    expect(partyNoun(sessionType, 1)).toBe('family')
    expect(partyNoun(sessionType, 2)).toBe('families')
  })
})
