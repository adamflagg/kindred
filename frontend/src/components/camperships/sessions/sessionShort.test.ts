/** The one-line session pairing (design-language §14, ruled 10-09): tiny for Family Camp, short for the rest. */
import { describe, expect, it } from 'vitest'

import { aidCellShortName, aidSessionName, aidTinyName, aidTinyNamer } from './sessionShort'

describe('aidSessionName', () => {
  it('reads a Family Camp weekend in the tiny form, with no theme', () => {
    expect(aidSessionName('Family Camp 2: Fall Harvest Weekend', 'family', 2027)).toBe('FC2')
    expect(aidSessionName('Family Camp 4: Labor Day Weekend', 'family', 2027)).toBe('FC4')
  })

  it('never guesses the type from the name (owner, 2026-12-23, #2790)', () => {
    expect(aidSessionName('Family Camp 3: Spring Weekend', '', 2027)).toBe(
      'Family Camp 3: Spring Weekend'
    )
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
  // app-wide #2790 tiny (CIT / SIT) is untouched (sessionName.pins.test.ts).
  it('reads either SCIT session as "SCIT"', () => {
    expect(aidSessionName('Counselor In-Training', 'scit', 2027)).toBe('SCIT')
    expect(aidSessionName('Specialist In-Training', 'scit', 2027)).toBe('SCIT')
  })
})

/**
 * The Camperships session cell's short form (ux3 statistics-12; coordinator 10-10: Camperships only, the app-wide
 * `short` keeps #2790's whole un-numbered names): the final mock's NAMED_WEEKENDS rule, a family name that ENDS in
 * a named weekend is that weekend.
 */
describe('aidCellShortName', () => {
  it.each([
    ['JFAM Winter Family Camp', 'Winter Family Camp'],
    ['Young Families Winter Family Camp', 'Winter Family Camp'],
    ['Winter Family Camp', 'Winter Family Camp'],
    ['Weekend of Ready, Set, Camp', 'Ready, Set, Camp'],
    ['Ready, Set, Camp', 'Ready, Set, Camp'],
  ])('a family name ending in a named weekend, %j, is that weekend: %j', (name, expected) => {
    expect(aidCellShortName(name, 'family', 2027)).toBe(expected)
  })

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
    // the rule is a family one: a non-family name that happens to end so is not touched
    expect(aidCellShortName('Staff Winter Family Camp', 'other', 2027)).toBe(
      'Staff Winter Family Camp'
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
  const FIFTHS = { name: 'All-Gender Cabin-Session 2 (5th & 6th grades)', session_type: 'ag' }
  const EIGHTHS = { name: 'All-Gender Cabin-Session 2 (7th & 8th grades)', session_type: 'ag' }
  const CIT = { name: 'Counselor In-Training', session_type: 'scit' }
  const SIT = { name: 'Specialist In-Training', session_type: 'scit' }
  const S2 = { name: 'Session 2', session_type: 'main' }

  it('gives two sessions of the season that share a tiny name the next longer one', () => {
    const nameOf = aidTinyNamer([S2, FIFTHS, EIGHTHS], 2027)
    expect([S2, FIFTHS, EIGHTHS].map(nameOf)).toEqual(['S2', 'AG 2 (5-6)', 'AG 2 (7-8)'])
  })

  it('keeps one all-gender cabin tiny', () => {
    expect(aidTinyNamer([S2, EIGHTHS], 2027)(EIGHTHS)).toBe('AG 2')
  })

  it('still reads both in-training sessions as the one SCIT', () => {
    expect([CIT, SIT].map(aidTinyNamer([CIT, SIT], 2027))).toEqual(['SCIT', 'SCIT'])
  })
})
