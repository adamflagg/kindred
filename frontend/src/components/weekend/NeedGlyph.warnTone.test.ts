import { describe, expect, it } from 'vitest'
import { CHIP_TONES } from '../../kit/chipLooks'
import { WARN_TONE } from './NeedGlyph'

describe('WARN_TONE', () => {
  it("is the colour of the family card's warn word chip (the kit tone key copies it)", () => {
    expect(CHIP_TONES['red-100.red-800.d-red-950_50.red-300']).toBe(WARN_TONE)
  })
})
