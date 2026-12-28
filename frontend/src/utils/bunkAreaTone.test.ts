import { describe, expect, it } from 'vitest'
import { bunkAreaTone } from './bunkAreaTone'

describe('bunkAreaTone', () => {
  it.each([
    ['B-5', 'sky'],
    ['G-2', 'pink'],
    ['AG-8', 'purple'],
    ['Lodge', 'stone'],
    ['', undefined],
    [undefined, undefined],
  ])('%s is %s', (bunk, tone) => {
    expect(bunkAreaTone(bunk)).toBe(tone)
  })
})
