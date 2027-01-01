/** The one-line session pairing (design-language §14, ruled 10-09): tiny for Family Camp, short for the rest. */
import { describe, expect, it } from 'vitest'

import { storeSessionNames } from '../../../test/sessionNames'
import { aidCellShortName, aidSessionName, aidTinyName, aidTinyNamer } from './sessionShort'

storeSessionNames()

describe('aidSessionName', () => {
  it('reads a Family Camp weekend in the tiny form, with no theme', () => {
    expect(aidSessionName('Family Camp 2: Fall Harvest Weekend', 'family', 2027)).toBe('FC2')
    expect(aidSessionName('Family Camp 4: Labor Day Weekend', 'family', 2027)).toBe('FC4')
  })

  it('reads every other session in the short form', () => {
    expect(aidSessionName('Session 2', 'main', 2027)).toBe('Session 2')
    expect(aidSessionName('All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 2027)).toBe(
      'AG 2 (7-8)'
    )
    expect(aidSessionName('Pine and Creek Quest', 'quest', 2027)).toBe('Pine and Creek Quest')
  })

  it('leaves a session with no type as the short form of its name', () => {
    expect(aidSessionName('Quest', '', 2027)).toBe('Quest')
  })

  it('is empty for no session', () => {
    expect(aidSessionName('', 'main', 2027)).toBe('')
  })

  // Owner 2026-10-10 ("approved to combine SCIT"): in Camperships both In-Training sessions read "SCIT"; the
  // app-wide #2790 tiny (CIT / SIT) is untouched.
  it('reads either SCIT session as "SCIT"', () => {
    expect(aidSessionName('Counselor In-Training', 'scit', 2027)).toBe('SCIT')
    expect(aidSessionName('Specialist In-Training', 'scit', 2027)).toBe('SCIT')
  })
})

/** The Camperships session cell's short form (ux3 statistics-12). */
describe('aidCellShortName', () => {
  it('reads either SCIT session, and a shared SCIT row, as "SCIT"', () => {
    expect(aidCellShortName('Counselor In-Training', 'scit', 2027)).toBe('SCIT')
    expect(aidCellShortName('Counselor In-Training + Specialist In-Training', 'scit', 2027)).toBe(
      'SCIT'
    )
  })

  it('leaves every other name to the app-wide short form', () => {
    expect(aidCellShortName('Family Camp 5: Labor Day Weekend', 'family', 2027)).toBe(
      'Family Camp 5'
    )
    expect(aidCellShortName('Spring Family Camp', 'family', 2027)).toBe('Family Camp 1')
    expect(aidCellShortName('All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 2027)).toBe(
      'AG 2 (7-8)'
    )
    // No name is made up for one that has none
    expect(aidCellShortName('Young Families Winter Family Camp', 'family', 2027)).toBe(
      'Young Families Winter Family Camp'
    )
  })
})

/** The Camperships tiny form (Requests' Session cell, ruled 10-09 "tiny everywhere"): #2790's tiny, SCIT aside. */
describe('aidTinyName', () => {
  it('reads either SCIT session as "SCIT" and leaves the rest to the app-wide tiny', () => {
    expect(aidTinyName('Counselor In-Training', 'scit', 2027)).toBe('SCIT')
    expect(aidTinyName('Session 2', 'main', 2027)).toBe('S2')
    expect(aidTinyName('Family Camp 4: Labor Day Weekend', 'family', 2027)).toBe('FC4')
  })
})

/** The shared clash rule on the tiny words (owner, 2026-12-23, #2790). */
describe('aidTinyNamer', () => {
  const ADULTS = { name: 'Adult Reg: Family Weekend 1', session_type: 'family_adult' }
  const LATE = { name: 'Adult Reg: Family Weekend 1 (new)', session_type: 'family_adult' }
  const CIT = { name: 'Counselor In-Training', session_type: 'scit' }
  const SIT = { name: 'Specialist In-Training', session_type: 'scit' }
  const S2 = { name: 'Session 2', session_type: 'main' }

  it('gives two sessions of the season that share a tiny name the next longer one', () => {
    const nameOf = aidTinyNamer([S2, ADULTS, LATE], 2027)
    expect([S2, ADULTS, LATE].map(nameOf)).toEqual(['S2', ADULTS.name, LATE.name])
    expect(aidTinyNamer([S2, ADULTS], 2027)(ADULTS)).toBe('Family Weekend 1 Adults')
  })

  it('still reads both in-training sessions as the one SCIT', () => {
    expect([CIT, SIT].map(aidTinyNamer([CIT, SIT], 2027))).toEqual(['SCIT', 'SCIT'])
  })
})
