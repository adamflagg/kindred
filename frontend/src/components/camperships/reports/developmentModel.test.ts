/** Development's table in words (spec §9.4; D65, D66, D87, D99, D158; Part C D44, D45). */
import { describe, expect, it } from 'vitest'

import { copyText, csvLines } from '../../../kit/report'
import type { ApiAidDevelopment } from '../../../types/api-types'
import { reportText } from '../../../kit/report'
import {
  BUDGET_ROW,
  DEVELOPMENT,
  DEVELOPMENT_CAMP_FUND,
  DEVELOPMENT_GRANTORS,
  DEVELOPMENT_LIVE,
  DEVELOPMENT_NO_GROUP_REASONS,
  DEVELOPMENT_PAST_FUNDERS,
  DEVELOPMENT_SPLIT_FUNDERS,
} from './developmentFixtures'
import {
  asOfChipWords,
  cappedWords,
  groupsFromWords,
  notPlacedWords,
  roundedWords,
  columnHead,
  developmentTable,
  datedSeasons,
  dayBefore,
  developmentColumns,
  developmentHeading,
  developmentRows,
  funderFacts,
  SECTION_DESCRIPTIONS,
  SUB_LINES,
  columnParam,
} from './developmentModel'

/** The two exports as cells: what Download CSV writes, and what Copy puts on the clipboard. */
const exportOf = (dev: ApiAidDevelopment) =>
  [
    developmentHeading(dev, 'Development report'),
    developmentColumns(dev),
    developmentRows(dev),
  ] as const
const csvOf = (dev: ApiAidDevelopment) =>
  csvLines(...exportOf(dev), 'https://example.com/aid').map((line) => line.map(String))
const copyOf = (dev: ApiAidDevelopment) =>
  copyText(...exportOf(dev))
    .split('\n')
    .map((line) => line.split('\t'))

const texts = (row: { cells: ReadonlyArray<Parameters<typeof reportText>[0]> } | undefined) =>
  (row?.cells ?? []).map(reportText)

describe('the report', () => {
  it('groups the lines Money · Counts · Appeals and cancellations, one row per line', () => {
    expect(developmentRows(DEVELOPMENT).map((r) => [r.kind, texts(r)[0]])).toEqual([
      ['heading', 'Money'],
      ['body', 'Total Awards Granted'],
      ['body', 'Camp awards'],
      ['body', 'Incentive awards'],
      // development-v2: the pools sit under the camp's awards and the outside grants (final audit O1)
      ['body', 'Pool A'],
      ['body', 'Pool B'],
      ['body', '% of need met, Pool A'],
      ['heading', 'Counts'],
      ['body', 'Recipients'],
      ['body', 'Pool A campers'],
      ['body', 'Pool B families'],
      ['body', 'First-time, Pool A'],
      ['body', 'First-time, Pool B'],
      ['body', 'Gender, campers who got money: girl, Pool A'],
      ['heading', 'Appeals and cancellations'],
      ['body', 'Declined enrollment for insufficient aid'],
      ['body', 'Cancelled after an award'],
    ])
  })

  it('draws each section once, Money · Counts · Appeals, when the server sends a line out of its section', () => {
    // The read sends Household-level grant dollars (money) after the counts lines and the gender
    // rows (counts) after the appeals: each still sits under its own section's one heading.
    const late = {
      ...DEVELOPMENT,
      rows: [
        ...DEVELOPMENT.rows,
        {
          ...DEVELOPMENT.rows[0]!,
          key: 'household_level_amount',
          label: 'Household-level grant dollars',
          group: null,
        },
      ],
    }
    const drawn = developmentRows(late).map((r) => [r.kind, texts(r)[0]])
    expect(drawn.filter(([kind]) => kind === 'heading').map(([, text]) => text)).toEqual([
      'Money',
      'Counts',
      'Appeals and cancellations',
    ])
    const money = drawn.findIndex(([, text]) => text === 'Household-level grant dollars')
    expect(money).toBeGreaterThan(drawn.findIndex(([, text]) => text === '% of need met, Pool A'))
    expect(money).toBeLessThan(drawn.findIndex(([, text]) => text === 'Counts'))
  })

  it('has no Group column: the header is Metric and the season columns, short and one line (final mock)', () => {
    expect(developmentColumns(DEVELOPMENT).map((c) => c.header)).toEqual([
      'Metric',
      '2025',
      '2026',
      '2027',
      '2027',
    ])
  })

  const REGISTRY = [
    { key: 'dev_budget', text: 'Budget: the first board-passed.' },
    { key: 'need', text: 'Need and Total Requests: the asks.' },
    { key: 'total_awards_granted', text: 'Total Awards Granted: all money.' },
    { key: 'dev_recipients', text: 'Who counts: attended and got money.' },
    { key: 'first_time', text: 'First-time: no earlier session.' },
    { key: 'past_seasons', text: 'Past seasons: rebuilt.' },
  ]

  it('draws a line with an every-group row once, its note a superscript number from the registry, never in the row', () => {
    const { rows, notes } = developmentTable(DEVELOPMENT, { registry: REGISTRY })
    expect(texts(rows[1])).toEqual([
      'Total Awards Granted',
      '$900,000',
      '$930,000',
      '$2,500',
      '$1,800',
    ])
    expect(rows.every((r) => r.note === undefined)).toBe(true)
    // the server's own definition text no longer numbers a row: the six registry notes do (final mock)
    expect(rows[1]?.ref).toBe(3)
    expect(notes).toEqual(REGISTRY.map((r, i) => ({ n: i + 1, text: r.text })))
    // A registry note that carries its term passes it on, so the notes set it bold.
    const termed = developmentTable(DEVELOPMENT, {
      registry: [{ key: 'dev_budget', term: 'Budget', text: 'Budget: the first board-passed.' }],
    })
    expect(termed.notes).toEqual([
      { n: 1, term: 'Budget', text: 'Budget: the first board-passed.' },
    ])
    expect(rows.filter((r) => texts(r)[0] === 'Recipients')).toHaveLength(1)
    expect(rows.find((r) => texts(r)[0] === 'Recipients')?.ref).toBe(4)
    expect(rows.find((r) => texts(r)[0] === 'Pool A campers')?.ref).toBeUndefined()
  })

  it('numbers by the registry order, not by the order the rows call for the notes: six, fixed', () => {
    const { rows } = developmentTable(DEVELOPMENT, { registry: REGISTRY })
    const ref = (label: string) => rows.find((r) => texts(r)[0] === label)?.ref
    expect(ref('% of need met, Pool A')).toBe(2)
    expect(ref('First-time, Pool A')).toBe(5)
    expect(ref('First-time, Pool B')).toBe(5)
    expect(ref('Declined enrollment for insufficient aid')).toBe(5)
    expect(ref('Gender, campers who got money: girl, Pool A')).toBe(4)
    expect(ref('Camp awards')).toBeUndefined()
  })

  it('marks Budget¹, requests and need², Total/outside/Grants/Average³, who counts⁴ and first-time/appeals⁵ (the mock)', () => {
    const budget = { ...DEVELOPMENT_LIVE, rows: [...DEVELOPMENT_LIVE.rows, BUDGET_ROW] }
    const extra = (key: string, section: 'money' | 'counts' | 'appeals') => ({
      ...DEVELOPMENT.rows[0]!,
      key,
      section,
      label: key,
      group: null,
    })
    const keys: Array<[string, 'money' | 'counts' | 'appeals', number | undefined]> = [
      ['budget', 'money', 1],
      ['total_requests', 'money', 2],
      ['need_met', 'money', 2],
      ['total_awards', 'money', 3],
      ['outside_awards', 'money', 3],
      ['awards', 'money', 3],
      ['average_award', 'money', 3],
      ['camp_awards', 'money', undefined],
      ['recipients', 'counts', 4],
      ['families', 'counts', 4],
      ['shared_households', 'counts', undefined],
      ['teens', 'counts', 4],
      ['youth', 'counts', 4],
      ['adults', 'counts', undefined],
      ['teen_programs', 'counts', undefined],
      ['gender_recipients', 'counts', 4],
      ['gender_enrolled', 'counts', 4],
      ['household_level_lines', 'counts', 4],
      ['household_level_amount', 'counts', 4],
      ['first_time', 'counts', 5],
      ['returning', 'counts', 5],
      ['appeals_submitted', 'appeals', 5],
      ['appeals_in_full', 'appeals', 5],
      ['appeals_in_part', 'appeals', 5],
      ['appeals_approved', 'appeals', 5],
      ['declined_insufficient', 'appeals', 5],
      ['cancelled_medical', 'appeals', undefined],
    ]
    const dev = {
      ...budget,
      rows: keys.map(([key, section]) => extra(key, section)),
    }
    const { rows } = developmentTable(dev, { registry: REGISTRY })
    const got = Object.fromEntries(
      rows.filter((r) => r.kind === 'body').map((r) => [texts(r)[0], r.ref])
    )
    for (const [key, , n] of keys) expect(got[key], key).toBe(n)
  })

  it('draws no numbers, and lists no notes, while the registry has not loaded', () => {
    const { rows, notes } = developmentTable(DEVELOPMENT)
    expect(rows.every((r) => r.ref === undefined)).toBe(true)
    expect(notes).toEqual([])
  })

  it('describes each section after its name, as the mock does', () => {
    expect(SECTION_DESCRIPTIONS).toEqual({
      money: "all money: the camp's awards (its match included) and every outside grant",
      counts:
        'campers who attended and got money from any source, once per program; Weekend counts families',
      appeals: "the camp's own requests",
    })
    const heads = developmentRows(DEVELOPMENT).filter((r) => r.kind === 'heading')
    expect(heads.map((r) => r.meta)).toEqual(Object.values(SECTION_DESCRIPTIONS))
  })

  it('draws Total Awards Granted and Recipients by group, indented under them, labelled by group', () => {
    const rows = developmentRows(DEVELOPMENT)
    const at = (label: string) => rows.findIndex((r) => texts(r)[0] === label)
    expect(
      rows
        .slice(at('Incentive awards') + 1, at('Incentive awards') + 3)
        .map((r) => [texts(r)[0], r.indent, texts(r)[1]])
    ).toEqual([
      ['Pool A', 1, '$800,000'],
      ['Pool B', 1, '$100,000'],
    ])
    expect(
      rows
        .slice(at('Recipients') + 1, at('Recipients') + 3)
        .map((r) => [texts(r)[0], r.indent, texts(r)[1]])
    ).toEqual([
      ['Pool A campers', 1, '10'],
      ['Pool B families', 1, '4'],
    ])
  })

  it('draws the pools under Total Awards Granted even when no sub-line follows it', () => {
    const bare = {
      ...DEVELOPMENT,
      rows: DEVELOPMENT.rows.filter((r) => r.key !== 'camp_awards' && r.key !== 'incentive_awards'),
    }
    const labels = developmentRows(bare).map((r) => texts(r)[0])
    expect(labels.slice(1, 4)).toEqual(['Total Awards Granted', 'Pool A', 'Pool B'])
  })

  it('indents the money no group holds under Total Awards Granted, as the mock does', () => {
    expect(SUB_LINES['not_in_group_amount']).toBe(1)
    expect(SUB_LINES['not_in_group_awards']).toBe(1)
  })

  it('shows Average award in whole dollars, as the mock does', () => {
    const avg = {
      ...DEVELOPMENT,
      rows: [
        ...DEVELOPMENT.rows,
        {
          ...DEVELOPMENT.rows[2]!,
          key: 'average_award',
          label: 'Average award',
          values: [2744.44, null, 2480.52, null],
        },
      ],
    }
    const row = developmentRows(avg).find((r) => texts(r)[0] === 'Average award')
    expect(texts(row)).toEqual(['Average award', '$2,744', '—', '$2,481', '—'])
  })

  it('draws no group rows under any other line (Camp awards)', () => {
    const labels = developmentRows(DEVELOPMENT).map((r) => texts(r)[0])
    expect(labels.filter((l) => l === 'Camp awards')).toHaveLength(1)
    expect(labels.indexOf('Camp awards') + 1).toBe(labels.indexOf('Incentive awards'))
  })

  it('reads a kind-limited line "label, Pool A"', () => {
    const { rows } = developmentTable(DEVELOPMENT)
    const row = rows.find((r) => texts(r)[0] === '% of need met, Pool A')
    expect(texts(row)).toEqual(['% of need met, Pool A', '—', '76.5%', '61.2%', '54.0%'])
  })

  it('indents the sub-lines as the mock does (SUB_LINES); gender and cancel-reason rows sit flush', () => {
    expect(SUB_LINES['camp_awards']).toBe(1)
    expect(SUB_LINES['incentive_awards']).toBe(1)
    const rows = developmentRows(DEVELOPMENT)
    const indentOf = (label: string) => rows.find((r) => texts(r)[0] === label)?.indent
    expect(indentOf('Camp awards')).toBe(1)
    expect(indentOf('Incentive awards')).toBe(1)
    expect(indentOf('Total Awards Granted')).toBe(0)
    // final mock critic pass: flush, so they no longer read as children of the row above
    expect(indentOf('Cancelled after an award')).toBe(0)
    expect(indentOf('Gender, campers who got money: girl, Pool A')).toBe(0)
  })

  it('heads each column short and on one line, its long form in the title, its basis in the group (final mock)', () => {
    const heads = DEVELOPMENT.columns.map((c) => columnHead(c, DEVELOPMENT))
    expect(heads[0]).toEqual({
      header: '2025',
      title: "2025: rebuilt from that season's Campership sheet and CampMinder",
    })
    expect(heads[1]).toEqual({
      header: '2026',
      title: '2026: as reported, the figures sent to funders',
    })
    expect(heads[2]).toEqual({
      header: '2027',
      sub: 'live · Jun 3',
      title: "2027, live: the dashboard's decisions as of Jun 3",
    })
    expect(heads[3]?.header).toBe('2027')
    expect(heads[3]?.sub).toBe('as of Mar 9')
    const closed = { ...DEVELOPMENT.columns[2]!, season: 2026, label: '2026' }
    expect(columnHead(closed, DEVELOPMENT)).toEqual({
      header: '2026',
      sub: 'closed',
      title: "2026, closed: reproduced by the dashboard from finance's repaired sheet",
    })
  })

  it("heads the report year's own column “closed” once its season is, never live (CSD-2)", () => {
    const own = DEVELOPMENT_LIVE.columns[2]!
    expect(columnHead(own, DEVELOPMENT_LIVE, true)).toEqual({
      header: '2027',
      sub: 'closed',
      title: "2027, closed: the dashboard's decisions at the season's end",
    })
    const dev = {
      ...DEVELOPMENT_LIVE,
      year: 2026,
      columns: [{ ...own, season: 2026, label: '2026' }],
    }
    const [, column] = developmentColumns(dev, null, { closed: true })
    expect(column).toMatchObject({
      sub: 'closed',
      title: "2026, closed: reproduced by the dashboard from finance's repaired sheet",
      width: 104, // a closed column's width: only "live · Jun 3" needs more
    })
    // a past day's column keeps its day
    expect(columnHead(DEVELOPMENT.columns[3]!, DEVELOPMENT, true).sub).toBe('as of Mar 9')
  })

  it('groups the columns Past seasons, As reported (note 6 on each) and The dashboard (a stronger rule before it)', () => {
    const closed = { ...DEVELOPMENT.columns[2]!, season: 2026, label: '2026' }
    const dev = {
      ...DEVELOPMENT_LIVE,
      columns: [...DEVELOPMENT_LIVE.columns.slice(0, 2), closed, DEVELOPMENT_LIVE.columns[2]!],
    }
    const cols = developmentColumns(dev, null, { pastNote: 6 })
    expect(cols.map((c) => c.group)).toEqual([
      undefined,
      'Past seasons',
      'As reported',
      'The dashboard',
      'The dashboard',
    ])
    expect(cols.map((c) => c.groupNote)).toEqual([undefined, 6, 6, undefined, undefined])
    expect(cols.map((c) => c.divider)).toEqual([
      undefined,
      undefined,
      undefined,
      'before',
      undefined,
    ])
    expect(cols.slice(1).every((c) => c.width !== undefined)).toBe(true)
    expect(cols[3]?.sub).toBe('closed')
    // without the registry's note there is no mark pointing at nothing
    expect(developmentColumns(dev)[1]?.groupNote).toBeUndefined()
  })

  it('marks note 6 once over several past seasons', () => {
    const earlier = { ...DEVELOPMENT_LIVE.columns[0]!, season: 2024, label: '2024' }
    const dev = { ...DEVELOPMENT_LIVE, columns: [earlier, ...DEVELOPMENT_LIVE.columns] }
    const cols = developmentColumns(dev, null, { pastNote: 6 })
    expect(cols.map((c) => c.groupNote)).toEqual([undefined, 6, undefined, 6, undefined])
  })

  it('says in a copied table what each group of columns it holds is', () => {
    expect(developmentHeading(DEVELOPMENT, 'Development report').basis).toBe(
      "Past seasons: that season's Campership sheet and CampMinder · As reported: typed once · The dashboard: Posted"
    )
    const priced = { ...DEVELOPMENT, columns: DEVELOPMENT.columns.slice(2) }
    expect(developmentHeading(priced, 'Development report').basis).toBe('The dashboard: Posted')
  })
})

describe('the funder lines in past seasons (owner 2026-12-22)', () => {
  const href = (params: Readonly<Record<string, string>>) =>
    `/aid/money/funders?${new URLSearchParams(params).toString()}`
  const rows = developmentRows(DEVELOPMENT_PAST_FUNDERS, href)
  const at = rows.findIndex((r) => texts(r)[0] === 'Outside grants')
  const lines = rows.slice(at + 1, at + 5)

  it('fill each rebuilt season, zero where it has none, and stay blank as reported', () => {
    expect(lines.map(texts)).toEqual([
      ['Grantor A', '$12,001', '—', '$500'],
      ['Grantor B', '$0', '—', '$250'],
      ['Grantor E', '$27,000', '—', '$0'],
      ['Grantor F', '$1,000', '—', '$0'],
    ])
  })

  it('add up to the season’s outside grants', () => {
    const past = lines.map((r) => r.cells[1]?.value)
    expect(past.reduce((sum: number, v) => sum + Number(v), 0)).toBe(rows[at]?.cells[1]?.value)
  })

  it('give a past-only funder the same facts and link as any other', () => {
    expect(lines[2]?.cells[0]?.title).toBe(
      'Grantor E (another funder · need-based · Pool B) · opens Money › Funders'
    )
    expect(lines[2]?.links).toEqual({ 0: '/aid/money/funders?funder=grantor_e' })
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('fill an as-of column with what each funder had given by that day', () => {
    const withDay = developmentRows({
      ...DEVELOPMENT_PAST_FUNDERS,
      columns: DEVELOPMENT.columns,
      rows: DEVELOPMENT_PAST_FUNDERS.rows.map((r) => ({ ...r, values: [...r.values, 100] })),
      sources: DEVELOPMENT_PAST_FUNDERS.sources.map((s) => ({
        ...s,
        past: [...(s.past ?? []), s.name === 'Grantor A' ? 100 : 0],
      })),
      past_sources: (DEVELOPMENT_PAST_FUNDERS.past_sources ?? []).map((s) => ({
        ...s,
        past: [...(s.past ?? []), 0],
      })),
    })
    const i = withDay.findIndex((r) => texts(r)[0] === 'Outside grants')
    expect(texts(withDay[i + 1])).toEqual(['Grantor A', '$12,001', '—', '$500', '$100'])
    expect(texts(withDay[i + 3])).toEqual(['Grantor E', '$27,000', '—', '$0', '$0'])
  })

  it('put a camp match fund with money only in another column under the camp’s awards, not Outside grants', () => {
    const match = {
      ...DEVELOPMENT_PAST_FUNDERS.past_sources![0]!,
      source_key: 'funder:match_m',
      name: 'Match M',
      who_paid: 'the camp' as const,
      past: [null, null, null],
    }
    const all = developmentRows({ ...DEVELOPMENT_PAST_FUNDERS, past_sources: [match] })
    const names = all.map((r) => texts(r)[0])
    expect(names.indexOf('Match M')).toBe(names.indexOf('Camp awards') + 1)
    expect(names.filter((n) => n === 'Match M')).toHaveLength(1)
  })

  it.each([
    [
      'Download CSV',
      csvOf,
      [
        ['27000', '', '0'],
        ['999.50', '', '0'],
      ],
    ],
    [
      'Copy',
      copyOf,
      [
        ['$27,000', '—', '$0'],
        ['$1,000', '—', '$0'],
      ],
    ],
  ])('%s follows the screen, and nothing from 2026 on moves', (_, exported, pastOnly) => {
    const before = exported(DEVELOPMENT_GRANTORS)
    const after = exported(DEVELOPMENT_PAST_FUNDERS)
    const added = after.filter((line) => /^Grantor [EF]/.test(line[0] ?? ''))
    expect(added.map((line) => line.slice(1))).toEqual(pastOnly)
    // every line there was, in its order, with only the rebuilt season's cell changed
    const kept = after.filter((line) => !added.includes(line))
    const but2025 = (table: string[][]) => table.map((line) => line.filter((_v, i) => i !== 1))
    expect(but2025(kept)).toEqual(but2025(before))
    expect(kept).not.toEqual(before)
  })
})

describe('the grantor lines (D3)', () => {
  const rows = developmentRows(DEVELOPMENT_GRANTORS)
  const at = rows.findIndex((r) => texts(r)[0] === 'Outside grants')
  const [first, second] = DEVELOPMENT_GRANTORS.sources.filter(
    (s) => s.who_paid === 'another funder'
  )

  it('puts one line per other funder under Outside grants, one level deeper, the camp’s own never', () => {
    expect(at).toBeGreaterThan(0)
    const lines = rows.slice(at + 1, at + 3)
    expect(lines.map((r) => texts(r)[0])).toEqual(['Grantor A', 'Grantor B'])
    expect(lines.map((r) => r.indent)).toEqual([
      (rows[at]?.indent ?? 0) + 1,
      (rows[at]?.indent ?? 0) + 1,
    ])
    expect(rows.some((r) => texts(r)[0] === "The camp's awards")).toBe(false)
  })

  it('states the facts on the line itself: incentive or need-based, the pool by short name, or “needs a group”', () => {
    expect(funderFacts([first!])).toEqual({
      kind: 'incentive',
      pool: { short: 'Pool A', full: 'Pool A' },
      noGroup: null,
      noFunder: false,
    })
    expect(funderFacts([second!])).toEqual({
      kind: 'need-based',
      pool: null,
      noGroup: 'needs a group',
      noFunder: false,
    })
    // the short name is the program's own: Camp & Quest reads C&Q, Weekend Programs reads Weekend
    expect(
      funderFacts([{ ...first!, group: 'camp_quest', group_label: 'Camp & Quest' }]).pool
    ).toEqual({ short: 'C&Q', full: 'Camp & Quest' })
    expect(
      funderFacts([{ ...first!, group: 'weekend', group_label: 'Weekend Programs' }]).pool?.short
    ).toBe('Weekend')
  })

  it('says “needs a group” only when the funder has none (owner ruling 2026-12-08)', () => {
    const named = (name: string) =>
      DEVELOPMENT_NO_GROUP_REASONS.sources.find((s) => s.name === name)!
    const [grouped, several] = [named('Grantor C'), named('Grantor D')]
    // a line in no group whose funder pays for one group: no pill, plain “no group”
    expect(funderFacts([grouped])).toMatchObject({ pool: null, noGroup: 'no group' })
    // a funder paying for two groups: its unplaced line has none, and says so
    expect(funderFacts([several])).toMatchObject({ pool: null, noGroup: 'several groups' })
    const lines = developmentRows(DEVELOPMENT_NO_GROUP_REASONS)
    const title = (name: string) => lines.find((r) => texts(r)[0] === name)?.cells[0]?.title
    expect(title('Grantor C')).toBe('Grantor C (another funder · need-based · no group)')
    expect(title('Grantor D')).toBe('Grantor D (another funder · need-based · several groups)')
  })

  it('says “no funder yet” for a description no funder claims', () => {
    const unmapped = { ...first!, source_key: 'unmapped_award', name: 'Unmapped Award' }
    expect(funderFacts([unmapped]).noFunder).toBe(true)
    expect(funderFacts([first!]).noFunder).toBe(false)
  })

  it('titles the cell with the name, every fact, and where it opens; “another funder” rides there', () => {
    const href = (params: Readonly<Record<string, string>>) =>
      `/aid/money/funders?${new URLSearchParams(params).toString()}`
    const linked = developmentRows(DEVELOPMENT_GRANTORS, href)
    expect(linked[at + 1]?.cells[0]).toMatchObject({
      title: 'Grantor A (another funder · incentive · Pool A) · opens Money › Funders',
    })
    expect(linked[at + 2]?.cells[0]).toMatchObject({
      title: 'Grantor B (another funder · need-based · needs a group) · opens Money › Funders',
    })
    // a user who can't open Funders: the same words, without the destination
    expect(rows[at + 1]?.cells[0]).toMatchObject({
      title: 'Grantor A (another funder · incentive · Pool A)',
    })
    expect(rows[at + 1]?.note).toBeUndefined()
  })

  it('draws the cell as the name with its facts at the right (a display), and “no funder yet” in the title', () => {
    expect(rows[at + 1]?.cells[0]?.display).toBeDefined()
    const unmapped = developmentRows({
      ...DEVELOPMENT_GRANTORS,
      sources: [{ ...first!, source_key: 'unmapped_award', name: 'Unmapped Award' }],
    })
    const i = unmapped.findIndex((r) => texts(r)[0] === 'Outside grants')
    expect(unmapped[i + 1]?.cells[0]?.title).toBe(
      'Unmapped Award (another funder · incentive · Pool A · no funder yet)'
    )
  })

  it('shows the amount only in the read’s own season, dashboard column, as of the figures day', () => {
    expect(texts(rows[at + 1])).toEqual(['Grantor A', '—', '—', '$500'])
    expect(texts(rows[at + 2])).toEqual(['Grantor B', '—', '—', '$250'])
    // the as-of column (same season, an earlier day) is nothing there too
    const withDay = developmentRows({
      ...DEVELOPMENT,
      rows: [
        ...DEVELOPMENT.rows,
        ...DEVELOPMENT_GRANTORS.rows
          .filter((r) => r.key === 'outside_awards')
          .map((r) => ({ ...r, values: [...r.values, 100] })),
      ],
      sources: DEVELOPMENT_GRANTORS.sources,
    })
    const i = withDay.findIndex((r) => texts(r)[0] === 'Outside grants')
    expect(texts(withDay[i + 1])).toEqual(['Grantor A', '—', '—', '$500', '—'])
  })

  it('draws no lines, and no source table, when the read has no Outside grants line or no funder', () => {
    expect(developmentRows(DEVELOPMENT_LIVE).some((r) => texts(r)[0] === 'Grantor A')).toBe(false)
    const none = developmentRows({
      ...DEVELOPMENT_GRANTORS,
      sources: DEVELOPMENT_GRANTORS.sources.filter((s) => s.who_paid === 'the camp'),
    })
    expect(none.some((r) => texts(r)[0]?.startsWith('Grantor'))).toBe(false)
  })

  it('links each funder line to Money › Funders when given the link: its funder, or Needs a decision', () => {
    const href = (params: Readonly<Record<string, string>>) =>
      `/aid/money/funders?${new URLSearchParams(params).toString()}`
    const linked = developmentRows(
      {
        ...DEVELOPMENT_GRANTORS,
        sources: [
          ...DEVELOPMENT_GRANTORS.sources,
          { ...second!, source_key: 'unmapped_award_2027', name: 'Unmapped Award 2027' },
        ],
      },
      href
    )
    const i = linked.findIndex((r) => texts(r)[0] === 'Outside grants')
    expect(linked[i + 1]?.links).toEqual({ 0: '/aid/money/funders?funder=grantor_a' })
    expect(linked[i + 2]?.links).toEqual({ 0: '/aid/money/funders?funder=grantor_b' })
    // Who-pays PR 3: Money › Funders has no "No funder yet" view; a line no fund claims is in Needs a decision.
    expect(linked[i + 3]?.links).toEqual({ 0: '/aid/money/funders?show=decide' })
    // without a link (a user who can't open Funders) the lines are plain words
    expect(rows[at + 1]?.links).toBeUndefined()
  })

  it('carries each funder line’s facts into the CSV, so two lines of one funder stay apart', () => {
    const csv = csvLines(
      {
        title: 'Development report',
        season: 2027,
        figuresOn: '2027-06-03',
        live: true,
        basis: 'mixed',
      },
      developmentColumns(DEVELOPMENT_GRANTORS),
      rows,
      '/x'
    )
    expect(csv.some((line) => line[0] === 'Grantor A (another funder · incentive · Pool A)')).toBe(
      true
    )
    expect(
      csv.some((line) => line[0] === 'Grantor B (another funder · need-based · needs a group)')
    ).toBe(true)
  })
})

describe('one line per funder (owner 2026-12-22)', () => {
  const dev = DEVELOPMENT_SPLIT_FUNDERS
  const rows = developmentRows(dev)
  const isFunder = (r: { key: string }) => r.key.startsWith('grantor-')
  const under = (table: typeof rows, label: string) => {
    const from = table.slice(table.findIndex((r) => texts(r)[0] === label) + 1)
    return from.slice(
      0,
      from.findIndex((r) => !isFunder(r))
    )
  }
  const outside = under(rows, 'Outside grants')
  const titleOf = (table: typeof rows, name: string) =>
    table.find((r) => texts(r)[0] === name)?.cells[0]?.title

  const partsOf = (name: string) => {
    const [first, ...others] = dev.sources.filter((s) => s.name === name)
    return [first!, ...others] as const
  }

  it('adds a funder’s groups up in every column: a null only where every part is null, $0 stays $0', () => {
    expect(outside.map(texts)).toEqual([
      // two groups and no group
      ['Grantor A', '$500', '—', '$1,350', '$810'],
      // this season in one group, only past money in the other
      ['Grantor B', '$500', '—', '$600', '$0'],
      // the same funder's incentive money stays apart
      ['Grantor B', '$50', '—', '$300', '$0'],
      // a group plus no group
      ['Grantor C', '$100', '—', '$250', '$0'],
      ['Grantor D', '$0', '—', '$80', '$0'],
      // past-only, in two groups and in one
      ['Grantor E', '$900', '—', '$0', '$0'],
      ['Grantor F', '$700', '—', '$0', '$0'],
    ])
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length)
  })

  it('a null beside a figure counts as nothing, not as a blank', () => {
    const [none, one] = [{ past: [null, null, null, null] }, { past: [5, null, null, null] }]
    const parts = dev.sources.filter((s) => s.name === 'Grantor A').slice(0, 2)
    const mixed = developmentRows({
      ...dev,
      sources: [
        { ...parts[0]!, ...none },
        { ...parts[1]!, ...one },
      ],
      past_sources: [],
    })
    expect(under(mixed, 'Outside grants').map(texts)).toEqual([
      ['Grantor A', '$5', '—', '$1,100', '—'],
    ])
  })

  // Owner 2026-12-22: amounts change year to year, so no amount may decide where a funder stands.
  const named = (
    name: string,
    over: Partial<(typeof dev.sources)[number]> = {}
  ): (typeof dev.sources)[number] => ({
    ...dev.sources[0]!,
    name,
    source_key: `funder:${name.toLowerCase()}`,
    ...over,
  })
  const namesUnder = (table: typeof rows, label: string) =>
    under(table, label).map((r) => texts(r)[0])

  it('lists this season’s and past-only funders in one alphabetical list, ignoring case', () => {
    const mixed = developmentRows({
      ...dev,
      sources: [named('delta'), named('Bravo')],
      past_sources: [named('charlie', { amount: 0 }), named('Alpha', { amount: 0 })],
    })
    expect(namesUnder(mixed, 'Outside grants')).toEqual(['Alpha', 'Bravo', 'charlie', 'delta'])
  })

  it('orders camp match funds by name too', () => {
    const fund = (name: string) => named(name, { who_paid: 'the camp', incentive: true })
    const mixed = developmentRows({
      ...dev,
      sources: [fund('Match Z')],
      past_sources: [fund('match a')],
    })
    expect(namesUnder(mixed, 'Camp awards')).toEqual(['match a', 'Match Z'])
  })

  it('keeps that order whatever the amounts, and whichever funders this season has', () => {
    const resized = (s: (typeof dev.sources)[number], at: number) => ({
      ...s,
      amount: at * 1000,
      past: s.past?.map((v) => (v === null ? null : at * 1000)) ?? [],
    })
    const other = developmentRows({
      ...dev,
      sources: [...(dev.past_sources ?? []), ...dev.sources.slice(0, 3)].reverse().map(resized),
      past_sources: dev.sources.slice(3).reverse().map(resized),
    })
    for (const label of ['Camp awards', 'Outside grants']) {
      expect(under(other, label).map((r) => r.key)).toEqual(under(rows, label).map((r) => r.key))
    }
  })

  it('breaks a tie on the name by need-based before incentive, then by the funder’s key', () => {
    const twins = [
      named('Twin', { source_key: 'funder:a', incentive: true }),
      named('Twin', { source_key: 'funder:c' }),
      named('twin', { source_key: 'funder:b' }),
    ]
    const tied = developmentRows({ ...dev, sources: twins, past_sources: [] })
    expect(under(tied, 'Outside grants').map((r) => r.key)).toEqual([
      'grantor-another funder-need-based-funder:b',
      'grantor-another funder-need-based-funder:c',
      'grantor-another funder-incentive-funder:a',
    ])
  })

  it('merges a camp fund the same way, under the camp’s awards', () => {
    expect(under(rows, 'Camp awards').map(texts)).toEqual([['Match M', '—', '—', '$600', '$200']])
    expect(titleOf(rows, 'Match M')).toBe(
      'Match M (the camp · incentive · Camp & Quest, Weekend Programs) · 2027: Camp & Quest $400, Weekend Programs $200'
    )
  })

  it('keeps the same funder’s money apart when a different side paid it', () => {
    const paid = dev.sources.find((s) => s.name === 'Match M')!
    const both = developmentRows({
      ...dev,
      sources: [paid, { ...paid, who_paid: 'another funder' }],
      past_sources: [],
    })
    expect(both.filter((r) => texts(r)[0] === 'Match M')).toHaveLength(2)
    // each first under its own total, and still two rows to React
    expect(new Set(both.map((r) => r.key)).size).toBe(both.length)
  })

  it('moves no other row: every group, Money in no group and each total read as they did', () => {
    const rest = rows.filter((r) => !isFunder(r))
    expect(rest).toEqual(developmentRows({ ...dev, sources: [], past_sources: [] }))
    expect(rest.map(texts)).toContainEqual(['Camp & Quest', '$9,000', '$9,500', '$4,300', '$900'])
    expect(rest.map(texts)).toContainEqual(['Money in no group', '$100', '—', '$230', '$10'])
  })

  it('adds up to Outside grants in every worked-out column', () => {
    const total = rows.find((r) => texts(r)[0] === 'Outside grants')
    for (const at of [1, 3, 4]) {
      const sum = outside.reduce(
        (cents, r) => cents + Math.round(Number(r.cells[at]?.value) * 100),
        0
      )
      expect(sum / 100).toBe(total?.cells[at]?.value)
    }
  })

  it('names the groups in the report’s order, short on screen and full in the title', () => {
    const [summer, weekend] = partsOf('Match M')
    const facts = funderFacts([weekend!, summer], dev.groups)
    expect(facts.pool).toEqual({
      short: 'C&Q, Weekend',
      full: 'Camp & Quest, Weekend Programs',
    })
    expect(facts.noGroup).toBeNull()
    // a group the report year no longer has comes after its own
    const old = { ...summer, group: 'old_pool', group_label: 'Old Pool' }
    expect(funderFacts([old, summer, weekend!], dev.groups).pool?.short).toBe(
      'C&Q, Weekend, Old Pool'
    )
  })

  it('says in the title that part is in no group, and never hides “needs a group”', () => {
    const facts = (name: string) => funderFacts(partsOf(name), dev.groups)
    expect(facts('Grantor A')).toMatchObject({
      pool: { short: 'C&Q, Weekend' },
      noGroup: 'no group',
    })
    expect(facts('Grantor C')).toMatchObject({ pool: { short: 'C&Q' }, noGroup: 'needs a group' })
    expect(titleOf(rows, 'Grantor A')).toBe(
      'Grantor A (another funder · need-based · Camp & Quest, Weekend Programs · part in no group) · 2027: Camp & Quest $1,000, Weekend Programs $250, no group $100'
    )
    expect(titleOf(rows, 'Grantor C')).toBe(
      'Grantor C (another funder · need-based · Camp & Quest · part in no group · needs a group) · 2027: Camp & Quest $200, no group $50'
    )
    // all of it in no group: today's words
    expect(titleOf(rows, 'Grantor D')).toBe(
      'Grantor D (another funder · need-based · several groups)'
    )
  })

  it('splits only this season’s money, and only what there is of it', () => {
    // B's Weekend money is all in 2025, E has none this season
    expect(titleOf(rows, 'Grantor B')).toBe(
      'Grantor B (another funder · need-based · Camp & Quest, Weekend Programs) · 2027: Camp & Quest $600'
    )
    expect(titleOf(rows, 'Grantor E')).toBe(
      'Grantor E (another funder · need-based · Camp & Quest, Weekend Programs)'
    )
    const linked = developmentRows(dev, () => '/aid/money/funders')
    expect(titleOf(linked, 'Grantor B')).toMatch(
      / · 2027: Camp & Quest \$600 · opens Money › Funders$/
    )
  })

  it('writes the CSV as the screen draws it: one line per funder, its groups in the name cell', () => {
    const funders = csvOf(dev).filter((line) => /^(Grantor|Match) /.test(line[0] ?? ''))
    expect(funders).toEqual([
      ['Match M (the camp · incentive · Camp & Quest, Weekend Programs)', '', '', '600', '200'],
      [
        'Grantor A (another funder · need-based · Camp & Quest, Weekend Programs · part in no group)',
        '500',
        '',
        '1350.30',
        '810',
      ],
      [
        'Grantor B (another funder · need-based · Camp & Quest, Weekend Programs)',
        '500',
        '',
        '600',
        '0',
      ],
      ['Grantor B (another funder · incentive · Camp & Quest)', '50', '', '300', '0'],
      [
        'Grantor C (another funder · need-based · Camp & Quest · part in no group · needs a group)',
        '100',
        '',
        '250',
        '0',
      ],
      ['Grantor D (another funder · need-based · several groups)', '0', '', '80', '0'],
      [
        'Grantor E (another funder · need-based · Camp & Quest, Weekend Programs)',
        '900',
        '',
        '0',
        '0',
      ],
      ['Grantor F (another funder · need-based · Camp & Quest)', '700', '', '0', '0'],
    ])
  })
})

describe('the Budget row (D2)', () => {
  it('draws first in Money, whatever place the server sends it, its label and dollars as sent', () => {
    const late = { ...DEVELOPMENT_LIVE, rows: [...DEVELOPMENT_LIVE.rows, BUDGET_ROW] }
    const rows = developmentRows(late)
    expect(rows[0]?.kind).toBe('heading')
    expect(texts(rows[0])).toEqual(['Money'])
    expect(texts(rows[1])).toEqual(['Budget', '$1,000,000', '$1,050,000', '$1,200,000'])
    expect(rows[1]?.indent).toBe(0)
    expect(rows.filter((r) => texts(r)[0] === 'Budget')).toHaveLength(1)
    expect(texts(rows[2])[0]).toBe('Total Awards Granted')
  })

  it('draws nothing, no placeholder, when the read sends no budget', () => {
    expect(developmentRows(DEVELOPMENT_LIVE).map((r) => texts(r)[0])).not.toContain('Budget')
    expect(texts(developmentRows(DEVELOPMENT_LIVE)[1])[0]).toBe('Total Awards Granted')
  })
})

describe('the on-demand column (D1)', () => {
  const MARCH = { season: 2027, day: '2027-03-09' }

  it('is addressed as <season>:<day>', () => {
    expect(columnParam(MARCH)).toBe('2027:2027-03-09')
  })

  it('draws the column asked for as 2027 with “Mar 9 · not saved” under it, tinted, and no other column so', () => {
    const columns = developmentColumns(DEVELOPMENT, MARCH)
    expect(columns[4]).toMatchObject({
      header: '2027',
      sub: 'Mar 9 · not saved',
      tone: 'decided',
      group: 'The dashboard',
    })
    expect(columns[4]?.title).toContain('recomputed from dated records for you only, never saved')
    expect(columns[4]?.title).toContain('reads "—", never an estimate')
    expect(columns.map((c) => c.tone)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'decided',
    ])
    expect(developmentColumns(DEVELOPMENT).some((c) => c.sub?.includes('not saved'))).toBe(false)
    expect(
      developmentColumns(DEVELOPMENT, { season: 2027, day: '2027-04-12' }).some((c) =>
        c.sub?.includes('not saved')
      )
    ).toBe(false)
  })

  it('words the chip “2027 as of Mar 9 · not saved”', () => {
    expect(asOfChipWords(MARCH)).toBe('2027 as of Mar 9 · not saved')
  })

  it("offers the report's own P seasons from 2027, newest first (D67)", () => {
    expect(datedSeasons(DEVELOPMENT)).toEqual([2027])
    const earlierP = {
      season: 2026,
      basis: 'P' as const,
      as_of: '2026-09-01',
      rebuilt: false,
      label: '2026',
      not_rebuilt: [],
    }
    expect(datedSeasons({ ...DEVELOPMENT, columns: [...DEVELOPMENT.columns, earlierP] })).toEqual([
      2027,
    ])
  })

  it('offers a past day only: the latest is the day before today, across a month and a year', () => {
    expect(dayBefore('2027-04-12')).toBe('2027-04-11')
    expect(dayBefore('2027-03-01')).toBe('2027-02-28')
    expect(dayBefore('2028-01-01')).toBe('2027-12-31')
  })
})

describe('the capped-requests line (Rule M)', () => {
  const withCapped = (counts: Array<number | undefined>) => ({
    ...DEVELOPMENT,
    columns: DEVELOPMENT.columns.map((c, i) => {
      const n = counts[i]
      const copy = { ...c }
      if (n === undefined) delete copy.requests_capped
      else copy.requests_capped = n
      return copy
    }),
  })

  it('says one request above its session’s cost counted at the cost, for the column that has one', () => {
    expect(cappedWords(DEVELOPMENT)).toBe(
      "Total Requests and % of need met: 1 request above its session's cost counted at the cost (2027)."
    )
  })

  it('says requests and their, in the plural', () => {
    expect(cappedWords(withCapped([0, 0, 3, 0]))).toBe(
      "Total Requests and % of need met: 3 requests above their session's cost counted at the cost (2027)."
    )
  })

  it('gives one clause per column, in column order, with one prefix and one final period', () => {
    expect(cappedWords(withCapped([0, 0, 3, 1]))).toBe(
      "Total Requests and % of need met: 3 requests above their session's cost counted at the cost (2027); 1 request above its session's cost counted at the cost (2027 as of Mar 9)."
    )
  })

  it('is null when every column is 0 or missing', () => {
    expect(cappedWords(withCapped([0, 0, 0, 0]))).toBeNull()
    expect(cappedWords(withCapped([undefined, undefined, undefined, undefined]))).toBeNull()
  })
})

describe('the groups-from line (#53: a report year with no approved rules follows the newest approved groups)', () => {
  it("is the server's sentence, with its period, when the read names groups_from", () => {
    const dev = {
      ...DEVELOPMENT,
      not_built: [
        ...DEVELOPMENT.not_built,
        { figure: 'groups_from', reason: "Groups follow 2026's rules until 2027's are approved" },
      ],
    }
    expect(groupsFromWords(dev)).toBe("Groups follow 2026's rules until 2027's are approved.")
  })

  it('is null when the report year has its own approved groups', () => {
    expect(groupsFromWords(DEVELOPMENT)).toBeNull()
  })
})

describe('the awards a past day cannot place (owner ruling 2026-12-23)', () => {
  const withLeftOut = (n: number): ApiAidDevelopment => ({
    ...DEVELOPMENT,
    columns: DEVELOPMENT.columns.map((c, i) => (i === 3 ? { ...c, awards_not_placed: n } : c)),
  })

  it('names the column and how many requests it leaves out', () => {
    expect(notPlacedWords(withLeftOut(2))).toBe(
      "2027 as of Mar 9 leaves out what CampMinder had posted by then on 2 requests: the dashboard can't place it on that day."
    )
    expect(notPlacedWords(withLeftOut(1))).toContain('on 1 request:')
  })

  it('is null when every posted award is placed', () => {
    expect(notPlacedWords(withLeftOut(0))).toBeNull()
    expect(notPlacedWords(DEVELOPMENT)).toBeNull()
  })
})

describe("a camp fund's line and the incentive part of the total", () => {
  const rows = developmentRows(DEVELOPMENT_CAMP_FUND)
  const at = (label: string) => rows.findIndex((r) => texts(r)[0] === label)
  const href = (params: Readonly<Record<string, string>>) =>
    `/aid/money/funders?${new URLSearchParams(params).toString()}`

  it('draws incentive as a direct part of the total, after the camp and outside parts and their lines', () => {
    const incentive = at('Incentive awards')
    expect(rows[incentive]?.indent).toBe(1)
    expect(incentive).toBeGreaterThan(at('Grantor B'))
    expect(incentive).toBeGreaterThan(at('Fictional Match'))
    expect(at('Camp awards')).toBeLessThan(at('Fictional Match'))
    expect(at('Fictional Match')).toBeLessThan(at('Outside grants'))
  })

  it("puts the camp fund's line right under the camp's awards, one level deeper, in the read's own column", () => {
    const camp = at('Camp awards')
    expect(texts(rows[camp + 1])).toEqual(['Fictional Match', '—', '—', '$600'])
    expect(rows[camp + 1]?.indent).toBe((rows[camp]?.indent ?? 0) + 1)
  })

  it('titles it with its facts, links it to Money › Funders, and never says "no funder yet"', () => {
    const linked = developmentRows(DEVELOPMENT_CAMP_FUND, href)
    const line = linked[at('Camp awards') + 1]
    expect(line?.cells[0]).toMatchObject({
      title: 'Fictional Match (the camp · incentive · Pool A) · opens Money › Funders',
    })
    expect(line?.links).toEqual({ 0: '/aid/money/funders?' })
  })

  it("draws no line for the camp's own awards", () => {
    const labels = rows.map((r) => texts(r)[0])
    expect(labels).not.toContain("The camp's awards")
    expect(developmentRows(DEVELOPMENT_GRANTORS).map((r) => texts(r)[0])).not.toContain(
      'Fictional Match'
    )
  })
})

describe('the whole-dollar note (owner 2026-12-24)', () => {
  const inDollars = (figure: number) => {
    const [row] = DEVELOPMENT.rows.filter((r) => r.unit === 'dollars')
    if (row === undefined) throw new Error('fixture')
    return developmentRows({ ...DEVELOPMENT, rows: [{ ...row, values: [figure] }], sources: [] })
  }

  it('says why a total can look $1 off, only where a figure has cents', () => {
    expect(roundedWords(inDollars(1200.4))).toBe(
      'Shown in whole dollars, added up with the cents, so a total can look $1 off.'
    )
    expect(roundedWords(inDollars(1200))).toBeNull()
  })
})
