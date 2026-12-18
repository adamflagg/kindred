import { describe, expect, it } from 'vitest'

import { FORM_SOURCE_WORDS } from './words'

describe('FORM_SOURCE_WORDS (adult aid form design §10)', () => {
  it('names each aid form in chip words', () => {
    expect(FORM_SOURCE_WORDS).toEqual({ google_form: 'adult aid form', campminder: 'CM form' })
  })
})
