/** How a person's name and nickname are printed and searched. Fictional names only. */
import { describe, expect, it } from 'vitest'

import { distinctNickname, matchesPersonName, nameWithNickname } from './nickname'

const FELIX = { first_name: 'Felix', last_name: 'McGyamfi', preferred_name: '"Lix"' }

describe('distinctNickname', () => {
  it.each([
    ['the last name again', 'Rook'],
    ['the last name in other capitals', 'rook'],
    ['the last name in quotes', '"Rook"'],
    ['the last name in curly quotes', '“Rook”'],
    ['the whole name again', 'Bruno Rook'],
    ['the first name again', 'bruno'],
  ])('leaves out %s', (_label, preferred) => {
    expect(distinctNickname('Bruno', preferred, 'Rook')).toBe('')
  })

  it.each(['Bru Rook', '"Bru rook"', '“Bru” Rook'])(
    'leaves the last name out of %s: every caller prints it beside the nickname',
    (preferred) => {
      expect(distinctNickname('Bruno', preferred, 'Rook')).toBe('Bru')
    }
  )

  it('keeps a nickname that only holds a part of either name', () => {
    expect(distinctNickname('Bruno', 'Bru', 'Rook')).toBe('Bru')
    expect(distinctNickname('Bruno', 'Rookie', 'Rook')).toBe('Rookie')
    expect(distinctNickname('Bruno', 'Brook', 'Rook')).toBe('Brook')
  })
})

describe('nameWithNickname', () => {
  it('prints the names as they are stored, the nickname only when it adds one', () => {
    expect(nameWithNickname(FELIX)).toBe('Felix "Lix" McGyamfi')
    expect(nameWithNickname({ ...FELIX, preferred_name: 'McGyamfi' })).toBe('Felix McGyamfi')
  })

  it('leaves no gap for a missing name', () => {
    expect(nameWithNickname({ first_name: 'Felix', last_name: '' })).toBe('Felix')
  })
})

describe('matchesPersonName', () => {
  it.each(['felix mcgyamfi', 'lix mcgyamfi', 'McGyamfi Felix', 'elix mcg', 'lix'])(
    'finds somebody with a nickname by "%s"',
    (typed) => {
      expect(matchesPersonName(FELIX, typed)).toBe(true)
    }
  )

  it('finds a name copied from a list, with the quotes round the nickname', () => {
    expect(matchesPersonName({ ...FELIX, preferred_name: 'Lix' }, 'Felix "Lix" McGyamfi')).toBe(
      true
    )
    expect(matchesPersonName({ ...FELIX, preferred_name: 'Lix' }, 'Felix “Lix” McGyamfi')).toBe(
      true
    )
  })

  it('finds a record that has only a whole name', () => {
    expect(matchesPersonName({ name: 'Bruno Rook' }, 'bruno rook')).toBe(true)
  })

  it('wants every word', () => {
    expect(matchesPersonName(FELIX, 'felix rook')).toBe(false)
  })
})
