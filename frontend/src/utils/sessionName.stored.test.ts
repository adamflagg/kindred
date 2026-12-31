/**
 * The names staff gave a session (`sessionNameBook.ts`), and that the one-time fill changes no page. Up to 2027 a
 * session without one keeps the old rule's; from 2028 it reads as CampMinder has it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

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
  year: 2028,
  cm_id: 9200901,
  name: 'Session 2',
  session_type: 'main',
  parent_id: 0,
  short_name: '',
  tiny_name: '',
  ...over,
})

afterEach(() => setSessionNames([]))

describe('a name staff gave', () => {
  const both = (year: number) => [
    sessionName('Session 2', 'main', 'short', year),
    sessionName('Session 2', 'main', 'tiny', year),
  ]

  // The same rows as `tests/unit/bunking/test_session_name.py`
  it.each([
    [2027, 'Session Two', 'Two', ['Session Two', 'Two']],
    [2027, 'Session Two', '', ['Session Two', 'Session Two']],
    [2027, '', '', ['Session 2', 'S2']],
    [2028, '', '', ['Session 2', 'Session 2']],
    [2028, 'Session Two', '', ['Session Two', 'Session Two']],
    [2028, '', 'Two', ['Session 2', 'Two']],
    [2027, 'Session 2', '', ['Session 2', 'S2']],
    [2028, 'Session 2', '', ['Session 2', 'Session 2']],
  ])('%i, short "%s", tiny "%s"', (year, short_name, tiny_name, shown) => {
    setSessionNames([row({ year, short_name, tiny_name })])
    expect(both(year)).toEqual(shown)
  })

  it('holds for its own season only, and never for the full name', () => {
    setSessionNames([row({ short_name: 'Session Two', tiny_name: 'Two' })])
    expect(both(2029)).toEqual(['Session 2', 'Session 2'])
    expect(sessionName('Session 2', 'main', 'full', 2028)).toBe('Session 2')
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
    expect(sessionName(adults, 'family_adult', 'short', 2028)).toBe('Spring Adults')
    expect(sessionName(adults, 'family_adult', 'tiny', 2028)).toBe('Spr Adults')
  })

  it('stays where another session would print the same: the other one reads longer', () => {
    const given = { name: 'Session 2: First Half', session_type: 'main' }
    const other = { name: 'Session 2', session_type: 'main' }
    setSessionNames([
      row({ year: 2027, name: given.name, short_name: 'Session Two', tiny_name: 'S2' }),
    ])
    expect(seasonSessionNames([given, other], 'tiny', 2027)).toEqual(['S2', 'Session 2'])
    expect(seasonNamer([given, other], 'tiny', 2027)(given)).toBe('S2')
  })
})

// Adult Reg sessions have no names of their own, so two of one weekend take the same ones from it.
it.each([2027, 2028])('two Adult Reg sessions of one named weekend read apart, %i', (year) => {
  const pair = ['Labor Day Weekend', 'Labor Day Weekend, late sign-up'].map((words) => ({
    name: `Adult Reg: Family Camp 4 (${words})`,
    session_type: 'family_adult',
  }))
  setSessionNames([
    row({
      year,
      cm_id: 1,
      session_type: 'family',
      name: 'Family Camp 4: Labor Day Weekend',
      short_name: 'Family Camp 4',
      tiny_name: 'FC4',
    }),
    ...pair.map((s, i) => row({ year, cm_id: i + 2, parent_id: 1, ...s })),
  ])
  for (const form of ['short', 'tiny'] as const) {
    expect(seasonSessionNames(pair, form, year)).toEqual(pair.map((s) => s.name))
    expect(seasonSessionNames(pair.slice(0, 1), form, year)).toEqual([
      form === 'short' ? 'Family Camp 4 Adults' : 'FC4 Adults',
    ])
  }
})

interface FillRow {
  readonly cm_id: number
  readonly name: string
  readonly session_type: string
  readonly parent_id?: number
  readonly short?: string
  readonly tiny?: string
}
const FILL = JSON.parse(
  readFileSync(resolve(__dirname, '../../../tests/fixtures/session_name_fill.json'), 'utf8')
) as { seasons: Record<string, FillRow[]> }

describe('the one-time fill changes no name a page prints', () => {
  /** Every form of every session: alone, as a camper's card prints it, and beside the season's others. */
  const everyName = (season: readonly FillRow[], year: number) =>
    SESSION_NAME_FORMS.flatMap((form) => [
      season.map((s) => sessionName(s.name, s.session_type, form, year)),
      seasonSessionNames(season, form, year),
    ])

  const fill = (season: readonly FillRow[], year: number) =>
    setSessionNames(
      season.map((s) => ({
        ...row({ year, cm_id: s.cm_id, name: s.name, session_type: s.session_type }),
        parent_id: s.parent_id ?? 0,
        short_name: s.short ?? '',
        tiny_name: s.tiny ?? '',
      }))
    )

  it.each(['2025', '2027'])('%s', (key) => {
    const [season, year] = [FILL.seasons[key] ?? [], Number(key)]
    const before = everyName(season, year)
    fill(season, year)
    expect(season.length).toBeGreaterThan(0)
    expect(everyName(season, year)).toEqual(before)
  })

  it("2021, except that a weekend's short and tiny names lose their year (owner, 2026-12-27)", () => {
    const season = FILL.seasons['2021'] ?? []
    const named = () =>
      (['short', 'tiny'] as const).map((form) =>
        season.map((s) => sessionName(s.name, s.session_type, form, 2021))
      )
    const before = named()
    fill(season, 2021)
    expect(named()).toEqual(before.map((names) => names.map((n) => n.replace(/^2021 /, ''))))
  })
})

it("a detail table keeps CampMinder's names, but calls a camp session by the one staff gave", () => {
  setSessionNames([
    row({ short_name: 'Session Two' }),
    row({ cm_id: 2, name: 'Session 2a', session_type: 'embedded', short_name: 'Two A' }),
    row({ cm_id: 3, name: 'All-Gender Cabin-Session 2', session_type: 'ag', short_name: 'AG 2' }),
  ])
  const names = ['Session 2', 'Session 2a', 'All-Gender Cabin-Session 2', 'Session 9']
  expect(names.map((name) => detailSessionName(name, 2028))).toEqual([
    'Session Two',
    'Two A',
    'All-Gender Cabin-Session 2',
    'Session 9',
  ])
  expect(detailSessionName('Session 2', 2027)).toBe('Session 2')
})

describe('the session picked in Analytics, and everything that repeats the pick', () => {
  const picked = (name: string, year = 2028) => pickedSessionName({ name, year })

  it('goes by the name staff gave it, camp session or quest, in its own season only', () => {
    setSessionNames([
      row({ short_name: 'Session Two' }),
      row({ cm_id: 2, name: 'Session 2a', session_type: 'embedded', short_name: 'Two A' }),
      row({ cm_id: 3, name: 'Quest H20', session_type: 'quest', short_name: 'River Quest' }),
    ])
    expect(['Session 2', 'Session 2a', 'Quest H20', 'Session 9'].map((n) => picked(n))).toEqual([
      'Session Two',
      'Two A',
      'River Quest',
      'Session 9',
    ])
    expect(picked('Session 2', 2027)).toBe('Session 2')
  })

  it("keeps CampMinder's where the stored name is only the old rule's, which nobody typed", () => {
    const quest = { cm_id: 3, name: 'Surf `n` Turf Quest', session_type: 'quest' }
    const stored = (year: number) => row({ ...quest, year, short_name: 'Surf n Turf Quest' })
    setSessionNames([stored(2027), stored(2028)])
    expect(picked(quest.name, 2027)).toBe('Surf `n` Turf Quest')
    // The rule names no session after 2027: this one was typed
    expect(picked(quest.name, 2028)).toBe('Surf n Turf Quest')
  })

  it('a session with no season on it keeps its own name', () => {
    setSessionNames([row({ short_name: 'Session Two' })])
    expect(pickedSessionName({ name: 'Session 2' })).toBe('Session 2')
  })
})
