import { describe, expect, it } from 'vitest'
import { countedWith } from './countedWith'

describe('countedWith', () => {
  it('names the row that carries the comparison', () => {
    expect(countedWith(['Session 3 North'], '2-week', null)).toBe('counted with Session 3 North')
  })

  it('says how long it runs when the length picked leaves it out of view', () => {
    expect(countedWith(['Session 3 North'], '2-week', '3-week')).toBe(
      'counted with Session 3 North (2 weeks)'
    )
    expect(countedWith(['Session 3 North'], '1-week', '3-week')).toBe(
      'counted with Session 3 North (1 week)'
    )
  })

  it('adds nothing when that row is of the length picked, or its length is not known', () => {
    expect(countedWith(['Session 3 North'], '3-week', '3-week')).toBe(
      'counted with Session 3 North'
    )
    expect(countedWith(['Session 3 North'], null, '3-week')).toBe('counted with Session 3 North')
  })

  it('with several lengths picked, says the length only when none of them is it', () => {
    expect(countedWith(['Session 3 North'], '2-week', ['1-week', '3-week'])).toBe(
      'counted with Session 3 North (2 weeks)'
    )
    expect(countedWith(['Session 3 North'], '3-week', ['1-week', '3-week'])).toBe(
      'counted with Session 3 North'
    )
    expect(countedWith(['Session 3 North'], '3-week', [])).toBe('counted with Session 3 North')
  })
})
