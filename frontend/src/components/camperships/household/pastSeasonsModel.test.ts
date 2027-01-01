/** The Past seasons tab's words, rows and CSV (#3526; the owner's layout A, 2026-12-23). */
import { describe, expect, it } from 'vitest'

import type { ApiAidPastSeason, ApiAidPastSeasons } from '../../../types/api-types'
import {
  away,
  camper,
  figures,
  IGWE,
  MARCHETTI,
  pastSeasons,
  season,
  stay,
  THORNQUIST,
} from './pastSeasonsFixtures'
import {
  earlierYears,
  nothingToCompare,
  pastSeasonsCsv,
  pastSections,
  undecidedWords,
  type PastEntry,
} from './pastSeasonsModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const NAMES = { summer: 'At Camp', family_camp: 'Family Camp', bmitzvah: 'TBM' }

const entriesOf = (read: ApiAidPastSeasons, band = 'At Camp', all = true): readonly PastEntry[] =>
  pastSections(read, NAMES, all).find((s) => s.band === band)?.entries ?? []
const entry = (read: ApiAidPastSeasons, year: number, band = 'At Camp') =>
  entriesOf(read, band).find((e) => e.year === year)!
/** One summer season on its own. */
const only = (one: ApiAidPastSeason, over: Partial<ApiAidPastSeasons> = {}) =>
  entry(pastSeasons({ programs: [{ program: 'summer', seasons: [one] }], ...over }), one.year)

const EMMA = camper(
  1000001,
  'Emma',
  [stay('Session 2', 19, 6000)],
  figures(6000, 2000, 1500, 0, [25, 0, 75])
)
const LIAM = camper(
  1000002,
  'Liam',
  [stay('Session 3', 19, 6000)],
  figures(6000, 2000, 1500, 0, [25, 0, 75])
)
const BOTH = figures(12000, 4000, 3000, 0, [25, 0, 75])

describe('pastSections: which seasons show', () => {
  it('shows this season and the three before it, and names the earlier ones to open', () => {
    expect(entriesOf(THORNQUIST, 'At Camp', false).map((e) => e.year)).toEqual([
      2027, 2026, 2025, 2024,
    ])
    expect(earlierYears(THORNQUIST)).toEqual([2023, 2022])
    expect(entriesOf(THORNQUIST).map((e) => e.year)).toEqual([2027, 2026, 2025, 2024, 2023, 2022])
  })

  it('counts three back from the season the page is on, not from the newest', () => {
    const older = {
      ...THORNQUIST,
      year: 2025,
      programs: [
        {
          program: 'summer' as const,
          seasons: THORNQUIST.programs[0]!.seasons.filter((s) => s.year <= 2025),
        },
      ],
    }
    expect(entriesOf(older, 'At Camp', false).map((e) => e.year)).toEqual([2025, 2024, 2023, 2022])
    expect(earlierYears(older)).toEqual([])
  })

  it('keeps each program to its own band, and Across programs last, only when one of its seasons shows', () => {
    expect(pastSections(MARCHETTI, NAMES, false).map((s) => s.band)).toEqual([
      'At Camp',
      'Family Camp',
      'Across programs',
    ])
    const old = { ...MARCHETTI, across: [{ ...MARCHETTI.across[0]!, year: 2022 }] }
    expect(pastSections(old, NAMES, false).map((s) => s.band)).toEqual(['At Camp', 'Family Camp'])
    expect(earlierYears(old)).toEqual([2023, 2022])
  })

  it('has nothing to compare in a first season, or with no season at all', () => {
    expect(nothingToCompare(IGWE)).toBe(
      'Nothing to compare yet: this family has no season with the camp from 2022 to 2026.'
    )
    expect(
      nothingToCompare({
        ...IGWE,
        year: 2023,
        programs: IGWE.programs.map((p) => ({
          ...p,
          seasons: p.seasons.map((s) => ({ ...s, year: 2023 })),
        })),
      })
    ).toBe('Nothing to compare yet: this family has no season with the camp in 2022.')
    expect(nothingToCompare(THORNQUIST)).toBeNull()
  })

  it('never says a family was not at camp when it only had no aid', () => {
    // The server lists programs with an ask, a request or aid, so a family that always paid in full has none.
    expect(nothingToCompare(pastSeasons())).toBe(
      'Nothing to compare yet: no aid figures for this family from 2022 to 2026.'
    )
  })
})

describe('who was there', () => {
  it("puts one camper on the season's own line, and several under a count", () => {
    expect(entry(THORNQUIST, 2025)).toMatchObject({
      name: { who: 'Clementine', where: 'Session 3 · 19 nights' },
      lines: [],
    })
    const two = entry(THORNQUIST, 2026)
    expect(two).toMatchObject({ name: { who: '2 campers', where: '' }, total: true })
    expect(two.lines.map((l) => `${l.name.who} · ${l.name.where}`)).toEqual([
      'Clementine · Session 2 · 19 nights',
      'Barnaby · Starter Camp 1 · 5 nights',
    ])
  })

  it('names a Family Camp by its number, with its full name in the title', () => {
    expect(entry(MARCHETTI, 2026, 'Family Camp').name).toEqual({
      who: 'Family of 5',
      where: 'Family Camp 4 · 3 nights',
      title: 'Family Camp 4: Labor Day Weekend',
    })
  })

  it('says a year away in the program’s own words', () => {
    expect(entry(THORNQUIST, 2024)).toMatchObject({ away: true, name: { who: 'Not at camp' } })
    expect(entry(MARCHETTI, 2024, 'Family Camp').name.who).toBe('Not at Family Camp')
  })

  it('says when a form asked for somebody who did not come', () => {
    expect(only(away(2025, { asked_not_here: 900 })).name.who).toBe(
      'Not at camp. An aid form asked for $900.'
    )
    expect(only(season(2025, [EMMA], EMMA, { asked_not_here: 900 })).notes).toEqual([
      'An aid form also asked for $900 for someone who did not come.',
    ])
    // The open season has not happened, so nobody has missed it yet.
    expect(only(season(2027, [EMMA], EMMA, { so_far: true, asked_not_here: 900 })).notes).toEqual([
      'An aid form also asked for $900 for someone not enrolled now.',
    ])
    // "Also" only beside an ask for somebody who did come.
    const noAsk = figures(6000, null, 0, 0, [0, 0, 100])
    const came = camper(1000001, 'Emma', [stay('Session 2', 19, 6000)], noAsk)
    expect(only(season(2025, [came], noAsk, { asked_not_here: 900 })).notes).toEqual([
      'Enrolled, with no ask on an aid form.',
      'An aid form asked for $900 for someone who did not come.',
    ])
  })

  it('keeps aid held for a season nobody was at', () => {
    const held = only(season(2024, [], figures(null, null, 300, 0, null), { camp_not_split: 300 }))
    expect(held.away).toBe(false)
    expect(held.name.who).toBe('Not at camp, but aid is posted')
    expect(held.notes).toEqual([])
  })

  it('lists several sessions of one camper together, and leaves out nights a program does not have', () => {
    const twice = camper(
      1000001,
      'Emma',
      [stay('Starter Camp', 5, 2000), stay('Session 3', 19, 6000)],
      figures(8000, null, 0, 0, [0, 0, 100])
    )
    expect(only(season(2025, [twice], twice)).name.where).toBe(
      'Starter Camp (5 nights), Session 3 (19 nights)'
    )
    const allYear = camper(
      1000001,
      'Emma',
      [stay('Year 1', null, 3000)],
      figures(3000, 900, 900, 0, [30, 0, 70])
    )
    expect(only(season(2025, [allYear], allYear)).name.where).toBe('Year 1')
  })

  it('says when a request names no session', () => {
    const none = camper(1000001, 'Emma', [], figures(null, 900, null, 0, null, [null, null, null]))
    expect(only(season(2027, [none], none, { so_far: true })).name.where).toBe('no session yet')
  })
})

describe('what changed, and what is not known', () => {
  it('notes a session whose length changed, once for all who were in it', () => {
    expect(entry(THORNQUIST, 2027).notes).toEqual([
      'Session 2 is 12 nights this year, down from 19 in 2026.',
    ])
    expect(entry(THORNQUIST, 2023).notes[0]).toBe('Starter Camp was 5 nights, up from 4 in 2022.')
  })

  it.each([
    [
      { year: 2025, count: 1, added: ['Barnaby'], back: [], gone: [] },
      '2 campers, up from 1 in 2025: Barnaby is new.',
    ],
    [
      { year: 2025, count: 3, added: [], back: [], gone: ['Noah'] },
      '2 campers, down from 3 in 2025: without Noah.',
    ],
    [
      { year: 2024, count: 2, added: ['Liam'], back: [], gone: ['Noah'] },
      '2 campers, as in 2024: Liam is new, without Noah.',
    ],
    [
      { year: 2025, count: 0, added: ['Emma', 'Liam'], back: [], gone: [] },
      '2 campers, up from 0 in 2025: Emma and Liam are new.',
    ],
    [
      { year: 2025, count: 1, added: [], back: ['Liam'], gone: [] },
      '2 campers, up from 1 in 2025: Liam is back.',
    ],
    [
      { year: 2025, count: 1, added: ['Emma'], back: ['Liam'], gone: ['Noah'] },
      '2 campers, up from 1 in 2025: Emma is new, Liam is back, without Noah.',
    ],
  ])('notes who is new, back or gone', (campers_before, words) => {
    expect(only(season(2026, [EMMA, LIAM], BOTH, { campers_before })).notes).toEqual([words])
  })

  it('notes aid posted with no program, all of it or a part', () => {
    expect(entry(THORNQUIST, 2023).notes[1]).toBe(
      'The aid was posted with no program, so it is counted here, the only program it could be for.'
    )
    expect(only(season(2024, [EMMA], EMMA, { aid_without_program: 400 })).notes).toEqual([
      '$400 of the aid was posted with no program, so it is counted here, the only program it could be for.',
    ])
  })

  it('notes a season with no ask on a form and no aid', () => {
    expect(entry(MARCHETTI, 2023).notes).toEqual(['Enrolled, with no ask on an aid form.'])
  })

  it('notes a split between campers nobody recorded, before rounds and since', () => {
    expect(entry(MARCHETTI, 2024).notes).toEqual([
      '2 campers, up from 1 in 2023: Tamsin is new.',
      "Neither CampMinder nor that year's sheet says which camper the camp aid was for.",
    ])
    const grants = season(2024, [EMMA, LIAM], BOTH, { camp_not_split: 100, outside_not_split: 50 })
    expect(only(grants).notes).toEqual([
      "Neither CampMinder nor that year's sheet says which camper the camp aid and grants were for.",
    ])
    const since = season(
      2026,
      [EMMA, LIAM],
      { ...BOTH, rounds: [2900, null, null] },
      { camp_not_split: 100 }
    )
    expect(only(since).notes).toEqual(['$100 of the camp aid is on no one camper.'])
    const both = { ...since, outside_not_split: 50 }
    expect(only(both).notes).toEqual([
      '$100 of the camp aid and $50 of the grants are on no one camper.',
    ])
  })

  // The server also leaves out a price when two fees could each be the session's.
  it('notes a price no fee gives, without saying nothing was billed', () => {
    const unpriced = camper(
      1000001,
      'Emma',
      [stay('Session 2', 19, null)],
      figures(null, 900, 700, 0, null)
    )
    expect(only(season(2022, [unpriced], unpriced)).notes).toEqual([
      'No price: no CampMinder fee could be matched to Session 2.',
    ])
  })

  it('notes aid past the price', () => {
    const over = camper(
      1000001,
      'Emma',
      [stay('Session 2', 19, 1000)],
      figures(1000, 900, 900, 300, [90, 10, 0])
    )
    expect(only(season(2025, [over], over)).notes).toEqual([
      'Camp aid and grants came to $200 more than the price.',
    ])
    const cents = camper(
      1000001,
      'Emma',
      [stay('Session 2', 19, 1000)],
      figures(1000, 900, 900, 100.28, [90, 10, 0])
    )
    expect(only(season(2025, [cents], cents)).notes).toEqual([
      'Camp aid and grants came to less than $1 more than the price.',
    ])
  })

  it('names the camper whose aid passed the price, when the season has several', () => {
    // Emma's aid is above her own price and Liam has none, so the season's line itself is not over its price.
    const over = { ...EMMA, ...figures(6000, 2000, 6500, 0, [100, 0, 0]) }
    const none = { ...LIAM, ...figures(6000, 2000, 0, 0, [0, 0, 100]) }
    const totals = { ...figures(12000, 4000, 6500, 0, [50, 0, 50]), family_share: 6000 }
    expect(only(season(2025, [over, none], { ...totals, over_price: 500 })).notes).toEqual([
      "Emma's camp aid and grants came to $500 more than the price, which lowers nobody else's share.",
    ])
    const both = { ...LIAM, ...figures(6000, 2000, 6300, 0, [100, 0, 0]) }
    expect(only(season(2025, [over, both], { ...totals, over_price: 800 })).notes).toEqual([
      "Emma's camp aid and grants came to $500 more than the price.",
      "Liam's camp aid and grants came to $300 more than the price.",
    ])
  })

  it('says it of the season when the money past the price is on no one camper', () => {
    const totals = figures(12000, 4000, 12400, 0, [100, 0, 0])
    expect(only(season(2025, [EMMA, LIAM], totals, { camp_not_split: 12400 })).notes).toEqual([
      "Neither CampMinder nor that year's sheet says which camper the camp aid was for.",
      'Camp aid and grants came to $400 more than the price.',
    ])
  })

  it('says why the total is more than the rounds, and for whom', () => {
    const more = (f: typeof BOTH, beyond: number) => ({
      ...f,
      rounds: [1000, null, null],
      camp_beyond_rounds: beyond,
    })
    const alone = { ...EMMA, ...more(EMMA, 500) }
    expect(only(season(2026, [alone], more(EMMA, 500))).notes).toEqual([
      'CampMinder holds $500 more camp aid than the rounds add up to.',
    ])
    expect(only(season(2026, [alone, LIAM], more(BOTH, 500))).notes).toEqual([
      'CampMinder holds $500 more camp aid for Emma than the rounds add up to.',
    ])
    const loose = season(2026, [EMMA, LIAM], more(BOTH, 500), { camp_not_split: 500 })
    expect(only(loose).notes).toEqual([
      'CampMinder holds $500 more camp aid than the rounds add up to.',
      '$500 of the camp aid is on no one camper.',
    ])
    expect(only(season(2026, [EMMA, LIAM], more(BOTH, 0))).notes).toEqual([])
  })

  // The rounds here are also empty when an outside funder pays the round, or the request it is on was cancelled.
  it('says the camp aid is on no round here when the rounds are empty, not that none is posted', () => {
    const none = { ...EMMA, rounds: [null, null, null], camp_beyond_rounds: 1500 }
    expect(only(season(2027, [none], none, { so_far: true })).notes).toEqual([
      'CampMinder holds $1,500 of camp aid that is on no round here.',
    ])
  })

  it('says why the total is more than the rounds under Across programs too', () => {
    const across = MARCHETTI.across[0]!
    const read = pastSeasons({
      across: [
        {
          ...across,
          year: 2026,
          totals: { ...across.totals, rounds: [1000, null, null], camp_beyond_rounds: 700 },
        },
      ],
    })
    expect(entry(read, 2026, 'Across programs').notes[1]).toBe(
      'CampMinder holds $700 more camp aid than the rounds add up to.'
    )
  })

  it('shows a season whose aid is under Across programs, and there once for both', () => {
    expect(entry(MARCHETTI, 2025).under).toBe(true)
    const [across] = entriesOf(MARCHETTI, 'Across programs')
    expect(across).toMatchObject({ year: 2025, name: { who: 'At Camp and Family Camp together' } })
    expect(across!.notes).toEqual([
      'The 2025 aid was posted with no program and could be for either, so it is shown once for both.',
    ])
  })

  it('says when no program could be told, and when it could be any of three', () => {
    const none = pastSeasons({
      across: [
        {
          ...MARCHETTI.across[0]!,
          programs: [],
          totals: figures(null, null, 500, 0, null),
          aid_without_program: 500,
        },
      ],
    })
    expect(entry(none, 2025, 'Across programs')).toMatchObject({
      name: { who: 'No program known' },
      notes: ['The 2025 aid was posted with no program, and the family was in none that season.'],
    })
    const three = pastSeasons({
      across: [
        {
          ...MARCHETTI.across[0]!,
          programs: ['summer', 'bmitzvah', 'family_camp'],
          aid_without_program: 750,
        },
      ],
    })
    expect(entry(three, 2025, 'Across programs')).toMatchObject({
      name: { who: 'At Camp, TBM and Family Camp together' },
      notes: [
        '$750 of the 2025 aid was posted with no program and could be for any of them, so it is shown once for all.',
      ],
    })
  })

  it('says what is in no figure because nobody has said who pays it', () => {
    expect(undecidedWords(pastSeasons({ undecided: [{ year: 2024, amount: 300 }] }))).toBe(
      'In no figure here: $300 in 2024, posted in CampMinder under a description with no payer set.'
    )
    expect(undecidedWords(THORNQUIST)).toBeNull()
  })
})

describe('pastSeasonsCsv', () => {
  const table = pastSeasonsCsv(MARCHETTI, NAMES)
  const rows = (program: string, year: string) =>
    table.rows.filter((r) => r[0] === program && r[1] === year)

  it('has every season, the earlier ones too, a total line over several campers, and plain numbers', () => {
    expect(table.headers).toEqual([
      'Program',
      'Season',
      'Camper',
      'Session',
      'Nights',
      'Price',
      'Asked',
      'Round 1',
      'Round 2',
      'Round 3',
      'Camp aid',
      'Outside grants',
      "Family's share",
      'Camp %',
      'Grants %',
      'Family %',
      'Note',
    ])
    expect(rows('At Camp', '2026')).toEqual([
      [
        'At Camp',
        '2026',
        '2 campers',
        '',
        '',
        '11380',
        '5000',
        '3600',
        '400',
        '',
        '4000',
        '1000',
        '6380',
        '35',
        '9',
        '56',
        '',
      ],
      [
        'At Camp',
        '2026',
        'Bruno',
        'Session 3',
        '19',
        '6690',
        '3000',
        '2100',
        '400',
        '',
        '2500',
        '1000',
        '3190',
        '37',
        '15',
        '48',
        '',
      ],
      [
        'At Camp',
        '2026',
        'Tamsin',
        'Session 2a',
        '12',
        '4690',
        '2000',
        '1500',
        '',
        '',
        '1500',
        '0',
        '3190',
        '32',
        '0',
        '68',
        '',
      ],
    ])
    expect(rows('Family Camp', '2022')).toHaveLength(1)
  })

  it('carries the notes, a season away, and where the aid went', () => {
    expect(rows('At Camp', '2022')).toEqual([
      ['At Camp', '2022', 'Not at camp', ...Array<string>(14).fill('')],
    ])
    expect(rows('Family Camp', '2027')[0]?.at(-1)).toBe('So far.')
    expect(rows('At Camp', '2025')[0]?.at(-1)).toBe('Aid shown under Across programs.')
    expect(rows('Across programs', '2025')[0]?.slice(2, 13)).toEqual([
      'At Camp and Family Camp together',
      '',
      '',
      '13840',
      '5800',
      '',
      '',
      '',
      '5000',
      '750',
      '8090',
    ])
  })
})
