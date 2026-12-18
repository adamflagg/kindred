import { describe, expect, it } from 'vitest'
import { CHIP_SHAPES } from '../chipLooks'
import { chipId, entries } from './chips'

describe('chip registry', () => {
  it('registers every chip shape', () => {
    const variants = new Set(entries.map((e) => e.variant))
    for (const shape of Object.keys(CHIP_SHAPES)) expect(variants.has(shape), shape).toBe(true)
  })

  it('marks every chip entry provisional in family chip', () => {
    for (const e of entries) {
      expect(e.family).toBe('chip')
      expect(e.status).toBe('provisional')
    }
  })

  it('maps a shape key to a guard-valid id', () => {
    expect(chipId('full-1.5x0.5-10-b')).toBe('chip.full-1p5x0p5-10-b')
    expect(chipId('full-2x0.5-xs-m', 'button')).toBe('chip.button-full-2x0p5-xs-m')
  })

  it('gives every entry a distinct id', () => {
    const ids = entries.map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
