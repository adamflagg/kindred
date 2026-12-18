import { describe, expect, it } from 'vitest'

import { BURN_UP_WORDS } from './burnUpWords'

describe('BURN_UP_WORDS', () => {
  it("carries the burn-up's aid words", () => {
    expect(BURN_UP_WORDS).toEqual({
      empty: 'Nothing posted yet this season.',
      budget: 'Budget',
      committed: 'committed',
      committedAfter: 'once waiting is offered',
      posted: 'posted',
    })
  })
})
