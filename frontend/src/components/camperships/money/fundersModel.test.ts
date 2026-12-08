/** Money › Funders' model: who pays each CampMinder line, and each fund's terms for the season (who-pays spec §5, §9). */
import { describe, expect, it, vi } from 'vitest'

import {
  FUND_A,
  FUND_B,
  FUND_MATCH,
  FUND_OWN,
  FUNDS,
  FUNDS_YEAR,
  LINE_A1,
  LINE_A2,
  LINE_A3,
  LINE_A4,
  LINE_A5,
  LINE_B,
  LINE_MARKER,
  LINE_MATCH,
  LINE_OWN_QUEST,
  LINE_UNDECIDED_X,
  LINES,
} from './fundsFixtures'
import {
  canChangeWhoPays,
  consequenceSegments,
  consequenceWords,
  coversWords,
  fundersCounts,
  fundersCsvName,
  fundersRows,
  fundersSwitcher,
  fundTermsOf,
  parseFundersFilter,
  payerIsCampSide,
  termsPatch,
  whoPaysOptions,
  type FundersRow,
} from './fundersModel'

// The camp's name comes from branding, never from code: a fictional one here.
vi.mock('../../../config/branding', () => ({ getCampNameShort: () => 'Camp Alder' }))
const CAMP = 'Camp Alder'

const TERMS = fundTermsOf(FUNDS)

/** Each row as `kind:id`, so an ordering reads at a glance. */
const shape = (rows: readonly FundersRow[]) => rows.map((r) => `${r.kind}:${r.id}`)

const rowsOf = (
  filter: 'all' | 'decide' = 'all',
  query = '',
  view: Parameters<typeof fundersRows>[6] = {}
) => fundersRows(LINES, FUNDS, TERMS, FUNDS_YEAR, filter, query, view)

describe('the order: Needs a decision, own aid, outside A–Z, Not aid, Archived', () => {
  it('lays out every section in the mock’s order, three live lines and a "more" under a long fund', () => {
    expect(shape(rowsOf())).toEqual([
      'needs-decision-head:decide',
      'line:line:srcundecided001',
      'line:line:srcundecided002',
      'caption:caption:own',
      // The by-request fund first, then the camp's other funds A–Z.
      'fund:fund:own_aid',
      'line:line:srcownsummer001',
      'line:line:srcownquest0002',
      'fund:fund:match_program',
      'line:line:srcmatch0000001',
      'caption:caption:outside',
      'fund:fund:community_fund_a',
      // Five lines, four with money this season: the first three live ones, then "more".
      'line:line:srcfunda0000001',
      'line:line:srcfunda0000003',
      'line:line:srcfunda0000004',
      'more:more:community_fund_a',
      'fund:fund:community_fund_b',
      'line:line:srcfundb0000001',
      'fund:fund:community_fund_c',
      'caption:caption:not-aid',
      // Not aid is closed until opened.
      'not-aid-head:not-aid',
    ])
  })

  it('names the sections with the camp’s name from branding', () => {
    const captions = rowsOf().filter((r) => r.kind === 'caption')
    expect(captions.map((c) => [c.title, c.meta])).toEqual([
      [`${CAMP}'s own aid`, 'counts toward the budget'],
      [
        'Outside funders',
        `never in the budget · each lowers ${CAMP}'s award dollar for dollar unless it pays last`,
      ],
      ['Not aid', 'shown so nothing is hidden · never counted'],
    ])
  })

  it('says what a "more" row hides: how many, and how many have nothing this season', () => {
    const more = rowsOf().find((r) => r.kind === 'more')
    expect(more).toMatchObject({
      fundKey: 'community_fund_a',
      hidden: 2,
      lines: 2,
      amount: 1400,
      words: '+ 2 more line names (1 with nothing this season)',
    })
  })

  it('shows every line of an expanded fund, and the not-aid lines once opened', () => {
    const rows = rowsOf('all', '', {
      expanded: new Set(['community_fund_a']),
      notAidOpen: true,
    })
    const ids = shape(rows)
    expect(ids).not.toContain('more:more:community_fund_a')
    expect(ids.filter((id) => id.startsWith('line:line:srcfunda'))).toHaveLength(5)
    expect(ids.slice(-3)).toEqual([
      'not-aid-head:not-aid',
      'line:line:srcmarker000001',
      'line:line:srcplaceholder1',
    ])
  })

  it('lists archived funds only when shown, last, A–Z, each with its lines', () => {
    expect(shape(rowsOf()).some((id) => id.includes('community_fund_d'))).toBe(false)
    const ids = shape(rowsOf('all', '', { showArchived: true }))
    expect(ids.slice(-4)).toEqual([
      'archived-caption:caption:archived',
      'fund:fund:community_fund_d',
      'line:line:srcfundd0000001',
      'fund:fund:community_fund_e',
    ])
    const archived = rowsOf('all', '', { showArchived: true }).find(
      (r) => r.kind === 'archived-caption'
    )
    expect(archived).toMatchObject({
      title: 'Archived',
      meta: 'hidden from the pickers · kept for history',
    })
  })

  it("files each line under its fund's group, label and pays-last for the season", () => {
    const funds = rowsOf().filter((r) => r.kind === 'fund')
    expect(
      funds.map((f) => [f.fund.key, f.side, f.groupWords, f.needsGroup, f.labelWords, f.meta])
    ).toEqual([
      ['own_aid', 'camp', "each request's program", false, 'Need-based', '2 line names'],
      ['match_program', 'camp', 'Pool A', false, 'Incentive', '1 line name'],
      ['community_fund_a', 'outside', 'Pool A', false, 'Need-based', '5 line names · pays last'],
      ['community_fund_b', 'outside', '', true, 'Incentive', '1 line name'],
      ['community_fund_c', 'outside', 'Pool B', false, 'Need-based', '0 line names'],
    ])
    expect(funds.find((f) => f.fund.key === 'own_aid')).toMatchObject({
      lines: 660,
      amount: 637700,
    })
  })

  it('reads only the season’s terms: a terms row for another year is not this season’s', () => {
    const other = TERMS.map((t) => (t.fund_key === 'community_fund_b' ? { ...t, year: 2026 } : t))
    const rows = fundersRows(LINES, FUNDS, other, FUNDS_YEAR, 'all', '', {})
    const b = rows.find((r) => r.kind === 'fund' && r.fund.key === 'community_fund_b')
    expect(b).toMatchObject({ terms: null, needsGroup: false })
  })
})

describe('Needs a decision', () => {
  it('asks for a group of a live outside fund with no group and no group label, whatever needs_group says', () => {
    const bare = {
      ...FUND_A,
      terms: {
        ...FUND_A.terms!,
        reporting_group: null,
        reporting_group_label: '',
        needs_group: false,
      },
    }
    const rows = fundersRows([], [bare], [bare.terms], FUNDS_YEAR, 'all', '', {})
    expect(rows.find((r) => r.kind === 'fund')).toMatchObject({ needsGroup: true })
    expect(fundersCounts([], [bare], [bare.terms], FUNDS_YEAR)).toMatchObject({ needsGroup: 1 })
  })

  it('counts undecided lines plus live outside funds with no group (an archived one never asks)', () => {
    expect(fundersCounts(LINES, FUNDS, TERMS, FUNDS_YEAR)).toEqual({
      funds: 5,
      archived: 2,
      undecided: 2,
      needsGroup: 1,
      needsDecision: 3,
    })
  })

  it('heads the table with what is left to decide and the money waiting on it', () => {
    const head = rowsOf().find((r) => r.kind === 'needs-decision-head')
    expect(head).toMatchObject({
      undecided: 2,
      needsGroup: 1,
      lines: 3,
      amount: 2100,
      words: 'say who pays for 2 line names · give 1 funder a reporting group',
      meta: 'until then a line lowers no award and counts nowhere',
    })
  })

  it('lists an undecided line only here, never under the fund its payer still names', () => {
    const stale = { ...LINES.find((l) => l.side === 'undecided')!, payer: 'community_fund_a' }
    const lines = [...LINES.filter((l) => l.side !== 'undecided'), stale]
    const rows = fundersRows(lines, FUNDS, TERMS, FUNDS_YEAR, 'all', '', {
      expanded: new Set(FUNDS.map((f) => f.key)),
    })
    const where = rows.filter((r) => r.kind === 'line' && r.source.id === stale.id)
    expect(where).toHaveLength(1)
    expect(where[0]).toMatchObject({ fundKey: null })
  })

  it('shows only what needs deciding under its filter: the undecided lines and the funds with no group', () => {
    expect(shape(rowsOf('decide'))).toEqual([
      'needs-decision-head:decide',
      'line:line:srcundecided001',
      'line:line:srcundecided002',
      'fund:fund:community_fund_b',
      'line:line:srcfundb0000001',
    ])
  })

  it('has no head when nothing needs deciding', () => {
    const decided = LINES.filter((l) => l.side !== 'undecided')
    const grouped = TERMS.map((t) => ({
      ...t,
      needs_group: false,
      reporting_group: t.reporting_group ?? 'pool_a',
      reporting_group_label: t.reporting_group_label || 'Pool A',
    }))
    const rows = fundersRows(decided, FUNDS, grouped, FUNDS_YEAR, 'all', '', {})
    expect(rows.some((r) => r.kind === 'needs-decision-head')).toBe(false)
  })

  it('switches between All and Needs a decision, the counts inside, the long words in the title', () => {
    expect(fundersSwitcher(fundersCounts(LINES, FUNDS, TERMS, FUNDS_YEAR))).toEqual([
      { value: 'all', label: 'All', count: 5, title: '5 funders' },
      {
        value: 'decide',
        label: 'Needs a decision',
        count: 3,
        title: '2 lines to decide · 1 funder with no group',
      },
    ])
    expect(parseFundersFilter('decide')).toBe('decide')
    expect(parseFundersFilter('needs-group')).toBe('all')
    expect(parseFundersFilter(null)).toBe('all')
    expect(fundersCsvName(2027, 'decide')).toBe('camperships-money-funders-decide-2027.csv')
  })
})

describe('the order of lines inside a fund', () => {
  // The mock: live lines first, biggest $ this season first, then the lines with nothing this season A–Z. The
  // three shown before "+ N more" are the three biggest, whatever order the server sent.
  const shuffled = [
    ...LINES.filter((l) => l.payer !== 'community_fund_a'),
    LINE_A2,
    LINE_A5,
    LINE_A4,
    LINE_A3,
    LINE_A1,
  ]
  const fundALines = (view: Parameters<typeof fundersRows>[6] = {}, query = '') =>
    fundersRows(shuffled, FUNDS, TERMS, FUNDS_YEAR, 'all', query, view)
      .filter((r) => r.kind === 'line' && r.fundKey === 'community_fund_a')
      .map((r) => (r.kind === 'line' ? r.source.id : ''))

  it('shows the three biggest live lines before "more", whatever the server order', () => {
    expect(fundALines()).toEqual([LINE_A1.id, LINE_A3.id, LINE_A4.id])
  })

  it('lists every line live-first by $ desc, then nothing-this-season A–Z, when opened or searched', () => {
    const blank = { ...LINE_A2, id: 'srcfunda000000z', description: 'Community Fund A - Zeta' }
    const order = [LINE_A1.id, LINE_A3.id, LINE_A4.id, LINE_A5.id, LINE_A2.id, blank.id]
    const rows = fundersRows([blank, ...shuffled], FUNDS, TERMS, FUNDS_YEAR, 'all', '', {
      expanded: new Set(['community_fund_a']),
    })
      .filter((r) => r.kind === 'line' && r.fundKey === 'community_fund_a')
      .map((r) => (r.kind === 'line' ? r.source.id : ''))
    expect(rows).toEqual(order)
    expect(fundALines({}, 'region')).toEqual(order.slice(0, 5))
  })
})

describe('search', () => {
  it('shows nothing, so the table can say so, when nothing matches', () => {
    expect(rowsOf('all', 'zzzqqq')).toEqual([])
    expect(rowsOf('decide', 'zzzqqq')).toEqual([])
    expect(rowsOf('all', 'zzzqqq', { showArchived: true })).toEqual([])
  })

  it('drops a caption with no match under it, and a head whose funder the search leaves out', () => {
    const ids = shape(rowsOf('all', 'fund a'))
    expect(ids).not.toContain('caption:caption:own')
    expect(ids).not.toContain('needs-decision-head:decide')
    expect(ids).toContain('caption:caption:outside')
    // The funder with no group still asks when the search finds it.
    const head = rowsOf('all', 'fund b').find((r) => r.kind === 'needs-decision-head')
    expect(head).toMatchObject({
      undecided: 0,
      needsGroup: 1,
      words: 'give 1 funder a reporting group',
    })
  })

  it('keeps every caption while nothing is searched, empty or not', () => {
    const lines = LINES.filter((l) => l.side !== 'camp')
    const ids = shape(fundersRows(lines, [], [], FUNDS_YEAR, 'all', '', {}))
    expect(ids).toContain('caption:caption:own')
    expect(ids).toContain('caption:caption:outside')
  })

  it('matches a fund by name, showing all its lines', () => {
    const ids = shape(rowsOf('all', 'fund a'))
    expect(ids.filter((id) => id.startsWith('fund:'))).toEqual(['fund:fund:community_fund_a'])
    expect(ids.filter((id) => id.startsWith('line:line:srcfunda'))).toHaveLength(5)
    expect(ids).not.toContain('more:more:community_fund_a')
  })

  it('matches a line by name, keeping its fund and leaving out the rest', () => {
    const ids = shape(rowsOf('all', 'quest'))
    expect(ids.filter((id) => id.startsWith('fund:') || id.startsWith('line:'))).toEqual([
      'fund:fund:own_aid',
      `line:line:${LINE_OWN_QUEST.id}`,
    ])
  })

  it('opens Not aid on a match and finds undecided lines too', () => {
    expect(shape(rowsOf('all', 'marker'))).toContain(`line:line:${LINE_MARKER.id}`)
    const undecided = shape(rowsOf('all', 'line x'))
    expect(undecided).toContain(`line:line:${LINE_UNDECIDED_X.id}`)
    expect(undecided).not.toContain('line:line:srcundecided002')
  })
})

describe('the "Who pays" picker', () => {
  const groups = (o: ReturnType<typeof whoPaysOptions>) => o.map((x) => [x.value, x.label, x.group])

  it("offers the camp's funds, the outside ones A–Z, then Not aid, never an archived fund", () => {
    expect(groups(whoPaysOptions(FUNDS, TERMS, FUNDS_YEAR, true))).toEqual([
      ['own_aid', 'Camp aid', `${CAMP}'s own aid · counts toward the budget`],
      [
        'match_program',
        'Match Program · incentive',
        `${CAMP}'s own aid · counts toward the budget`,
      ],
      [
        'community_fund_a',
        'Community Fund A · pays last',
        `Outside funders · lower ${CAMP}'s award`,
      ],
      ['community_fund_b', 'Community Fund B', `Outside funders · lower ${CAMP}'s award`],
      ['community_fund_c', 'Community Fund C', `Outside funders · lower ${CAMP}'s award`],
      ['not_aid', 'Not aid (never counted)', 'Neither'],
    ])
  })

  it("hides the camp's own funds from someone who may not pick them (development, §9)", () => {
    const values = whoPaysOptions(FUNDS, TERMS, FUNDS_YEAR, false).map((o) => o.value)
    expect(values).toEqual(['community_fund_a', 'community_fund_b', 'community_fund_c', 'not_aid'])
  })

  it('knows a line the camp pays, which only finance may move off it', () => {
    expect(payerIsCampSide(LINE_MATCH)).toBe(true)
    expect(payerIsCampSide(LINE_B)).toBe(false)
    expect(payerIsCampSide(LINE_UNDECIDED_X)).toBe(false)
    expect(canChangeWhoPays(LINE_MATCH, false)).toBe(false)
    expect(canChangeWhoPays(LINE_MATCH, true)).toBe(true)
    expect(canChangeWhoPays(LINE_B, false)).toBe(true)
    expect(canChangeWhoPays(LINE_UNDECIDED_X, false)).toBe(true)
  })
})

describe('what a pick does (the mock’s consequence line)', () => {
  const options = whoPaysOptions(FUNDS, TERMS, FUNDS_YEAR, true)
  const pick = (value: string) => options.find((o) => o.value === value)

  it('asks for a pick while there is none', () => {
    expect(consequenceWords(undefined)).toBe(
      'Pick who pays. Until then it lowers no award and counts nowhere.'
    )
  })

  it("joins the camp's own aid: counts toward the budget", () => {
    expect(consequenceWords(pick(FUND_MATCH.key))).toBe(
      `It joins Match Program: ${CAMP}'s own aid, so it counts toward the budget and comes out of what's left. Reported under Pool A, incentive.`
    )
    expect(consequenceWords(pick(FUND_OWN.key))).toBe(
      `It joins Camp aid: ${CAMP}'s own aid, so it counts toward the budget and comes out of what's left. Reported under each request's program, need-based.`
    )
  })

  it('joins an outside fund: lowers the award dollar for dollar', () => {
    expect(consequenceWords(pick(FUND_B.key))).toBe(
      `It joins Community Fund B: outside money, so it lowers ${CAMP}'s award dollar for dollar and never touches the budget. Reported under no reporting group yet, incentive.`
    )
  })

  it('joins a fund that pays last: the camp awards first', () => {
    expect(consequenceWords(pick(FUND_A.key))).toBe(
      `It joins Community Fund A, which pays last: ${CAMP} awards first and this funder covers what's left. Reported under Pool A, need-based.`
    )
  })

  it('Not aid: never counted', () => {
    expect(consequenceWords(pick('not_aid'))).toBe(
      'Not aid: never counted, never lowers an award. It stays listed under Not aid.'
    )
  })

  // The mock's <b> spans: the same words, with what matters in bold.
  const bold = (value: string | undefined) =>
    consequenceSegments(value === undefined ? undefined : pick(value))
      .filter((s) => s.bold === true)
      .map((s) => s.text)
  const joined = (value: string | undefined) =>
    consequenceSegments(value === undefined ? undefined : pick(value))
      .map((s) => s.text)
      .join('')

  it('bolds what the mock bolds, and the words stay the same', () => {
    expect(bold(undefined)).toEqual([])
    expect(bold('not_aid')).toEqual(['Not aid:'])
    expect(bold(FUND_MATCH.key)).toEqual([
      'Match Program',
      `${CAMP}'s own aid`,
      'counts toward the budget',
    ])
    expect(bold(FUND_A.key)).toEqual(['Community Fund A', 'pays last'])
    expect(bold(FUND_B.key)).toEqual([
      'Community Fund B',
      `lowers ${CAMP}'s award dollar for dollar`,
    ])
    for (const value of [undefined, 'not_aid', FUND_MATCH.key, FUND_A.key, FUND_B.key]) {
      expect(joined(value)).toBe(consequenceWords(value === undefined ? undefined : pick(value)))
    }
  })
})

describe('a fund’s season terms', () => {
  it('says what a group covers in the shared program words, in the family order', () => {
    const names = { summer: 'At Camp', quest: 'Quests', teen: 'Teen Programs' }
    expect(coversWords(['teen', 'summer', 'quest'], names)).toBe(
      'Covers: At Camp, Quests, Teen Programs'
    )
    expect(coversWords(['family_camp'])).toBe('Covers: Family camp')
    expect(coversWords([])).toBe('')
  })

  it('sends only what changed, since an omitted term keeps its stored value', () => {
    const a = FUND_A.terms
    if (a == null) throw new Error('fixture')
    const same = { reportingGroup: 'pool_a', incentive: false, paysLast: true, note: '' }
    expect(termsPatch(a, same)).toEqual({})
    expect(termsPatch(a, { ...same, incentive: true, note: '  new grant rules ' })).toEqual({
      incentive: true,
      note: 'new grant rules',
    })
    expect(termsPatch(a, { ...same, reportingGroup: null, paysLast: false })).toEqual({
      reporting_group: null,
      pays_last: false,
    })
  })

  it('keeps every line under its fund, whatever the order the server sends them in', () => {
    const rows = rowsOf('all', '', { expanded: new Set(['community_fund_a']) })
    const at = (id: string) => rows.findIndex((r) => r.id === id)
    expect(at(`line:${LINE_A5.id}`)).toBeGreaterThan(at(`line:${LINE_A1.id}`))
    expect(at(`line:${LINE_A5.id}`)).toBeLessThan(at('fund:community_fund_b'))
  })
})
