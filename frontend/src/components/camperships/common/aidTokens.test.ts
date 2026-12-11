/**
 * The aid-only half of the type scale (aidTokens.ts): each alias is its strip token, so the two cannot drift.
 * The kit half is pinned in kit/tokens.test.ts; these are the same checks, run on this module.
 */
import { describe, expect, it } from 'vitest'

import { PILL } from '../../../kit/kitStyles'
import * as cs from './aidTokens'
import * as aidKit from './aidStyles'

describe('tokens.ts aliases slice 1 (spec §1.1)', () => {
  it.each([
    ['CS_STRIP', aidKit.STRIP],
    ['CS_STRIP_LENSES', aidKit.STRIP_LENSES],
    ['CS_CHIP', aidKit.STRIP_LENS.appeals],
    ['CS_CHIP_INK', aidKit.STRIP_LENS.all],
    ['CS_CHIP_ON', aidKit.STRIP_LENS_ON],
    ['CS_CHIP_COUNT', aidKit.STRIP_COUNT_WATCH],
  ])('%s is the slice 1 string', (name, source) => {
    expect((cs as unknown as Record<string, string>)[name]).toBe(source)
  })

  it('pairs every raw palette colour with its dark: partner', () => {
    const palette = /(?<!dark:)\b(bg|text|border)-(red|amber|emerald|sky|purple|stone)-\d{2,3}\b/g
    for (const value of Object.values(cs)) {
      if (typeof value !== 'string') continue
      for (const [, prefix, colour] of value.matchAll(palette)) {
        expect(value).toMatch(
          new RegExp(`dark:${prefix ?? ''}-(${colour ?? ''}-|\\[[^\\]]*-${colour ?? ''}-)`)
        )
      }
    }
  })
})

describe('tokens.ts carries the final design language (design-language.md)', () => {
  it.each(['CS_SELECT', 'CS_SELECT_CTL', 'CS_INPUT'])(
    'no longer exports the retired %s',
    (name) => {
      expect(name in cs).toBe(false)
    }
  )

  it('§9: no emerald or yellow band survives in the kit', () => {
    const everything = [
      ...(Object.values(cs) as unknown[]).filter((v): v is string => typeof v === 'string'),
      ...Object.values(PILL),
    ].join(' ')
    expect(everything).not.toMatch(/\b(bg|text)-(emerald|yellow)-\d/)
  })
})
