import { describe, expect, it } from 'vitest'

import { awardTypeChip } from './awardType'

describe('awardTypeChip', () => {
  it('is the initials of the type label’s words, never a literal', () => {
    expect(awardTypeChip('Full-cost program')).toBe('FCP')
    expect(awardTypeChip('Summer Partner Camp')).toBe('SPC')
  })

  it('takes the first three letters of a one-word label', () => {
    expect(awardTypeChip('Partnered')).toBe('PAR')
  })

  it('stops at four initials', () => {
    expect(awardTypeChip('One Two Three Four Five')).toBe('OTTF')
  })
})
