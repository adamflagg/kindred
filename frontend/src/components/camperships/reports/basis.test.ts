import { describe, expect, it } from 'vitest'

import { isMixedBasis } from './basis'

describe('the basis badge shows only where a report mixes bases', () => {
  it('is mixed only when both P and r are present', () => {
    expect(isMixedBasis(['P', 'P'])).toBe(false)
    expect(isMixedBasis(['r', 'r'])).toBe(false)
    expect(isMixedBasis([])).toBe(false)
    expect(isMixedBasis(['r', 'P'])).toBe(true)
  })
})
