import { describe, expect, it } from 'vitest'
import { VERDICT_CHIP_TONE, VERDICT_TONE, type Verdict } from './verdictTone'

/** The hue a class string's fill names. */
const hue = (classes: string) => /bg-([a-z]+)/.exec(classes)?.[1]

describe('VERDICT_CHIP_TONE', () => {
  it.each(['add', 'match', 'conflict', 'remove'] as Verdict[])(
    'draws %s as a kit chip in the hue of its tile',
    (verdict) => {
      expect(VERDICT_CHIP_TONE[verdict]).toBe(
        { add: 'ok', match: 'stone', conflict: 'amber', remove: 'red' }[verdict]
      )
      expect(hue(VERDICT_TONE[verdict])).toBe(
        { add: 'emerald', match: 'muted', conflict: 'amber', remove: 'red' }[verdict]
      )
    }
  )
})
