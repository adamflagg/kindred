/**
 * Money › Funders' who-pays reads, invented, in the server's shapes (`FundsResponse` with `?year=2027`, and
 * `AidSourcesResponse`'s rows with `payer` and `side`). The camp's own fund keeps its migration key `own_aid`;
 * every other fund is generic ("Match Program", "Community Fund A–D"), every pool "Pool A/B", every figure made up.
 *
 * - Camp side: the by-request fund (`own_aid`) and Match Program (Pool A, incentive).
 * - Outside: Community Fund A (Pool A, pays last, five lines: four with money this season), B (no group, so it
 *   needs a decision), C (Pool B, no lines), and D (archived, Pool B, one old line).
 * - Two undecided lines and two not-aid lines.
 */
import type {
  ApiAidFund,
  ApiAidFundTerms,
  ApiAidFunds,
  ApiAidSourceRow,
} from '../../../types/api-types'

export const FUNDS_YEAR = 2027

function terms(
  key: string,
  over: Partial<ApiAidFundTerms> & Pick<ApiAidFundTerms, 'side'>
): ApiAidFundTerms {
  return {
    fund_key: key,
    year: FUNDS_YEAR,
    from_year: 2017,
    by_request: false,
    program_families: [],
    reporting_group: null,
    reporting_group_label: '',
    needs_group: false,
    incentive: false,
    pays_last: false,
    aid_form_question: '',
    changed_at: '2026-11-02T17:00:00Z',
    ...over,
  }
}

function fund(
  key: string,
  name: string,
  over: Partial<ApiAidFundTerms> & Pick<ApiAidFundTerms, 'side'>,
  retiredAt = ''
): ApiAidFund {
  return { key, name, notes: '', retired_at: retiredAt, terms: terms(key, over) }
}

const POOL_A = {
  reporting_group: 'pool_a',
  reporting_group_label: 'Pool A',
  program_families: ['summer', 'quest', 'teen'],
}
const POOL_B = {
  reporting_group: 'pool_b',
  reporting_group_label: 'Pool B',
  program_families: ['family_camp'],
}

export const FUND_OWN = fund('own_aid', 'Camp aid', { side: 'camp', by_request: true })
export const FUND_MATCH = fund('match_program', 'Match Program', {
  side: 'camp',
  incentive: true,
  ...POOL_A,
})
export const FUND_A = fund('community_fund_a', 'Community Fund A', {
  side: 'outside',
  pays_last: true,
  ...POOL_A,
})
export const FUND_B = fund('community_fund_b', 'Community Fund B', {
  side: 'outside',
  needs_group: true,
  incentive: true,
})
export const FUND_C = fund('community_fund_c', 'Community Fund C', { side: 'outside', ...POOL_B })
export const FUND_D = fund(
  'community_fund_d',
  'Community Fund D',
  { side: 'outside', ...POOL_B },
  '2026-01-05T17:00:00Z'
)
/** An archived outside fund with no group: it never asks for a decision. */
export const FUND_E_ARCHIVED_NO_GROUP = fund(
  'community_fund_e',
  'Community Fund E',
  { side: 'outside', needs_group: true },
  '2026-01-05T17:00:00Z'
)

/** Out of order on purpose: the model sorts. */
export const FUNDS: readonly ApiAidFund[] = [
  FUND_C,
  FUND_MATCH,
  FUND_B,
  FUND_D,
  FUND_OWN,
  FUND_A,
  FUND_E_ARCHIVED_NO_GROUP,
]

export const FUNDS_2027: ApiAidFunds = { year: FUNDS_YEAR, funds: [...FUNDS] }

function line(
  over: Partial<ApiAidSourceRow> & Pick<ApiAidSourceRow, 'id' | 'description' | 'payer' | 'side'>
): ApiAidSourceRow {
  return {
    description_key: `key${over.id}`,
    source_name: '',
    source_family: 'other_outside',
    funder_type: 'outside',
    counts_as_aid: true,
    counts_toward_budget: false,
    grantor_key: '',
    implied_program_families: [],
    classified_by: 'staff',
    note: '',
    decided_at: '2026-11-02T17:00:00Z',
    lines: 0,
    amount: 0,
    last_change: null,
    ...over,
  }
}

export const LINE_UNDECIDED_X = line({
  id: 'srcundecided001',
  description: 'New line X',
  payer: '',
  side: 'undecided',
  lines: 3,
  amount: 2100,
})
export const LINE_UNDECIDED_Y = line({
  id: 'srcundecided002',
  description: 'New line Y',
  payer: '',
  side: 'undecided',
})
export const LINE_OWN_SUMMER = line({
  id: 'srcownsummer001',
  description: 'Camp aid · Summer',
  payer: 'own_aid',
  side: 'camp',
  lines: 612,
  amount: 541200,
})
export const LINE_OWN_QUEST = line({
  id: 'srcownquest0002',
  description: 'Camp aid · Quest',
  payer: 'own_aid',
  side: 'camp',
  lines: 48,
  amount: 96500,
})
export const LINE_MATCH = line({
  id: 'srcmatch0000001',
  description: 'Match Program line',
  payer: 'match_program',
  side: 'camp',
  lines: 5,
  amount: 3500,
})
const fundALine = (n: number, lines: number) =>
  line({
    id: `srcfunda000000${String(n)}`,
    description: `Community Fund A - Region ${String(n)}`,
    payer: 'community_fund_a',
    side: 'outside',
    lines,
    amount: lines * 700,
  })
export const LINE_A1 = fundALine(1, 10)
export const LINE_A2 = fundALine(2, 0)
export const LINE_A3 = fundALine(3, 6)
export const LINE_A4 = fundALine(4, 4)
export const LINE_A5 = fundALine(5, 2)
export const LINE_B = line({
  id: 'srcfundb0000001',
  description: 'Community Fund B grant',
  payer: 'community_fund_b',
  side: 'outside',
  lines: 2,
  amount: 2000,
})
export const LINE_D = line({
  id: 'srcfundd0000001',
  description: 'Community Fund D grant',
  payer: 'community_fund_d',
  side: 'outside',
})
export const LINE_MARKER = line({
  id: 'srcmarker000001',
  description: 'Application marker',
  payer: 'not_aid',
  side: 'not_aid',
  counts_as_aid: false,
  lines: 40,
})
export const LINE_PLACEHOLDER = line({
  id: 'srcplaceholder1',
  description: 'Placeholder',
  payer: 'not_aid',
  side: 'not_aid',
  counts_as_aid: false,
})

export const LINES: readonly ApiAidSourceRow[] = [
  LINE_UNDECIDED_X,
  LINE_OWN_SUMMER,
  LINE_A1,
  LINE_MARKER,
  LINE_A2,
  LINE_OWN_QUEST,
  LINE_A3,
  LINE_MATCH,
  LINE_A4,
  LINE_B,
  LINE_A5,
  LINE_D,
  LINE_PLACEHOLDER,
  LINE_UNDECIDED_Y,
]
