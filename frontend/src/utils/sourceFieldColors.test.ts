/**
 * Tests for shared source field color utility (#682).
 *
 * Verifies known source-field mappings and fallback classes.
 */
import { describe, it, expect } from 'vitest'
import { CHIP_TONES } from '../kit/chipLooks'
import { sourceFieldTone } from './sourceFieldColors'

describe('sourceFieldTone', () => {
  it.each([
    ['bunk_request_form', 'forest-100.forest-700.d-forest-900_40.forest-400'],
    ['staff_not_bunk_with', 'rose-100.rose-700.d-rose-900_40.rose-400'],
    ['bunking_notes', 'amber-100.amber-700.d-amber-900_40.amber-400'],
    ['internal_notes', 'violet-100.violet-700.d-violet-900_40.violet-400'],
    ['socialize_with', 'sky-100.sky-700.d-sky-900_40.sky-400'],
  ])('returns correct classes for %s', (field, expected) => {
    expect(sourceFieldTone(field)).toBe(expected)
  })

  it('returns default classes for unknown fields', () => {
    expect(sourceFieldTone('unknown_field')).toBe('bark-100.bark-600.d-bark-800.bark-400')
  })
})

describe("tone keys keep today's colours", () => {
  it('draws the classes it always drew', () => {
    expect(CHIP_TONES[sourceFieldTone('socialize_with')]).toBe(
      'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-400'
    )
    expect(CHIP_TONES[sourceFieldTone('unknown_field')]).toBe(
      'bg-bark-100 text-bark-600 dark:bg-bark-800 dark:text-bark-400'
    )
  })
})
