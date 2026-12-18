import { describe, expect, it } from 'vitest'
import { CHIP_SHAPES, CHIP_TONES } from './chipLooks'

const TONE_TOKEN =
  /^(dark:|hover:(bg|text|border)-|bg-(?!opacity)|text-(?!(xs|sm|base|\[))|border-(?!(\d|\[|current$)))/

const tokens = (s: string) => s.split(/\s+/).filter(Boolean)
const sortedSet = (s: string) => [...new Set(tokens(s))].sort().join(' ')

describe('chipLooks', () => {
  it('keeps every colour token out of the shapes', () => {
    for (const [key, value] of Object.entries(CHIP_SHAPES)) {
      const colour = tokens(value).filter((t) => TONE_TOKEN.test(t))
      expect(colour, key).toEqual([])
    }
  })

  it('keeps tones to colour tokens, plus the border width on .bw keys and animate-pulse on .pulse keys', () => {
    for (const [key, value] of Object.entries(CHIP_TONES)) {
      const stray = tokens(value).filter((t) => {
        if (TONE_TOKEN.test(t)) return false
        if (t === 'border' && key.endsWith('.bw')) return false
        if (t === 'animate-pulse' && key.endsWith('.pulse')) return false
        return true
      })
      expect(stray, key).toEqual([])
    }
  })

  it('never names one token set twice', () => {
    const shapeSets = Object.values(CHIP_SHAPES).map(sortedSet)
    expect(new Set(shapeSets).size).toBe(shapeSets.length)
    const toneSets = Object.values(CHIP_TONES).map(sortedSet)
    expect(new Set(toneSets).size).toBe(toneSets.length)
  })

  it('spells its key', () => {
    expect(CHIP_SHAPES['full-2x0.5-xs-m']).toBe('rounded-full px-2 py-0.5 text-xs font-medium')
    expect(CHIP_TONES['muted.muted-foreground.nodark']).toBe('bg-muted text-muted-foreground')
  })

  it('holds the 03a status dots (SweepPanel, SessionHeader, OptimizeBunksButton) exactly as written', () => {
    expect(CHIP_SHAPES['full-0x0-inherit+animate-pulse+h-2+w-2']).toBe(
      'h-2 w-2 animate-pulse rounded-full'
    )
    expect(CHIP_SHAPES['full-0x0-inherit+animate-pulse+h-2.5+w-2.5']).toBe(
      'h-2.5 w-2.5 animate-pulse rounded-full'
    )
    expect(CHIP_SHAPES['full-0x0-inherit+h-2+w-2']).toBe('h-2 w-2 rounded-full')
    expect(CHIP_TONES['amber-500.noink.nodark']).toBe('bg-amber-500')
    expect(CHIP_TONES['primary.noink.nodark']).toBe('bg-primary')
    expect(CHIP_TONES['blue-500.noink.nodark']).toBe('bg-blue-500')
    expect(CHIP_TONES['green-500.noink.nodark']).toBe('bg-green-500')
    expect(CHIP_TONES['orange-500.noink.nodark.pulse']).toBe('animate-pulse bg-orange-500')
    expect(CHIP_TONES['red-500.noink.nodark.pulse']).toBe('animate-pulse bg-red-500')
  })
})
