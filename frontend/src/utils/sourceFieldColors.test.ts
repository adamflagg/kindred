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
    ['bunk_request_form', 'ok'],
    ['manual', 'ok'],
    ['staff_not_bunk_with', 'red'],
    ['bunking_notes', 'amber'],
    ['internal_notes', 'purple'],
    ['socialize_with', 'sky'],
  ])('returns correct classes for %s', (field, expected) => {
    expect(sourceFieldTone(field)).toBe(expected)
  })

  it('returns default classes for unknown fields', () => {
    expect(sourceFieldTone('unknown_field')).toBe('stone')
  })
})

describe("tone keys draw the kit's one shade per colour", () => {
  it('draws the pill colours', () => {
    expect(CHIP_TONES[sourceFieldTone('socialize_with')]).toBe(
      'bg-sky-100 text-sky-700 dark:bg-sky-900/35 dark:text-sky-300'
    )
    expect(CHIP_TONES[sourceFieldTone('unknown_field')]).toBe(
      'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300'
    )
  })
})
