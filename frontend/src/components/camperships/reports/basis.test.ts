import { describe, expect, it } from 'vitest'

import { basisTitle, isMixedBasis } from './basis'

describe('the basis badge shows only where a report mixes bases', () => {
  it('is mixed only when both P and r are present', () => {
    expect(isMixedBasis(['P', 'P'])).toBe(false)
    expect(isMixedBasis(['r', 'r'])).toBe(false)
    expect(isMixedBasis([])).toBe(false)
    expect(isMixedBasis(['r', 'P'])).toBe(true)
  })
})

describe("the basis badge's hover words (the kit ReportTable takes them as its basisTitle prop)", () => {
  it('says what P and r mean for the table the badge sits on', () => {
    expect(basisTitle('Every camper', 'P')).toBe(
      "Every camper: awarded figures are Posted (P), from the dashboard's Posted amounts."
    )
    expect(basisTitle('Every camper', 'r')).toBe(
      'Every camper: every figure is as reported (r), typed once.'
    )
  })
})
