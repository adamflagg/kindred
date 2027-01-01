import { describe, expect, it } from 'vitest'
import { lengthPhrase, lengthsInWords, noProgramIn } from './noProgramIn'

describe('lengthPhrase', () => {
  it.each([
    ['1-week', '1 week'],
    ['2-week', '2 weeks'],
    ['2.5-week', '2.5 weeks'],
    ['3-week', '3 weeks'],
    ['4-week+', '4+ weeks'],
  ])('reads %s as "%s"', (label, words) => {
    expect(lengthPhrase(label)).toBe(words)
  })

  it('leaves a label it does not know as it is', () => {
    expect(lengthPhrase('unknown')).toBe('unknown')
  })
})

describe('noProgramIn', () => {
  it('is the plain no program where nothing of the length ran, teens included', () => {
    expect(noProgramIn('2.5-week', 2026, false)).toBe('No 2.5-week program in 2026')
    expect(noProgramIn('4-week+', 2027)).toBe('No 4-week+ program in 2027')
  })

  it('says it was camp sessions that did not run where a teen program of the length did', () => {
    expect(noProgramIn('4-week+', 2027, true)).toBe('No camp session of 4+ weeks in 2027')
    expect(noProgramIn('2.5-week', 2026, true)).toBe('No camp session of 2.5 weeks in 2026')
    expect(noProgramIn('1-week', 2026, true)).toBe('No camp session of 1 week in 2026')
  })
})

describe('several lengths picked (#3513)', () => {
  it('names them all when a season ran none of them', () => {
    expect(noProgramIn(['2-week', '2.5-week'], 2026)).toBe('No 2-week or 2.5-week program in 2026')
    expect(noProgramIn(['1-week', '2-week', '4-week+'], 2026, true)).toBe(
      'No camp session of 1 week, 2 weeks or 4+ weeks in 2026'
    )
    expect(noProgramIn(['2-week'], 2026)).toBe('No 2-week program in 2026')
  })

  it('reads as one phrase before "sessions"', () => {
    expect(lengthsInWords('2-week')).toBe('2-week')
    expect(lengthsInWords(['2-week', '3-week'])).toBe('2-week and 3-week')
  })
})
