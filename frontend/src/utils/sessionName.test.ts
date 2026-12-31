/**
 * `sessionName` — the one session-name entry point (kindred#2763).
 *
 * One row per program per form, so a reader can see every rendering of one
 * program side by side. The wider corpus is in `sessionName.pins.test.ts`.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { namesApart } from './namesApart'
import { SESSION_NAME_FORMS, seasonSessionNames, sessionName } from './sessionName'
import type { SessionNameForm, TypedSessionName } from './sessionName'

type Row = Readonly<Record<SessionNameForm, string>>

/**
 * [program, session_type, name, output per form]. Three forms and no more: owner, 2026-12-23 (#2790).
 */
const TABLE: ReadonlyArray<readonly [string, string, string, Row]> = [
  [
    'summer main',
    'main',
    'Session 2 (Grades 4-6)',
    {
      full: 'Session 2 (Grades 4-6)',
      short: 'Session 2 (Grades 4-6)',
      tiny: 'S2', // #2790 owner ruling 2026-10-09 (was '2')
    },
  ],
  [
    'embedded',
    'embedded',
    'Session 2a',
    {
      full: 'Session 2a',
      short: 'Session 2a',
      tiny: 'S2a', // #2790 owner ruling 2026-10-09 (was '2a')
    },
  ],
  [
    'Taste of Camp (embedded)',
    'embedded',
    'Taste of Camp 2',
    {
      full: 'Taste of Camp 2',
      short: 'Taste of Camp 2',
      tiny: 'Taste 2',
    },
  ],
  [
    'AG',
    'ag',
    'All-Gender Cabin-Session 2 (7th & 8th grades)',
    {
      full: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
      short: 'AG 2 (7-8)',
      tiny: 'AG 2', // #2790 owner ruling 2026-10-09 (was '2')
    },
  ],
  [
    'Quest',
    'quest',
    'Teen Adventure Quests',
    {
      full: 'Teen Adventure Quests',
      short: 'Teen Adventure Quests',
      // #2790: an unmapped quest reads as its name whole, never an invented
      // abbreviation (was the generic 'Quest').
      tiny: 'Teen Adventure Quests',
    },
  ],
  [
    'teen (SCIT)',
    'scit',
    'SCIT: Rising 12th',
    {
      full: 'SCIT: Rising 12th',
      short: 'SCIT: Rising 12th',
      tiny: 'SCIT: Rising 12th', // #2790: an unmapped teen name reads whole (was '12t')
    },
  ],
  [
    'family',
    'family',
    'Family Camp 5: JFAM Weekend (w/ kids 10 and under)',
    {
      full: 'Family Camp 5: JFAM Weekend (w/ kids 10 and under)',
      short: 'Family Camp 5', // #2790 owner ruling 2026-10-09: no subtitle
      tiny: 'FC5',
    },
  ],
  [
    'family, 2017-2019 legacy name',
    'family',
    'Fall Family Camp II',
    {
      full: 'Fall Family Camp II',
      short: 'Family Camp 5', // #2790, 2026-12-23: as the camper page has always read it
      tiny: 'FC5',
    },
  ],
  [
    'adult',
    'adult',
    "Women's Weekend (3 nights)",
    {
      full: "Women's Weekend (3 nights)",
      short: "Women's Weekend",
      tiny: 'WW', // #2790 owner ruling 2026-10-09 (was the identity whole)
    },
  ],
  [
    // kindred#3213: adult-only guests of Family Camp 4, registered from 2027.
    'family adult (Adult Reg)',
    'family_adult',
    'Adult Reg: Family Camp 4 (Labor Day Weekend)',
    {
      full: 'Adult Reg: Family Camp 4 (Labor Day Weekend)',
      short: 'Family Camp 4 Adults',
      tiny: 'FC4 Adults',
    },
  ],
]

describe('sessionName — one row per program per form', () => {
  for (const [program, sessionType, name, row] of TABLE) {
    describe(`${program}: ${name}`, () => {
      it.each(SESSION_NAME_FORMS)('%s', (form) => {
        expect(sessionName(name, sessionType, form, 2027)).toBe(row[form])
      })
    })
  }
})

describe('sessionName — an Adult Reg session reads as its weekend, plus "Adults" (kindred#3213)', () => {
  it.each<[string, string]>([
    ['Adult Reg: Family Camp 6', 'Family Camp 6'],
    ['Adult Reg: Prospective Families Weekend', 'Prospective Families Weekend'],
    ['adult reg:  Family Camp 2 (Pride Weekend)', 'Family Camp 2: Pride Weekend'],
  ])('%s', (adultReg, weekend) => {
    for (const form of ['short', 'tiny'] as const) {
      expect(sessionName(adultReg, 'family_adult', form, 2027)).toBe(
        `${sessionName(weekend, 'family', form, 2027)} Adults`
      )
    }
  })

  it('never falls through to the summer rules', () => {
    expect(sessionName('Adult Reg: Family Camp 6', 'family_adult', 'tiny', 2027)).not.toBe(
      sessionName('Adult Reg: Family Camp 6', 'main', 'tiny', 2027)
    )
  })
})

describe('sessionName — the closed set of forms', () => {
  it('is exactly these three, longest first (owner, 2026-12-23, #2790)', () => {
    expect(SESSION_NAME_FORMS).toEqual(['full', 'short', 'tiny'])
  })
})

describe('sessionName — an empty name', () => {
  it.each(SESSION_NAME_FORMS)('%s is empty: the page says what a missing name reads as', (form) => {
    expect(sessionName('', 'main', form, 2027)).toBe('')
    expect(sessionName('', 'family', form, 2027)).toBe('')
  })
})

describe('sessionName — the type decides, never the name', () => {
  const ag = 'All-Gender Cabin-Session 2 (7th & 8th grades)'
  it.each(['', 'main'])('an AG name typed %j is taken at its word', (type) => {
    expect(sessionName(ag, type, 'short', 2027)).toBe(ag)
  })

  it('an AG cabin named as its parent (the record decided) reads as that name', () => {
    expect(sessionName('Session 2', 'ag', 'short', 2027)).toBe('Session 2')
  })
})

describe('sessionName — tiny never invents an abbreviation', () => {
  // The rule `weekendLabel` was built on (kindred#2393) carried over to the
  // whole tiny form: it abbreviates only what CampMinder NUMBERED, or what
  // the owner explicitly MAPPED. Anything else reads as its own identity.
  // Initials are how "Fall Family Camp I" and "II" both became FFCI.
  const INITIALS = /^[A-Z]{2,}\d*$/

  it.each([
    ['Fall Family Camp IV', 'Fall Family Camp IV'],
    ['Summer Family Retreat', 'Summer Family Retreat'],
    ['Prospective Families Weekend', 'Prospective Families Weekend'],
    ['JFAM Spring Gathering: Sukkot', 'JFAM Spring Gathering'],
    ['Keshet Weekend', 'Keshet Weekend'],
  ])('an unmapped family weekend, %j, reads whole', (name, expected) => {
    const tiny = sessionName(name, 'family', 'tiny', 2027)
    expect(tiny).toBe(expected)
    expect(tiny).not.toMatch(INITIALS)
  })

  // The owner has supplied no adult vocabulary (ruling 2026-09-23), so an
  // adult program has no tiny form at all — not even a CampMinder number,
  // which a family weekend would be abbreviated from.
  it.each([
    // Women's / Men's Weekend left this list: #2790 owner ruling 2026-10-09
    // maps them to WW / MW (pinned in the #2790 block below). Every OTHER
    // adult program still reads whole.
    ['Divorce & Discovery: A Jewish Healing Retreat', 'Divorce & Discovery'],
    ["Men's Retreat 2", "Men's Retreat 2"],
    ['Winter Service Weekend', 'Winter Service Weekend'],
  ])('an adult program, %j, is never abbreviated', (name, expected) => {
    const tiny = sessionName(name, 'adult', 'tiny', 2027)
    expect(tiny).toBe(expected)
    expect(tiny).not.toMatch(INITIALS)
  })

  it('still abbreviates what CampMinder numbered or the owner mapped', () => {
    expect(sessionName('Family Camp 1: Memorial Day Weekend', 'family', 'tiny', 2027)).toBe('FC1')
    expect(sessionName('Spring Family Camp', 'family', 'tiny', 2027)).toBe('FC1')
    expect(sessionName('JFAM Winter Family Camp', 'family', 'tiny', 2027)).toBe('WFC')
    expect(sessionName('Ready, Set, Camp', 'family', 'tiny', 2027)).toBe('RSC')
  })
})

describe('sessionName — short', () => {
  // Owner, 2026-09-22: an adult weekend's qualifier (nights, a fee) is noise. A summer name's parenthetical is not.
  it.each([
    ["Women's Weekend (2 nights)", 'adult', "Women's Weekend"],
    ["Men's Weekend", 'adult', "Men's Weekend"],
    ['Divorce & Discovery: A Jewish Healing Retreat (full price)', 'adult', 'Divorce & Discovery'],
    ['Spring Service Weekend ($118 fee)', 'adult', 'Spring Service Weekend'],
    ['Session 2 (Grades 4-6)', 'main', 'Session 2 (Grades 4-6)'],
  ])('%j (%s) → %s', (name, type, expected) => {
    expect(sessionName(name, type, 'short', 2027)).toBe(expected)
  })

  it.each([
    ['All-Gender Cabin-Session 2 (7th - 9th grades)', 'AG 2 (7-9)'],
    ['Session 4 (All-Gender Cabin)-6th & 7th grades', 'AG 4 (6-7)'],
    ['Session B (All-Gender Cabins)', 'AG B'],
    ['AG-Session 3 (4th - 6th grades)', 'AG 3 (4-6)'],
  ])('AG %j → %s', (name, expected) => {
    expect(sessionName(name, 'ag', 'short', 2027)).toBe(expected)
  })

  it('never cuts a long name', () => {
    const long = 'Some Very Long Session Name That Goes On Forever'
    expect(sessionName(long, 'main', 'short', 2027)).toBe(long)
  })
})

describe('sessionName — tiny, for summer', () => {
  // The solver labels its runs with the same words (bunking/session_name.py, test_session_name.py).
  const { cases } = JSON.parse(
    readFileSync(resolve(__dirname, '../../../tests/fixtures/session_name_cases.json'), 'utf-8')
  ) as { cases: Array<{ name: string; session_type: string; tiny: string }> }
  it.each(cases)('$name ($session_type) → $tiny, as the solver prints it', (c) => {
    expect(sessionName(c.name, c.session_type, 'tiny', 2027)).toBe(c.tiny)
  })

  it.each([
    // A 4-digit year is not a cohort number.
    ['Taste of Camp 2025', 'main', 'Taste'],
    ['Taste of Camp 10', 'main', 'Taste 10'],
    ['A Taste of Camp (All-Gender Cabin)', 'ag', 'Taste'],
    ['Some AG Session 2', 'ag', 'AG 2'],
    ['Session 2 All-Gender', 'ag', 'AG 2'],
    ['Camp Week 4', 'main', '4'],
    ['Week 2a Program', 'main', '2a'],
    ['Special Event', 'main', 'Special'],
  ])('%j (%s) → %s', (name, type, expected) => {
    expect(sessionName(name, type, 'tiny', 2027)).toBe(expected)
  })
})

/**
 * One clash rule (owner, 2026-12-23, #2790): when two sessions of one season would print the same, both use the next
 * longer name: tiny, then short, then full.
 */
describe('seasonSessionNames', () => {
  const ag = (grades: string) => ({
    name: `All-Gender Cabin-Session 2 (${grades} grades)`,
    session_type: 'ag',
  })
  const s2 = { name: 'Session 2', session_type: 'main' }
  const adult = (name: string) => ({ name, session_type: 'adult' })

  it('two that would print the same tiny name both print their short one', () => {
    expect(seasonSessionNames([s2, ag('5th & 6th'), ag('7th & 8th')], 'tiny', 2027)).toEqual([
      'S2',
      'AG 2 (5-6)',
      'AG 2 (7-8)',
    ])
  })

  it('tells a weekend with a year in front of its name from the plain one', () => {
    const [dated, plain] = ['2021 Family Camp 6', 'Family Camp 6'].map((name) => ({
      name,
      session_type: 'family',
    })) as [TypedSessionName, TypedSessionName]
    expect(seasonSessionNames([dated], 'tiny', 2027)).toEqual(['FC6'])
    expect(seasonSessionNames([dated, plain], 'tiny', 2027)).toEqual([dated.name, plain.name])
  })

  it('goes on to the full name when the short ones are the same too', () => {
    const [two, three] = [adult("Women's Weekend (2 nights)"), adult("Women's Weekend (3 nights)")]
    expect(seasonSessionNames([two, three], 'tiny', 2027)).toEqual([two.name, three.name])
    expect(seasonSessionNames([two, three], 'short', 2027)).toEqual([two.name, three.name])
  })

  it('skips a short name that says less than the tiny one', () => {
    // Both read "Taste"; the cabin's short form is a bare "AG", which names no session.
    const [taste, cabin] = [
      { name: 'Taste of Camp', session_type: 'main' },
      { name: 'A Taste of Camp (All-Gender Cabin)', session_type: 'ag' },
    ]
    expect(seasonSessionNames([taste, cabin], 'tiny', 2027)).toEqual([taste.name, cabin.name])
  })

  it('a name nothing clashes with stays as it is', () => {
    expect(seasonSessionNames([s2, ag('7th & 8th')], 'tiny', 2027)).toEqual(['S2', 'AG 2'])
  })

  it('one session listed twice does not clash with itself', () => {
    expect(seasonSessionNames([s2, s2], 'tiny', 2027)).toEqual(['S2', 'S2'])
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

/**
 * kindred#2790 — the owner's tiny / short vocabulary (ruling 2026-10-09).
 * Real shapes come from the synced `camp_sessions` names; the camp's own name
 * is `{camp}` here and never appears in a rule.
 */
describe('sessionName — #2790 tiny vocabulary', () => {
  it.each([
    ["Women's Weekend", 'WW'],
    ["Women's Weekend (3 nights)", 'WW'],
    ["Men's Weekend", 'MW'],
  ])('adult %j → %s', (name, expected) => {
    expect(sessionName(name, 'adult', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['Adults Unplugged', 'Adults Unplugged'],
    ['Divorce & Discovery: A Jewish Healing Retreat', 'Divorce & Discovery'],
    ["Men's Retreat 2", "Men's Retreat 2"],
  ])('any other adult program, %j, keeps its identity whole', (name, expected) => {
    expect(sessionName(name, 'adult', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['Northwest Canada Quest', 'NW Canada'],
    ['Quest H20', 'H20'], // #2790, 2026-12-23: CampMinder's zero
    ['Rock and River Quest', 'Rock & River'],
    ['Sierra Slam Quest', 'Sierra Slam'],
    ['Surf `n` Turf Quest', 'Surf n Turf'],
    ['Taste of Quest', 'Taste Quest'],
    ['Women of the Wild Quest', 'WotW'],
  ])('quest %j → %s', (name, expected) => {
    expect(sessionName(name, 'quest', 'tiny', 2027)).toBe(expected)
  })

  // The backticks go; the zero stays, as CampMinder has it (owner, 2026-12-23).
  it.each([
    ['Quest H20', 'Quest H20'],
    ['Surf `n` Turf Quest', 'Surf n Turf Quest'],
    ['Rock and River Quest', 'Rock and River Quest'],
    ['Women of the Wild Quest', 'Women of the Wild Quest'],
  ])('quest %j reads %s in the short form', (name, expected) => {
    expect(sessionName(name, 'quest', 'short', 2027)).toBe(expected)
  })

  it.each([
    ['Magical Mystery Tour', 'Magical Mystery Tour'],
    ['Sierra Slam Quest 2', 'Sierra Slam Quest 2'],
    ['Quest Session 2: Backpacking the High Sierra', 'Quest Session 2'],
  ])('an UNMAPPED quest, %j, reads as its name whole, never invented', (name, expected) => {
    expect(sessionName(name, 'quest', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['Session 2', 'main', 'S2'],
    ['Session 3', 'main', 'S3'],
    ['Session 2 (Grades 4-6)', 'main', 'S2'],
    ['Session 2a', 'embedded', 'S2a'],
    ['Session 3b', 'embedded', 'S3b'],
    ['Taste of Camp 1', 'main', 'Taste 1'],
    ['Taste of Camp 2', 'embedded', 'Taste 2'],
    ['Taste of Camp', 'main', 'Taste'],
    ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'ag', 'AG 2'],
    ['Session 4 (All-Gender Cabin)-6th & 7th grades', 'ag', 'AG 4'],
    ['Session B (All-Gender Cabins)', 'ag', 'AG B'],
    ['AG Session 4', 'ag', 'AG 4'],
  ])('summer %j (%s) → %s', (name, type, expected) => {
    expect(sessionName(name, type, 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ["{camp}'s B*Mitzvah Program Year 1 - East Bay", 'BM1 EB'],
    ["{camp}'s B*Mitzvah Program Year 1 - San Francisco", 'BM1 SF'],
    ["{camp}'s B*Mitzvah Program Year 2 - East Bay", 'BM2 EB'],
    ["{camp}'s B*Mitzvah Program Year 2 - San Francisco", 'BM2 SF'],
    // No ruled region, or no year: never invent one — the name whole.
    [
      "B'nai Mitzvah Program Year 1 - South Peninsula",
      "B'nai Mitzvah Program Year 1 - South Peninsula",
    ],
    ['{camp} B*Mitzvah Fall 2025 Shabbaton', '{camp} B*Mitzvah Fall 2025 Shabbaton'],
  ])('B*Mitzvah %j → %s', (name, expected) => {
    expect(sessionName(name, 'bmitzvah', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['Hebrew 1 - Wednesdays at 4pm', 'Heb 1'],
    ['Hebrew 2 - Wednesdays at 5:15pm', 'Heb 2'],
    ['Hebrew 1', 'Heb 1'],
  ])('Hebrew %j → %s', (name, expected) => {
    expect(sessionName(name, 'hebrew', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['{camp} Family School - East Bay cohort', 'TFS EB'],
    ['{camp} Family School - San Francisco cohort', 'TFS SF'],
    // The cohort after the dash names the region, even when the name mentions the other one.
    ['Family School - San Francisco cohort (East Bay families welcome)', 'TFS SF'],
    ['{camp} Family School (Marin Cohort)', '{camp} Family School (Marin Cohort)'],
  ])('Family School %j → %s', (name, expected) => {
    expect(sessionName(name, 'school', 'tiny', 2027)).toBe(expected)
  })

  it.each([
    ['Counselor In-Training', 'scit', 'CIT'],
    ['Specialist In-Training', 'scit', 'SIT'],
    ['Teen Leadership Institute', 'tli', 'TLI'],
    ['Teen Winter Retreat', 'teen', 'TWR'],
    ['Teen Winter Retreat (December)', 'teen', 'TWR'],
    ['Staff Kids at Camp', 'other', 'Staff Kids'],
    ['{camp} Board', 'other', 'Board'],
    ['Gold Rush', 'other', 'Gold Rush'],
    ['{camp} Israel Program: Leadership in Action', 'other', '{camp} Israel Program'],
  ])('%j (%s) → %s', (name, type, expected) => {
    expect(sessionName(name, type, 'tiny', 2027)).toBe(expected)
  })

  it('the "other" mappings are anchored, so a stray word does not collapse a name', () => {
    expect(sessionName('Board Game Weekend', 'other', 'tiny', 2027)).toBe('Board Game Weekend')
    expect(sessionName('Board Retreat 2027', 'other', 'tiny', 2027)).toBe('Board Retreat 2027')
    expect(sessionName('Gold Rush Reunion', 'other', 'tiny', 2027)).toBe('Gold Rush Reunion')
    expect(sessionName('{camp} Board', 'other', 'tiny', 2027)).toBe('Board')
  })

  it('an unmapped teen name reads whole, so two trips never collapse onto one label', () => {
    expect(sessionName('TLI: Camp to Portland', 'tli', 'tiny', 2027)).toBe('TLI: Camp to Portland')
    expect(sessionName('TLI: Portland to Camp', 'tli', 'tiny', 2027)).toBe('TLI: Portland to Camp')
    expect(sessionName('SCIT: Rising 12th', 'scit', 'tiny', 2027)).toBe('SCIT: Rising 12th')
  })

  it('leaves Family Camp FC1..FC8, WFC and RSC unchanged', () => {
    expect(sessionName('Family Camp 8: JFAM Weekend', 'family', 'tiny', 2027)).toBe('FC8')
    expect(sessionName('Winter Family Camp', 'family', 'tiny', 2027)).toBe('WFC')
    expect(sessionName('Ready, Set, Camp', 'family', 'tiny', 2027)).toBe('RSC')
    expect(sessionName('Spring Family Retreat', 'family', 'tiny', 2027)).toBe('Spring FR')
  })
})

describe('sessionName — #2790 short vocabulary', () => {
  it.each([
    ["{camp}'s B*Mitzvah Program Year 1 - East Bay", 'B*Mitzvah Y1 East Bay'],
    ["{camp}'s B*Mitzvah Program Year 1 - San Francisco", 'B*Mitzvah Y1 San Francisco'],
    ["{camp}'s B*Mitzvah Program Year 2 - East Bay", 'B*Mitzvah Y2 East Bay'],
    ["{camp}'s B*Mitzvah Program Year 2 - San Francisco", 'B*Mitzvah Y2 San Francisco'],
    // Not a ruled region: stays as short does today (whole).
    [
      "B'nai Mitzvah Program Year 1 - South Peninsula",
      "B'nai Mitzvah Program Year 1 - South Peninsula",
    ],
  ])('B*Mitzvah %j → %s', (name, expected) => {
    expect(sessionName(name, 'bmitzvah', 'short', 2027)).toBe(expected)
  })

  it.each([
    ['Hebrew 1 - Wednesdays at 4pm', 'Hebrew 1 · Wed 4pm'],
    ['Hebrew 2 - Wednesdays at 5:15pm', 'Hebrew 2 · Wed 5:15pm'],
    ['Hebrew 1 - Wednesdays at 5:00pm', 'Hebrew 1 · Wed 5:00pm'],
    ['Hebrew 1', 'Hebrew 1'],
  ])('Hebrew %j → %s', (name, expected) => {
    expect(sessionName(name, 'hebrew', 'short', 2027)).toBe(expected)
  })

  it.each([
    ['{camp} Family School - East Bay cohort', 'Family School EB'],
    ['{camp} Family School - San Francisco cohort', 'Family School SF'],
    ['Family School - San Francisco cohort (East Bay families welcome)', 'Family School SF'],
    ['{camp} Family School (Marin Cohort)', '{camp} Family School (Marin Cohort)'],
  ])('Family School %j → %s', (name, expected) => {
    expect(sessionName(name, 'school', 'short', 2027)).toBe(expected)
  })

  it.each([
    ['Family Camp 2: Keshet LGBTQ Weekend', 'Family Camp 2'],
    ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'Family Camp 5'],
    ['Family Camp 10: Labor Day Weekend', 'Family Camp 10'],
    ['Family Camp 3', 'Family Camp 3'],
    ['Ready, Set, Camp', 'Ready, Set, Camp'],
    ['Winter Family Camp', 'Winter Family Camp'],
    // #2790, 2026-12-23: the camper page's two rules, now every page's.
    ['JFAM Winter Family Camp', 'Winter Family Camp'],
    ['Spring Family Camp', 'Family Camp 1'],
    ['Prospective Families Weekend', 'Prospective Families Weekend'],
  ])('Family Camp short carries no subtitle: %j → %s', (name, expected) => {
    expect(sessionName(name, 'family', 'short', 2027)).toBe(expected)
  })

  it('leaves everything else whole', () => {
    expect(sessionName('Session 2', 'main', 'short', 2027)).toBe('Session 2')
    expect(sessionName('Rock and River Quest', 'quest', 'short', 2027)).toBe('Rock and River Quest')
    expect(sessionName("Women's Weekend (3 nights)", 'adult', 'short', 2027)).toBe(
      "Women's Weekend"
    )
    expect(sessionName('Gold Rush', 'other', 'short', 2027)).toBe('Gold Rush')
    expect(sessionName('Counselor In-Training', 'scit', 'short', 2027)).toBe(
      'Counselor In-Training'
    )
  })

  it('leaves full unchanged for every ruled program', () => {
    const n = "{camp}'s B*Mitzvah Program Year 1 - East Bay"
    expect(sessionName(n, 'bmitzvah', 'full', 2027)).toBe(n)
    expect(sessionName('Hebrew 1 - Wednesdays at 4pm', 'hebrew', 'full', 2027)).toBe(
      'Hebrew 1 - Wednesdays at 4pm'
    )
  })
})
