/**
 * Which session an address, or a change of season, opens. Fictional sessions; ids 1001 and up.
 * Rule names (F1 to F4 for a flip, L1 to L4 for a link) are the ones in utils/sessionForSeason.ts.
 */
import { describe, expect, it } from 'vitest'
import { lineageMap, type LineageSpec } from '../test/lineageFixtures'
import {
  counterpartInSeason,
  SUMMER_ADDRESSES,
  SUMMER_PAGE_ADDRESSES,
  WEEKEND_ADDRESSES,
  resolveSession,
  seasonIndex,
  type AddressBook,
  type NamedSession,
  type SeasonIndexState,
  type ShownSession,
} from './sessionForSeason'

interface Row {
  year: number
  id: number
  name: string
  type?: string
  parent?: number
  key?: string
  role?: LineageSpec['role']
  /** The season it belongs to, when CampMinder files it under another. */
  position?: number
  retired?: boolean
  /** Camp never ran it: the index has it with its mark, and no page lists it. */
  cancelled?: boolean
}

const ROWS: Row[] = [
  { year: 2025, id: 1001, name: 'Taste of Camp', key: 'TASTE' },
  { year: 2025, id: 1002, name: 'Session 2' },
  { year: 2025, id: 1003, name: 'Session 2b', type: 'embedded', parent: 1002, key: 'SHORT' },
  { year: 2025, id: 1004, name: 'Session 3' },
  { year: 2026, id: 1011, name: 'Taste of Camp 1', key: 'TASTE' },
  { year: 2026, id: 1002, name: 'Session 2' },
  { year: 2026, id: 1012, name: 'Taste of Camp 2', type: 'embedded', parent: 1002, key: 'SHORT' },
  { year: 2026, id: 1004, name: 'Session 3' },
  { year: 2026, id: 1005, name: 'Session 3a', type: 'embedded', parent: 1004 },
  {
    year: 2026,
    id: 1021,
    name: 'All-Gender Cabin-Session 2 (7th grade)',
    type: 'ag',
    parent: 1002,
  },
  {
    year: 2026,
    id: 1022,
    name: 'All-Gender Cabin-Session 3 (8th grade)',
    type: 'ag',
    parent: 1004,
  },
  { year: 2027, id: 1001, name: 'Taste of Camp', key: 'TASTE' },
  { year: 2027, id: 1002, name: 'Session 2' },
  { year: 2027, id: 1004, name: 'Session 3' },
  {
    year: 2027,
    id: 1022,
    name: 'All-Gender Cabin-Session 3 (9th grade)',
    type: 'ag',
    parent: 1004,
  },
]

const WEEKENDS: Row[] = [
  {
    year: 2022,
    id: 2001,
    name: "Women's Weekend (3 nights)",
    type: 'adult',
    key: 'WW',
    role: 'part',
  },
  {
    year: 2022,
    id: 2002,
    name: "Women's Weekend (2 nights)",
    type: 'adult',
    key: 'WW',
    role: 'part',
  },
  { year: 2023, id: 2003, name: "Women's Weekend", type: 'adult', key: 'WW' },
  { year: 2024, id: 2004, name: "Men's Weekend", type: 'adult' },
  { year: 2025, id: 2005, name: 'Family Camp 5: Lake', type: 'family', key: 'FC5' },
  { year: 2026, id: 2004, name: "Men's Weekend", type: 'adult', key: 'ID:2004|adult' },
  { year: 2026, id: 2006, name: 'Family Camp 5: Forest', type: 'family', key: 'FC5' },
  { year: 2026, id: 2007, name: 'Family Camp 7: Lake', type: 'family', key: 'FC7' },
]

const FOLDS = new Set(['ag', 'family_adult'])

function named(row: Row): NamedSession {
  return {
    year: row.year,
    cm_id: row.id,
    name: row.name,
    session_type: row.type ?? 'main',
    parent_id: row.parent ?? 0,
    retired_at: row.retired ? '2027-02-01 10:00:00.000Z' : '',
    cancelled_at: row.cancelled ? '2027-02-01 10:00:00.000Z' : '',
  }
}

function indexOf(rows: readonly Row[]): SeasonIndexState {
  return seasonIndex(
    lineageMap(
      rows
        .filter((r) => !FOLDS.has(r.type ?? 'main') && !r.retired)
        .map((r) => ({
          year: r.year,
          cm_id: r.id,
          ...(r.type ? { type: r.type } : {}),
          ...(r.key ? { key: r.key } : {}),
          ...(r.role ? { role: r.role } : {}),
          ...(r.position ? { position: r.position } : {}),
        }))
    ),
    rows.filter((r) => !r.retired).map(named)
  )
}

const listOf = (rows: readonly Row[], year: number) =>
  rows.filter((r) => r.year === year && !r.cancelled).map(named)

/** What opens: the session's name, or the status with what it says. */
function opens(
  segment: string,
  year: number,
  {
    rows = ROWS,
    from,
    chosen,
    index = indexOf(rows),
    book = SUMMER_ADDRESSES,
    listed,
  }: {
    rows?: readonly Row[]
    from?: { year: number; name: string }
    /** What the user picked, when a flip has since opened `from` for it. */
    chosen?: { year: number; name: string }
    index?: SeasonIndexState
    book?: AddressBook
    listed?: NamedSession[]
  } = {}
) {
  const shownRow = from && rows.find((r) => r.year === from.year && r.name === from.name)
  const chosenRow = chosen && rows.find((r) => r.year === chosen.year && r.name === chosen.name)
  const shown: ShownSession | null = shownRow
    ? { segment, session: named(shownRow), chosen: named(chosenRow ?? shownRow) }
    : null
  const got = resolveSession({
    segment,
    year,
    sessions: listed ?? listOf(rows, year),
    index,
    book,
    shown,
  })
  if (got.status === 'found') return got.session.name
  return got.status === 'none' ? `none: ${got.from.name} ${String(got.from.year)}` : got.status
}

describe('changing the season (a flip)', () => {
  it('follows the lineage across a rename, both ways', () => {
    expect(opens('taste', 2026, { from: { year: 2027, name: 'Taste of Camp' } })).toBe(
      'Taste of Camp 1'
    )
    expect(opens('taste-1', 2027, { from: { year: 2026, name: 'Taste of Camp 1' } })).toBe(
      'Taste of Camp'
    )
  })

  it('F1: the lineage wins over the same name used by another lineage', () => {
    const rows: Row[] = [
      { year: 2025, id: 1003, name: 'Session 2b', key: 'SHORT' },
      { year: 2026, id: 1012, name: 'Taste of Camp 2', key: 'SHORT' },
      { year: 2026, id: 1099, name: 'Session 2b', key: 'NEW' },
    ]
    expect(opens('2b', 2026, { rows, from: { year: 2025, name: 'Session 2b' } })).toBe(
      'Taste of Camp 2'
    )
  })

  it('F2: an all-gender cabin keeps its id, else opens its parent', () => {
    const slug = 'all-gender-cabin-session-3-8th-grade'
    expect(
      opens(slug, 2027, { from: { year: 2026, name: 'All-Gender Cabin-Session 3 (8th grade)' } })
    ).toBe('All-Gender Cabin-Session 3 (9th grade)')
    expect(
      opens('all-gender-cabin-session-2-7th-grade', 2027, {
        from: { year: 2026, name: 'All-Gender Cabin-Session 2 (7th grade)' },
      })
    ).toBe('Session 2')
  })

  it('F3: with no lineage between the seasons, the same name still opens', () => {
    const rows: Row[] = [
      { year: 2021, id: 1050, name: 'Session 2a', type: 'embedded', parent: 1002 },
      { year: 2021, id: 1002, name: 'Session 2' },
      { year: 2022, id: 1051, name: 'Session 2a', type: 'embedded', parent: 1002 },
      { year: 2022, id: 1002, name: 'Session 2' },
    ]
    expect(opens('2a', 2022, { rows, from: { year: 2021, name: 'Session 2a' } })).toBe('Session 2a')
  })

  it("a part with no session of its own opens its parent's", () => {
    expect(opens('3a', 2027, { from: { year: 2026, name: 'Session 3a' } })).toBe('Session 3')
    expect(opens('taste-2', 2027, { from: { year: 2026, name: 'Taste of Camp 2' } })).toBe(
      'Session 2'
    )
  })

  it("but a part's own lineage always comes first", () => {
    expect(opens('taste-2', 2025, { from: { year: 2026, name: 'Taste of Camp 2' } })).toBe(
      'Session 2b'
    )
  })

  it("follows the parent by name where the parent's lineage does not reach", () => {
    const rows: Row[] = [
      { year: 2023, id: 1005, name: 'Session 3a', type: 'embedded', parent: 1004 },
      { year: 2023, id: 1004, name: 'Session 3' },
      { year: 2021, id: 1060, name: 'Session 3' },
    ]
    expect(opens('3a', 2021, { rows, from: { year: 2023, name: 'Session 3a' } })).toBe('Session 3')
  })

  it('F4: with neither, it names the session and the season it came from', () => {
    const rows = ROWS.filter((r) => !(r.year === 2027 && r.name === 'Session 3'))
    expect(opens('3a', 2027, { rows, from: { year: 2026, name: 'Session 3a' } })).toBe(
      'none: Session 3a 2026'
    )
  })

  it('follows what the user chose, not what a flip opened for it meanwhile', () => {
    const chosen = { year: 2026, name: 'Session 3a' }
    const from = { year: 2027, name: 'Session 3' }
    expect(opens('3', 2026, { from, chosen })).toBe('Session 3a')
    expect(opens('3', 2026, { from, chosen, index: 'failed' })).toBe('Session 3a')
    expect(opens('3', 2025, { from, chosen })).toBe('Session 3')
    const older: Row = { year: 2024, id: 1005, name: 'Session 3a', type: 'embedded' }
    const rows = [...ROWS, older, { year: 2024, id: 1004, name: 'Session 3' }]
    expect(opens('3', 2024, { rows, from, chosen })).toBe('Session 3a')
  })

  it('follows the session on screen where the chosen one does not reach', () => {
    const rows: Row[] = [
      { year: 2021, id: 1050, name: 'Session 2b' },
      { year: 2022, id: 1051, name: 'Session 2b', key: 'SHORT' },
      { year: 2023, id: 1052, name: 'Taste of Camp 2', key: 'SHORT' },
    ]
    const from = { year: 2022, name: 'Session 2b' }
    expect(opens('2b', 2023, { rows, from, chosen: { year: 2021, name: 'Session 2b' } })).toBe(
      'Taste of Camp 2'
    )
  })

  it('passes over a session CampMinder no longer returns for the parent, but not for nothing', () => {
    const gone: Row = {
      year: 2027,
      id: 1005,
      name: 'Session 3a',
      type: 'embedded',
      parent: 1004,
      retired: true,
    }
    const from = { year: 2026, name: 'Session 3a' }
    expect(opens('3a', 2027, { rows: [...ROWS, gone], from })).toBe('Session 3')
    const noParent = ROWS.filter((r) => r.year !== 2027)
    expect(opens('3a', 2027, { rows: [...noParent, gone], from })).toBe('Session 3a')
  })

  it("opens a cancelled parent's session of another season for a part that ran", () => {
    const rows = ROWS.map((r) => (r.year === 2026 && r.id === 1004 ? { ...r, cancelled: true } : r))
    const from = { year: 2026, name: 'Session 3a' }
    expect(opens('3a', 2027, { rows, from })).toBe('Session 3')
  })

  it('names a session whose lineage runs that season only under another year', () => {
    const rows: Row[] = [
      { year: 2022, id: 2020, name: 'Winter Weekend', type: 'family', key: 'WINTER' },
      {
        year: 2024,
        id: 2021,
        name: 'Winter Weekend',
        type: 'family',
        key: 'WINTER',
        position: 2023,
      },
      // The same id, reused for another weekend of the season being viewed.
      { year: 2023, id: 2021, name: 'Family Camp 9', type: 'family', key: 'FC9' },
    ]
    const from = { year: 2022, name: 'Winter Weekend' }
    expect(opens('ww', 2023, { rows, from, book: WEEKEND_ADDRESSES })).toBe(
      'none: Winter Weekend 2022'
    )
  })

  it('back on the season it came from, opens that very session', () => {
    expect(opens('taste-2', 2026, { from: { year: 2026, name: 'Taste of Camp 2' } })).toBe(
      'Taste of Camp 2'
    )
  })
})

describe('opening an address (a link)', () => {
  it('L1: a name used in the season being viewed always wins', () => {
    const rows: Row[] = [
      { year: 2025, id: 1003, name: 'Session 2b', key: 'SHORT' },
      { year: 2026, id: 1012, name: 'Taste of Camp 2', key: 'SHORT' },
      { year: 2026, id: 1099, name: 'Session 2b', key: 'NEW' },
    ]
    expect(opens('2b', 2026, { rows })).toBe('Session 2b')
  })

  it('L1 needs no map: it opens while the map loads and when it failed', () => {
    expect(opens('2', 2026, { index: 'loading' })).toBe('Session 2')
    expect(opens('2', 2026, { index: 'failed' })).toBe('Session 2')
  })

  it('L2: an id opens its lineage in the season being viewed', () => {
    expect(opens('1011', 2027)).toBe('Taste of Camp')
    expect(opens('1005', 2027)).toBe('Session 3')
  })

  it('L3: a name from another season opens the same session here', () => {
    expect(opens('taste-1', 2027)).toBe('Taste of Camp')
    expect(opens('taste-1', 2025)).toBe('Taste of Camp')
    expect(opens('taste', 2026)).toBe('Taste of Camp 1')
    expect(opens('2b', 2026)).toBe('Taste of Camp 2')
    expect(opens('3a', 2027)).toBe('Session 3')
    expect(opens('all-gender-cabin-session-2-7th-grade', 2027)).toBe('Session 2')
  })

  it('the long taste address keeps opening, in every season', () => {
    expect(opens('taste-of-camp', 2025)).toBe('Taste of Camp')
    expect(opens('taste-of-camp', 2026)).toBe('Taste of Camp 1')
    expect(opens('taste-of-camp', 2027)).toBe('Taste of Camp')
  })

  it('L3: takes the nearest season that used the name, the later one on a tie', () => {
    const rows: Row[] = [
      { year: 2025, id: 1, name: 'Session 9', key: 'OLD' },
      { year: 2027, id: 2, name: 'Session 9', key: 'NEW' },
      { year: 2026, id: 3, name: 'Session X', key: 'OLD' },
      { year: 2026, id: 4, name: 'Session Y', key: 'NEW' },
    ]
    expect(opens('session-9', 2026, { rows })).toBe('Session Y')
  })

  it("a season whose own lineage runs here beats a nearer season's parent", () => {
    const rows: Row[] = [
      { year: 2025, id: 1, name: 'Session 9', type: 'embedded', parent: 7, key: 'GONE' },
      { year: 2025, id: 7, name: 'Session P' },
      { year: 2024, id: 2, name: 'Session 9', key: 'RUNS' },
      { year: 2026, id: 3, name: 'Session X', key: 'RUNS' },
      { year: 2026, id: 7, name: 'Session P' },
    ]
    expect(opens('session-9', 2026, { rows })).toBe('Session X')
  })

  it('L4: with nothing here, it names the session and its season', () => {
    const rows = ROWS.filter((r) => !(r.year === 2027 && r.name === 'Session 3'))
    expect(opens('3a', 2027, { rows })).toBe('none: Session 3a 2026')
  })

  it('an address only a cancelled session was at is unknown', () => {
    const rows = [...ROWS, { year: 2025, id: 1031, name: 'Session 9', cancelled: true }]
    expect(opens('9', 2025, { rows })).toBe('unknown')
    expect(opens('1031', 2026, { rows })).toBe('unknown')
  })

  it('a name no season ever used is unknown', () => {
    expect(opens('nonsense', 2027)).toBe('unknown')
  })

  it('waits while the map loads, and says so when it failed: never "no such session"', () => {
    expect(opens('taste-1', 2027, { index: 'loading' })).toBe('loading')
    expect(opens('taste-1', 2027, { index: 'failed' })).toBe('failed')
    const from = { year: 2026, name: 'Taste of Camp 1' }
    expect(opens('taste-1', 2027, { index: 'loading', from })).toBe('loading')
    expect(opens('taste-1', 2027, { index: 'failed', from })).toBe('failed')
  })

  it('a flip whose map failed still opens the same name', () => {
    expect(opens('2', 2027, { index: 'failed', from: { year: 2026, name: 'Session 2' } })).toBe(
      'Session 2'
    )
  })

  it('a placeholder or duplicate is never opened in place of a session', () => {
    const rows: Row[] = [
      { year: 2026, id: 1, name: 'Retreat', type: 'teen', key: 'R', role: 'placeholder' },
      { year: 2025, id: 2, name: 'Retreat (December)', type: 'teen', key: 'R' },
      { year: 2027, id: 3, name: 'Retreat Winter', type: 'teen', key: 'R', role: 'placeholder' },
    ]
    expect(opens('retreat', 2025, { rows })).toBe('none: Retreat 2026')
    expect(opens('retreat-december', 2027, { rows })).toBe('none: Retreat (December) 2025')
  })

  it('a session this page does not list is unknown, never "no such session that season"', () => {
    const rows: Row[] = [
      { year: 2026, id: 1, name: 'River Quest', type: 'quest' },
      { year: 2027, id: 1, name: 'River Quest', type: 'quest' },
      { year: 2027, id: 2, name: 'Session 2' },
    ]
    const listed = listOf(rows, 2027).filter((s) => s.session_type === 'main')
    expect(opens('river-quest', 2027, { rows, listed })).toBe('unknown')
  })

  it('a reused id is read within its own program', () => {
    const rows: Row[] = [
      { year: 2025, id: 9, name: 'River Quest', type: 'quest' },
      { year: 2026, id: 9, name: 'Family Camp 1', type: 'family' },
      { year: 2027, id: 9, name: 'Family Camp 1', type: 'family' },
    ]
    expect(opens('9', 2027, { rows, listed: [] })).toBe('none: River Quest 2025')
  })
})

describe('weekends', () => {
  const book = WEEKEND_ADDRESSES

  it('Family Camp goes by number', () => {
    const from = { year: 2025, name: 'Family Camp 5: Lake' }
    expect(opens('fc5', 2026, { rows: WEEKENDS, book, from })).toBe('Family Camp 5: Forest')
    expect(opens('fc7', 2025, { rows: WEEKENDS, book })).toBe('none: Family Camp 7: Lake 2026')
  })

  it('one session that used to be two opens the first', () => {
    const from = { year: 2023, name: "Women's Weekend" }
    expect(opens('ww', 2022, { rows: WEEKENDS, book, from })).toBe("Women's Weekend (3 nights)")
    expect(opens('ww', 2022, { rows: WEEKENDS, book })).toBe("Women's Weekend (3 nights)")
  })

  it('a skipped season does not lose the session it came from', () => {
    const from = { year: 2026, name: "Men's Weekend" }
    expect(opens('mw', 2025, { rows: WEEKENDS, book, from })).toBe("none: Men's Weekend 2026")
    expect(opens('mw', 2024, { rows: WEEKENDS, book, from })).toBe("Men's Weekend")
  })

  it("an empty copy's address opens the weekend that ran", () => {
    const family = (
      year: number,
      id: number,
      name: string,
      key: string,
      role?: Row['role']
    ): Row => ({
      year,
      id,
      name,
      type: 'family',
      key,
      ...(role ? { role } : {}),
    })
    const rows: Row[] = [
      family(2020, 1, 'Family Camp 1: Lake', 'FC1'),
      family(2020, 7, 'Family Camp 7', 'FC7'),
      family(2021, 1, 'Family Camp 1: Lake', 'FC1', 'placeholder'),
      family(2021, 7, 'Family Camp 7', 'FC7', 'duplicate'),
      family(2021, 5, 'Family Camp 5', 'FC5', 'duplicate'),
      family(2021, 11, '2021 Family Camp 1: Forest', 'FC1'),
      family(2021, 15, '2021 Family Camp 5', 'FC5'),
      family(2022, 1, 'Family Camp 1: Lake', 'FC1'),
      family(2022, 11, '2021 Family Camp 1: Forest', 'FC1', 'duplicate'),
    ]
    // The server's list leaves the copies out; the index of every season still has them.
    const listed = (year: number) =>
      listOf(
        rows.filter((r) => !r.role),
        year
      )
    const at = (segment: string, year: number) =>
      opens(segment, year, { rows, book, listed: listed(year) })
    expect(at('fc1', 2021)).toBe('2021 Family Camp 1: Forest')
    expect(at('1', 2021)).toBe('2021 Family Camp 1: Forest')
    // No other season has this id: its own lineage says which weekend it is a copy of.
    expect(at('5', 2021)).toBe('2021 Family Camp 5')
    expect(at('2fc1', 2022)).toBe('Family Camp 1: Lake')
    expect(at('11', 2022)).toBe('Family Camp 1: Lake')
    expect(at('fc7', 2021)).toBe('none: Family Camp 7 2021')
  })

  it('a weekend the list leaves out without a mark of its own is "no such session that season"', () => {
    // A placeholder carries into the next season: the server leaves it out there, the map calls it a member.
    const rows: Row[] = [
      { year: 2024, id: 7, name: 'Family Camp 7', type: 'family', key: 'FC7' },
      { year: 2025, id: 7, name: 'Family Camp 7', type: 'family', key: 'FC7', role: 'placeholder' },
      { year: 2026, id: 7, name: 'Family Camp 7', type: 'family', key: 'FC7' },
    ]
    const at = (segment: string, from?: { year: number; name: string }) =>
      opens(segment, 2026, { rows, book, listed: [], ...(from ? { from } : {}) })
    expect(at('7')).toBe('none: Family Camp 7 2026')
    expect(at('fc7')).toBe('none: Family Camp 7 2026')
    expect(at('fc7', { year: 2024, name: 'Family Camp 7' })).toBe('none: Family Camp 7 2024')
  })

  it('initials two weekends shared that season name neither', () => {
    const rows: Row[] = [
      { year: 2026, id: 1, name: "Women's Weekend", type: 'adult' },
      { year: 2026, id: 2, name: 'Winter Weekend', type: 'adult' },
      { year: 2027, id: 1, name: 'Autumn Gathering', type: 'adult' },
    ]
    expect(opens('ww', 2027, { rows, book })).toBe('unknown')
  })
})

describe('the address a page should show', () => {
  it("summer: the season's own name, whatever opened it", () => {
    const [taste] = listOf(ROWS, 2027)
    if (!taste) throw new Error('fixture')
    const sessions = listOf(ROWS, 2027)
    expect(SUMMER_ADDRESSES.rewrite('taste-1', taste, sessions)).toBe('taste')
    expect(SUMMER_ADDRESSES.rewrite('taste-of-camp', taste, sessions)).toBe('taste')
    expect(SUMMER_ADDRESSES.rewrite('1001', taste, sessions)).toBe('taste')
    expect(SUMMER_ADDRESSES.rewrite('taste', taste, sessions)).toBeNull()
  })

  it('Compare and the popout: an address that already opens the session is left alone', () => {
    const sessions = listOf(ROWS, 2027)
    const [taste] = sessions
    if (!taste) throw new Error('fixture')
    expect(SUMMER_PAGE_ADDRESSES.rewrite('1001', taste, sessions)).toBeNull()
    expect(SUMMER_PAGE_ADDRESSES.rewrite('taste-of-camp', taste, sessions)).toBeNull()
    expect(SUMMER_PAGE_ADDRESSES.rewrite('taste-1', taste, sessions)).toBe('taste')
  })

  it('weekends: an address that already opens the weekend is left alone', () => {
    const sessions = listOf(WEEKENDS, 2026)
    const fc5 = sessions.find((s) => s.cm_id === 2006)
    if (!fc5) throw new Error('fixture')
    expect(WEEKEND_ADDRESSES.rewrite('2006', fc5, sessions)).toBeNull()
    expect(WEEKEND_ADDRESSES.rewrite('FC5', fc5, sessions)).toBeNull()
    expect(WEEKEND_ADDRESSES.rewrite('ww', fc5, sessions)).toBe('fc5')
  })

  it('weekends: initials two weekends share become the id', () => {
    const sessions = ["Women's Weekend", 'Winter Weekend'].map((name, i) =>
      named({ year: 2026, id: i + 1, name, type: 'adult' })
    )
    const [first] = sessions
    if (!first) throw new Error('fixture')
    expect(WEEKEND_ADDRESSES.rewrite('fc9', first, sessions)).toBe('1')
  })
})

describe('counterpartInSeason (a filter that holds a session)', () => {
  const pick = (name: string) => {
    const row = ROWS.find((r) => r.year === 2026 && r.name === name)
    if (!row) throw new Error('fixture')
    return named(row)
  }

  it('follows the same rules as a flip', () => {
    const at = (name: string) =>
      counterpartInSeason(pick(name), 2027, listOf(ROWS, 2027), indexOf(ROWS))?.name
    expect(at('Taste of Camp 1')).toBe('Taste of Camp')
    expect(at('Session 3a')).toBe('Session 3')
  })

  it('is empty when nothing continues it', () => {
    expect(counterpartInSeason(pick('Session 3a'), 2027, [], indexOf(ROWS))).toBeUndefined()
  })
})
