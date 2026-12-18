import { describe, expect, it } from 'vitest'
import { captured } from './pickers'
import { CAPTURED_FAMILIES } from './index'

describe('picker registry', () => {
  it('picker is a captured family', () => {
    expect(captured).toEqual(['picker'])
    expect(CAPTURED_FAMILIES).toContain('picker')
  })
})
