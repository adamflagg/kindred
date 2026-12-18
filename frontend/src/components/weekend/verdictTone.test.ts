import { describe, expect, it } from 'vitest'
import { CHIP_TONES } from '../../kit/chipLooks'
import { VERDICT_CHIP_TONE, VERDICT_TONE, type Verdict } from './verdictTone'

describe('VERDICT_CHIP_TONE', () => {
  it.each(['add', 'match', 'conflict', 'remove'] as Verdict[])(
    'draws %s in the same colour as its tile',
    (verdict) => {
      expect(CHIP_TONES[VERDICT_CHIP_TONE[verdict]]).toBe(VERDICT_TONE[verdict])
    }
  )
})
