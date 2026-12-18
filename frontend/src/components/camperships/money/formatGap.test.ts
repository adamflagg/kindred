/** Camperships money formatting: the gap between a locked figure and CampMinder's (D59, D74). Figures are invented. */
import { describe, expect, it } from 'vitest'

import { formatGap } from './formatGap'

describe('formatGap (D59, D74: exact to the cent)', () => {
  it.each([
    [1800, 1590, 'short $210'],
    [1200, 1500, 'over $300'],
    [2400, 2399.72, 'short $0.28'],
    [1800, 1800, null],
    [1800, 1800.004, null],
  ])('locked %s, CampMinder %s → %s', (locked, inCampMinder, expected) => {
    expect(formatGap(locked, inCampMinder)).toBe(expected)
  })
})
