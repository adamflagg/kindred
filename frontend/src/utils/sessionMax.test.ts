import { describe, expect, it } from 'vitest'

import { maxGap, maxWaits, placesLeft } from './sessionMax'

describe('maxGap: why a session shows no Max', () => {
  it('says Max not set, and names nothing when nothing is set', () => {
    expect(maxGap()).toBe('Max not set')
    expect(maxGap(maxWaits({ session_name: 'Session 2', max_missing: null }, 2027))).toBe(
      'Max not set'
    )
  })

  it('names what waits for one when the others have theirs', () => {
    const row = {
      session_name: 'Session 2',
      session_type: 'main',
      max_missing: ['Session 2', 'All-Gender Cabin-Session 2 (7th & 8th grades)'],
    }
    expect(maxGap(maxWaits(row, 2027))).toBe('Max not set for Session 2, AG 2 (7-8)')
  })
})

describe('placesLeft', () => {
  it('counts down to 0, then says how far over', () => {
    expect(placesLeft(8)).toBe('8')
    expect(placesLeft(0)).toBe('0')
    expect(placesLeft(-3)).toBe('3 over')
    expect(placesLeft(1200)).toBe('1,200')
  })
})
