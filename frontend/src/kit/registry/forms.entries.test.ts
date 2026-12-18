import { describe, expect, it } from 'vitest'
import { entries } from './forms'

const CHECKBOX_IDS = [
  'checkbox.native',
  'checkbox.accent',
  'checkbox.accent-sm',
  'checkbox.accent-md',
  'checkbox.accent13',
  'checkbox.kit-check',
  'checkbox.rounded',
  'checkbox.rounded-locked',
  'checkbox.rounded-gray',
  'checkbox.graph-tree',
  'checkbox.graph-leaf',
  'checkbox.geo-layer',
  'checkbox.amber',
  'checkbox.process',
  'checkbox.lodge',
  'checkbox.radio-native',
  'checkbox.radio-scenario',
  'checkbox.radio-hidden',
  'checkbox.radio-accent',
  'checkbox.swatch-md',
  'checkbox.swatch-sm',
  'checkbox.tick',
  'checkbox.tick-mark',
  'checkbox.toggle',
]

describe('forms registry (checkbox)', () => {
  it('registers every captured checkbox, radio, swatch, tick and toggle as provisional', () => {
    const mine = entries.filter((e) => e.family === 'checkbox')
    expect(mine.map((e) => e.id).sort()).toEqual([...CHECKBOX_IDS].sort())
    expect(mine.every((e) => e.status === 'provisional')).toBe(true)
  })

  it('renders every specimen', () => {
    for (const e of entries) expect(() => e.specimen(), e.id).not.toThrow()
  })
})
