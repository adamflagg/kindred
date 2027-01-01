/**
 * `sessionName`, the one session-name entry point (kindred#2763), and what reads it: the name staff gave a session in
 * its season (`sessionNameBook.ts`), else CampMinder's, in every season alike. No name is made up in code.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { namesApart } from './namesApart'
import {
  SESSION_NAME_FORMS,
  detailSessionName,
  pickedSessionName,
  seasonNamer,
  seasonSessionNames,
  sessionName,
} from './sessionName'
import { setSessionNames, type SessionNamesRow } from './sessionNameBook'

const row = (over: Partial<SessionNamesRow>): SessionNamesRow => ({
  year: 2027,
  cm_id: 9200901,
  name: 'Session 2',
  session_type: 'main',
  parent_id: 0,
  short_name: '',
  tiny_name: '',
  ...over,
})

afterEach(() => setSessionNames([]))

it('has exactly three forms, longest first (owner, 2026-12-23, #2790)', () => {
  expect(SESSION_NAME_FORMS).toEqual(['full', 'short', 'tiny'])
})

describe('a name staff gave', () => {
  // The same rows as `tests/unit/bunking/test_session_name.py`
  describe.each([2017, 2022, 2027, 2028])('%i', (year) => {
    it.each([
      ['Session Two', 'Two', ['Session 2', 'Session Two', 'Two']],
      ['Session Two', '', ['Session 2', 'Session Two', 'Session Two']],
      ['', 'Two', ['Session 2', 'Session 2', 'Two']],
      ['Session 2', '', ['Session 2', 'Session 2', 'Session 2']],
      ['', '', ['Session 2', 'Session 2', 'Session 2']],
    ])('short "%s", tiny "%s"', (short_name, tiny_name, shown) => {
      setSessionNames([row({ year, short_name, tiny_name })])
      expect(SESSION_NAME_FORMS.map((form) => sessionName('Session 2', form, year))).toEqual(shown)
    })
  })

  it('holds for its own season only', () => {
    setSessionNames([row({ short_name: 'Session Two', tiny_name: 'Two' })])
    expect(sessionName('Session 2', 'short', 2026)).toBe('Session 2')
    expect(sessionName('Session 2', 'tiny', 2026)).toBe('Session 2')
  })

  it("names an Adult Reg session after its weekend's", () => {
    const adults = 'Adult Reg: Family Camp 1 (Spring Weekend)'
    setSessionNames([
      row({
        cm_id: 1,
        session_type: 'family',
        name: 'FC 1',
        short_name: 'Spring',
        tiny_name: 'Spr',
      }),
      row({ cm_id: 2, session_type: 'family_adult', name: adults, parent_id: 1 }),
    ])
    expect(sessionName(adults, 'short', 2027)).toBe('Spring Adults')
    expect(sessionName(adults, 'tiny', 2027)).toBe('Spr Adults')
  })
})

describe('a session with no name stored', () => {
  it.each([
    'All-Gender Cabin-Session 2 (7th & 8th grades)',
    'Surf `n` Turf Quest',
    "Women's Weekend (3 nights)",
    'Family Camp 1: Memorial Day Weekend',
    'Spring Family Camp',
    'Hebrew 1 - Wednesdays at 4pm',
    'Adult Reg: Family Camp 4 (Labor Day Weekend)',
    '',
  ])("%j reads as CampMinder's, in every form", (name) => {
    for (const form of SESSION_NAME_FORMS) expect(sessionName(name, form, 2024)).toBe(name)
  })
})

/** Two sessions of one season that would print the same both read longer (owner, 2026-12-23, #2790). */
describe('seasonSessionNames', () => {
  const s2 = { name: 'Session 2', session_type: 'main' }

  it('a name staff gave stays where another session would print the same: the other reads longer', () => {
    const given = { name: 'Session 2: First Half', session_type: 'main' }
    setSessionNames([row({ name: given.name, short_name: 'Session 2', tiny_name: 'S2' })])
    expect(seasonSessionNames([given, s2], 'tiny', 2027)).toEqual(['S2', 'Session 2'])
    expect(seasonNamer([given, s2], 'tiny', 2027)(given)).toBe('S2')
  })

  it("two cabins with no tiny name print their short ones, and two with none at all CampMinder's", () => {
    const ag = (grades: string) => ({
      name: `All-Gender Cabin-Session 2 (${grades} grades)`,
      session_type: 'ag',
    })
    const [younger, older] = [ag('5th & 6th'), ag('7th & 8th')]
    expect(seasonSessionNames([younger, older], 'tiny', 2027)).toEqual([younger.name, older.name])
    setSessionNames([
      row({ cm_id: 1, name: younger.name, session_type: 'ag', short_name: 'AG 2 (5-6)' }),
      row({ cm_id: 2, name: older.name, session_type: 'ag', short_name: 'AG 2 (7-8)' }),
    ])
    expect(seasonSessionNames([younger, older], 'tiny', 2027)).toEqual(['AG 2 (5-6)', 'AG 2 (7-8)'])
  })

  it('one session listed twice does not clash with itself', () => {
    setSessionNames([row({ tiny_name: 'S2' })])
    expect(seasonSessionNames([s2, s2], 'tiny', 2027)).toEqual(['S2', 'S2'])
  })

  // Adult Reg sessions have no names of their own, so two of one weekend take the same ones from it.
  it('two Adult Reg sessions of one named weekend read apart', () => {
    const pair = ['Labor Day Weekend', 'Labor Day Weekend, late sign-up'].map((words) => ({
      name: `Adult Reg: Family Camp 4 (${words})`,
      session_type: 'family_adult',
    }))
    setSessionNames([
      row({
        cm_id: 1,
        session_type: 'family',
        name: 'Family Camp 4: Labor Day Weekend',
        short_name: 'Family Camp 4',
        tiny_name: 'FC4',
      }),
      ...pair.map((s, i) => row({ cm_id: i + 2, parent_id: 1, ...s })),
    ])
    for (const form of ['short', 'tiny'] as const) {
      expect(seasonSessionNames(pair, form, 2027)).toEqual(pair.map((s) => s.name))
      expect(seasonSessionNames(pair.slice(0, 1), form, 2027)).toEqual([
        form === 'short' ? 'Family Camp 4 Adults' : 'FC4 Adults',
      ])
    }
  })
})

describe('namesApart', () => {
  it('a longer name that meets another short one moves that one on too', () => {
    // The first two clash on "A" and climb to "B"/"C"; "B" is then the third one's, which climbs in turn.
    expect(
      namesApart([
        ['A', 'B', 'B one'],
        ['A', 'C'],
        ['B', 'B two'],
      ])
    ).toEqual(['B one', 'C', 'B two'])
  })
})

it("a detail table keeps CampMinder's names, but calls a camp session by the one staff gave", () => {
  setSessionNames([
    row({ short_name: 'Session Two' }),
    row({ cm_id: 2, name: 'Session 2a', session_type: 'embedded', short_name: 'Two A' }),
    row({ cm_id: 3, name: 'All-Gender Cabin-Session 2', session_type: 'ag', short_name: 'AG 2' }),
  ])
  const names = ['Session 2', 'Session 2a', 'All-Gender Cabin-Session 2', 'Session 9']
  expect(names.map((name) => detailSessionName(name, 2027))).toEqual([
    'Session Two',
    'Two A',
    'All-Gender Cabin-Session 2',
    'Session 9',
  ])
  expect(detailSessionName('Session 2', 2026)).toBe('Session 2')
})

describe('the session picked in Analytics, and everything that repeats the pick', () => {
  const picked = (name: string, year = 2027) => pickedSessionName({ name, year })

  it('goes by its stored short name, camp session or quest, in its own season only', () => {
    setSessionNames([
      row({ short_name: 'Session Two' }),
      row({ cm_id: 2, name: 'Session 2a', session_type: 'embedded', short_name: 'Two A' }),
      row({
        cm_id: 3,
        name: 'Surf `n` Turf Quest',
        session_type: 'quest',
        short_name: 'Surf n Turf Quest',
      }),
    ])
    const names = ['Session 2', 'Session 2a', 'Surf `n` Turf Quest', 'Session 9']
    expect(names.map((n) => picked(n))).toEqual([
      'Session Two',
      'Two A',
      'Surf n Turf Quest',
      'Session 9',
    ])
    expect(picked('Session 2', 2026)).toBe('Session 2')
  })

  it('a session with no season on it keeps its own name', () => {
    setSessionNames([row({ short_name: 'Session Two' })])
    expect(pickedSessionName({ name: 'Session 2' })).toBe('Session 2')
  })
})
