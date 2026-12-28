import { describe, expect, it } from 'vitest'

import { addedReasonWords } from './addedReason'

describe('addedReasonWords: why a request was added, without the loader’s notes', () => {
  it.each([
    [
      'registration-only family, no aid form (X-CODE = YES); CampMinder registration ask; sheet row 12',
      "From the season's sheet: no aid form, so the ask is the one from the registration",
    ],
    [
      'registration-only family, no aid form (X-CODE = YES); Family Camp household request; CampMinder registration ask; sheet row 12',
      "From the season's sheet: no aid form, so the ask is the one from the registration",
    ],
    [
      'Weekend request; registration ask (sheet row 12)',
      "From the season's sheet: the ask is the one from the registration",
    ],
    ['B*Mitzvah Y1 request; ask = sheet row 12 col G', "From the season's sheet, with its ask"],
    [
      "B*Mitzvah Y1 request; ask = sheet row 12 col G (row carries a sibling's id)",
      "From the season's sheet, with its ask; the sheet had it under a sibling",
    ],
    [
      'B*Mitzvah Y2 request (sheet row 12); placeholder ask: B*Mitzvah ask not recorded; awaiting registrar',
      "From the season's sheet: it had no ask, so a placeholder went in for the registrar to correct",
    ],
  ])('%s', (stored, words) => {
    expect(addedReasonWords(stored)).toBe(words)
  })

  it('leaves what staff typed as it is, even when it speaks of the sheet', () => {
    for (const typed of [
      'Called in before the form opened',
      'Family asked by phone, see sheet row 12',
      'CampMinder posted a match before a request existed',
      'Parent called to confirm the amount; Weekend request; registration ask (sheet row 12)',
      'Family called. Weekend request; ask = sheet row 12 col G',
      'Second call: B*Mitzvah Y2 request (sheet row 12); placeholder ask: none; awaiting registrar',
      '',
    ])
      expect(addedReasonWords(typed)).toBe(typed)
  })
})
