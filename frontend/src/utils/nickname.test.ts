/** How a person's name and nickname are printed and searched. Fictional names only. */
import { describe, expect, it } from 'vitest'

import {
  calledFullName,
  calledName,
  distinctNickname,
  matchesPersonName,
  nameWithNickname,
} from './nickname'

const FELIX = { first_name: 'Felix', last_name: 'McGyamfi', preferred_name: '"Lix"' }

describe('distinctNickname', () => {
  it.each([
    ['the first name again', 'Bruno'],
    ['the first name in other capitals', 'bruno'],
    ['the first name in quotes', '“Bruno”'],
    ['the whole name again', 'Bruno Rook'],
    ['the whole name without its space', 'brunorook'],
  ])('leaves out %s', (_label, preferred) => {
    expect(distinctNickname('Bruno', preferred, 'Rook')).toBe('')
  })

  // Owner, 2026-12-28: without it staff would not know to call him Rook.
  it.each([
    ['as it is', 'Rook', 'Rook', 'Rook'],
    ['in other capitals', 'rook', 'Rook', 'rook'],
    ['in quotes', '"Rook"', 'Rook', 'Rook'],
    ['in curly quotes', '“Rook”', 'Rook', 'Rook'],
    ['with a space after it', 'Rook ', 'Rook', 'Rook'],
    ['of more than one word', 'de la Rook', 'de la Rook', 'de la Rook'],
    ['with the last name after it', 'Rook Rook', 'Rook', 'Rook'],
  ])('keeps a nickname that is the last name, %s', (_label, preferred, last, shown) => {
    expect(distinctNickname('Bruno', preferred, last)).toBe(shown)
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

describe('calledName, for a line with room for one name', () => {
  it.each([
    ['Lix', 'Lix McGyamfi'],
    ['Lix McGyamfi', 'Lix McGyamfi'],
    ['McGyamfi', 'McGyamfi McGyamfi'],
    ['felix', 'Felix McGyamfi'],
    ['', 'Felix McGyamfi'],
    [null, 'Felix McGyamfi'],
  ])('reads %s as %s', (preferred_name, shown) => {
    expect(calledFullName({ ...FELIX, preferred_name })).toBe(shown)
  })

  it('leaves no gap for a missing name', () => {
    expect(calledName({})).toBe('')
    expect(calledFullName({ first_name: 'Felix', last_name: '' })).toBe('Felix')
  })
})

describe('nameWithNickname', () => {
  it('prints the names as they are stored, the nickname only when it adds one', () => {
    expect(nameWithNickname(FELIX)).toBe('Felix "Lix" McGyamfi')
    expect(nameWithNickname({ ...FELIX, preferred_name: 'felix' })).toBe('Felix McGyamfi')
    expect(nameWithNickname({ ...FELIX, preferred_name: 'McGyamfi' })).toBe(
      'Felix "McGyamfi" McGyamfi'
    )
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
