import { describe, expect, it } from 'vitest'

import { CAPTURED_FAMILIES } from '.'

describe('registry/chrome (plan 10)', () => {
  it('page-head and nav are captured families', () => {
    expect(CAPTURED_FAMILIES).toEqual(expect.arrayContaining(['page-head', 'nav']))
  })
})
