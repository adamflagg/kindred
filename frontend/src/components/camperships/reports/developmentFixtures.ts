/**
 * Reports › Development fixtures (slice 4): an invented report in the shape of `DevelopmentResponse`.
 * Groups and funders carry invented labels ("Pool A", "Grantor A"); every figure is invented. No row
 * names a family (D66): the shapes carry none.
 */
import type {
  ApiAidDevelopment,
  ApiAidDevelopmentColumn,
  ApiAidDevelopmentRow,
} from '../../../types/api-types'

const column = (over: Partial<ApiAidDevelopmentColumn>): ApiAidDevelopmentColumn => ({
  season: 2027,
  basis: 'P',
  as_of: '2027-06-03',
  rebuilt: false,
  label: '2027',
  not_rebuilt: [],
  requests_capped: 0,
  ...over,
})

const row = (over: Partial<ApiAidDevelopmentRow>): ApiAidDevelopmentRow => ({
  key: 'total_awards',
  section: 'money',
  label: 'Total Awards Granted',
  group: null,
  unit: 'dollars',
  definition: '',
  values: [null, null, null, null],
  ...over,
})

export const DEVELOPMENT: ApiAidDevelopment = {
  year: 2027,
  figures_on: '2027-06-03',
  groups: [
    { key: 'pool_a', label: 'Pool A', kind: 'summer' },
    { key: 'pool_b', label: 'Pool B', kind: 'families' },
  ],
  columns: [
    column({
      season: 2025,
      basis: 'r',
      as_of: '2025-09-29',
      rebuilt: true,
      label: '2025',
    }),
    column({ season: 2026, basis: 'r', as_of: '2026-09-29', label: '2026 (as reported)' }),
    column({
      season: 2027,
      basis: 'P',
      as_of: '2027-06-03',
      label: '2027',
      requests_capped: 1,
    }),
    column({
      season: 2027,
      basis: 'P',
      as_of: '2027-03-09',
      label: '2027 as of Mar 9',
      not_rebuilt: ['declined_insufficient'],
    }),
  ],
  rows: [
    row({ key: 'total_awards', group: 'pool_a', values: [800000, 820000, 2000, 1500] }),
    row({ key: 'total_awards', group: 'pool_b', values: [100000, 110000, 500, 300] }),
    row({
      key: 'total_awards',
      group: null,
      definition: 'Every award, the camp’s and outside grants',
      values: [900000, 930000, 2500, 1800],
    }),
    row({
      key: 'camp_awards',
      label: 'Camp awards',
      group: 'pool_a',
      values: [700000, 720000, 1800, 1300],
    }),
    row({
      key: 'camp_awards',
      label: 'Camp awards',
      group: null,
      values: [800000, 820000, 2200, 1600],
    }),
    row({
      key: 'incentive_awards',
      label: 'Incentive awards',
      group: null,
      values: [50000, 60000, 100, 80],
    }),
    row({
      key: 'need_met',
      label: '% of need met',
      group: 'pool_a',
      unit: 'percent',
      values: [null, 76.5, 61.2, 54],
    }),
    row({
      key: 'recipients',
      section: 'counts',
      label: 'Recipients',
      group: 'pool_a',
      unit: 'count',
      definition: 'People with an award this season',
      values: [10, 11, 12, 9],
    }),
    row({
      key: 'recipients',
      section: 'counts',
      label: 'Recipients',
      group: 'pool_b',
      unit: 'count',
      definition: 'People with an award this season',
      values: [4, 5, 6, 3],
    }),
    row({
      key: 'recipients',
      section: 'counts',
      label: 'Recipients',
      group: null,
      unit: 'count',
      definition: 'People with an award this season',
      values: [14, 16, 18, 12],
    }),
    row({
      key: 'first_time',
      section: 'counts',
      label: 'First-time',
      group: 'pool_a',
      unit: 'count',
      definition: 'No summer session at camp in any earlier season from 2017',
      values: [null, null, 1, 1],
    }),
    row({
      key: 'first_time',
      section: 'counts',
      label: 'First-time',
      group: 'pool_b',
      unit: 'count',
      definition: 'No family camp in any earlier season',
      values: [null, null, 2, 2],
    }),
    row({
      key: 'gender_recipients',
      section: 'counts',
      label: 'Gender, campers who got money: girl',
      group: 'pool_a',
      unit: 'count',
      values: [null, null, 5, 4],
    }),
    row({
      key: 'declined_insufficient',
      section: 'appeals',
      label: 'Declined enrollment for insufficient aid',
      group: null,
      unit: 'count',
      values: [0, 0, 3, null],
    }),
    row({
      key: 'cancelled_after_award',
      section: 'appeals',
      label: 'Cancelled after an award',
      group: null,
      unit: 'count',
      values: [1, 1, 2, null],
    }),
  ],
  sources: [
    {
      source_key: '',
      name: "The camp's awards",
      who_paid: 'the camp',
      incentive: false,
      group: 'pool_a',
      group_label: 'Pool A',
      amount: 1500,
      awards: 1,
    },
    {
      source_key: 'funder:grantor_a',
      name: 'Grantor A',
      who_paid: 'another funder',
      incentive: true,
      group: 'pool_a',
      group_label: 'Pool A',
      amount: 500,
      awards: 1,
    },
  ],
  not_built: [
    {
      figure: 'need_met_history',
      reason:
        '% of need met before 2026 shows only where it was reported: no per-round asks exist to compute it',
    },
  ],
}

/** The live read: no on-demand column, so the first three columns only (the fourth is `?column=`'s). */
export const DEVELOPMENT_LIVE: ApiAidDevelopment = {
  ...DEVELOPMENT,
  columns: DEVELOPMENT.columns.slice(0, 3),
  rows: DEVELOPMENT.rows.map((r) => ({ ...r, values: r.values.slice(0, 3) })),
}

/** The budget row the Development read sends beside the money lines (API proposal 2): dollars, no group. */
export const BUDGET_ROW: ApiAidDevelopmentRow = row({
  key: 'budget',
  label: 'Budget',
  group: null,
  values: [1000000, 1050000, 1200000],
})

/**
 * The read with an every-group `outside_awards` line, so the grantor lines have a line to sit under.
 * Sources: the camp's own (never a line), a funder with a group, and one that needs a group.
 */
export const DEVELOPMENT_GRANTORS: ApiAidDevelopment = {
  ...DEVELOPMENT_LIVE,
  rows: [
    ...DEVELOPMENT_LIVE.rows,
    row({
      key: 'outside_awards',
      label: 'Outside grants',
      group: null,
      values: [40000, 45000, 500],
    }),
  ],
  sources: [
    ...DEVELOPMENT_LIVE.sources,
    {
      source_key: 'funder:grantor_b',
      name: 'Grantor B',
      who_paid: 'another funder',
      incentive: false,
      group: '',
      group_label: '',
      amount: 250,
      awards: 1,
      needs_group: true,
      several_groups: false,
    },
  ],
}

/**
 * The same read with what its rebuilt 2025 column holds by funder: Grantor A's own dollars, none from Grantor B
 * (zero, not blank), and two funders with money in 2025 only. The four add up to 2025's $40,000 of outside grants.
 */
export const DEVELOPMENT_PAST_FUNDERS: ApiAidDevelopment = {
  ...DEVELOPMENT_GRANTORS,
  sources: DEVELOPMENT_GRANTORS.sources.map((s) => ({
    ...s,
    past: [s.who_paid === 'the camp' ? null : s.name === 'Grantor A' ? 12000.5 : 0, null, null],
  })),
  past_sources: [
    {
      source_key: 'funder:grantor_e',
      name: 'Grantor E',
      who_paid: 'another funder',
      incentive: false,
      group: 'pool_b',
      group_label: 'Pool B',
      amount: 0,
      awards: 0,
      past: [27000, null, null],
    },
    {
      source_key: 'funder:grantor_f',
      name: 'Grantor F',
      who_paid: 'another funder',
      incentive: true,
      group: 'pool_a',
      group_label: 'Pool A',
      amount: 0,
      awards: 0,
      past: [999.5, null, null],
    },
  ],
}

/**
 * Lines in no group whose funder HAS a group (owner ruling 2026-12-08): Grantor C pays for one group, but its line
 * is in none (placed on a session in no pool, or its family attended none of that group), so it needs no group;
 * Grantor D pays for two groups, so its unplaced line has none.
 */
export const DEVELOPMENT_NO_GROUP_REASONS: ApiAidDevelopment = {
  ...DEVELOPMENT_GRANTORS,
  sources: [
    ...DEVELOPMENT_LIVE.sources,
    {
      source_key: 'funder:grantor_c',
      name: 'Grantor C',
      who_paid: 'another funder',
      incentive: false,
      group: '',
      group_label: '',
      amount: 120,
      awards: 1,
      needs_group: false,
      several_groups: false,
    },
    {
      source_key: 'funder:grantor_d',
      name: 'Grantor D',
      who_paid: 'another funder',
      incentive: false,
      group: '',
      group_label: '',
      amount: 80,
      awards: 1,
      needs_group: false,
      several_groups: true,
    },
  ],
}

/**
 * A camp fund's line (a match): the camp's own money under its funder's incentive label. Its source is paid by the
 * camp and keyed by its description, unlike the camp's own awards, whose key is "".
 */
export const DEVELOPMENT_CAMP_FUND: ApiAidDevelopment = {
  ...DEVELOPMENT_GRANTORS,
  // The server's order: camp, outside, then incentive (a part of the total across both).
  rows: [
    ...DEVELOPMENT_GRANTORS.rows.filter((r) => r.key !== 'incentive_awards'),
    ...DEVELOPMENT_GRANTORS.rows.filter((r) => r.key === 'incentive_awards'),
  ],
  sources: [
    ...DEVELOPMENT_GRANTORS.sources,
    {
      source_key: 'fictional match',
      name: 'Fictional Match',
      who_paid: 'the camp',
      incentive: true,
      group: 'pool_a',
      group_label: 'Pool A',
      amount: 600,
      awards: 2,
    },
  ],
}

const funderPart = (
  letter: string,
  group: '' | 'camp_quest' | 'weekend',
  amount: number,
  past: ReadonlyArray<number | null>,
  over: Partial<ApiAidDevelopment['sources'][number]> = {}
): ApiAidDevelopment['sources'][number] => ({
  source_key: `funder:grantor_${letter.toLowerCase()}`,
  name: `Grantor ${letter}`,
  who_paid: 'another funder',
  incentive: false,
  group,
  group_label: { '': '', camp_quest: 'Camp & Quest', weekend: 'Weekend Programs' }[group],
  amount,
  awards: 1,
  past: [...past],
  ...over,
})

/**
 * The server's split by group, in the server's order: this season's by group then key, past-only ones largest first.
 * Columns: 2025 rebuilt, 2026 as reported, 2027 live, 2027 as of Mar 9. Grantor A is in both groups and none; B has
 * need-based money (its Weekend part past only) and incentive money; C has a group and a part that needs one; D is in
 * no group; E (two groups) outranks F only once its parts are added up; Match M is a camp fund in two groups.
 */
export const DEVELOPMENT_SPLIT_FUNDERS: ApiAidDevelopment = {
  ...DEVELOPMENT,
  groups: [
    { key: 'camp_quest', label: 'Camp & Quest', kind: 'summer' },
    { key: 'weekend', label: 'Weekend Programs', kind: 'families' },
  ],
  rows: [
    row({ group: 'camp_quest', values: [9000, 9500, 4300.1, 900] }),
    row({ group: 'weekend', values: [2000, 2100, 650.2, 100] }),
    row({ group: null, values: [12000, 12500, 5180.3, 1010] }),
    row({ key: 'camp_awards', label: 'Camp awards', values: [9250, null, 2600, 200] }),
    row({ key: 'outside_awards', label: 'Outside grants', values: [2750, null, 2580.3, 810] }),
    row({ key: 'incentive_awards', label: 'Incentive awards', values: [50, null, 900, 0] }),
    row({
      key: 'not_in_group_amount',
      label: 'Money in no group',
      values: [100, null, 230, 10],
    }),
  ],
  sources: [
    funderPart('A', '', 100, [0, null, null, 10]),
    funderPart('C', '', 50, [100, null, null, 0], { needs_group: true }),
    funderPart('D', '', 80, [0, null, null, 0], { several_groups: true }),
    funderPart('A', 'camp_quest', 1000.1, [500, null, null, 800]),
    funderPart('B', 'camp_quest', 600, [300, null, null, 0]),
    funderPart('B', 'camp_quest', 300, [50, null, null, 0], { incentive: true }),
    funderPart('C', 'camp_quest', 200, [0, null, null, 0]),
    funderPart('M', 'camp_quest', 400, [null, null, null, 200], {
      source_key: 'fictional match',
      name: 'Match M',
      who_paid: 'the camp',
      incentive: true,
    }),
    funderPart('A', 'weekend', 250.2, [0, null, null, 0]),
    funderPart('M', 'weekend', 200, [null, null, null, 0], {
      source_key: 'fictional match',
      name: 'Match M',
      who_paid: 'the camp',
      incentive: true,
    }),
  ],
  past_sources: [
    funderPart('F', 'camp_quest', 0, [700, null, null, 0]),
    funderPart('E', 'weekend', 0, [500, null, null, 0]),
    funderPart('E', 'camp_quest', 0, [400, null, null, 0]),
    funderPart('B', 'weekend', 0, [200, null, null, 0]),
  ],
}
