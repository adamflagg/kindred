/**
 * Round 1 with the camp's match, as the calculator itself emits it: the steps below are its own output for the
 * match cases of tests/unit/bunking/financial_aid/test_round1.py (`_match`, fictional rules and figures), so the
 * receipt's words are tested on real arithmetic. Regenerate from there; don't edit a figure by hand.
 */
import type { AidTraceStep } from '../receipt/receiptModel'
import { traceStep } from './aidFixtures'

/** 50% of $1,600 is $800; the $500 match leaves $300. */
export const MATCH_PLAIN: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '1600',
    { source: 'override', resolved: '1600', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '300',
    { pct: '50', cost: '1600', grants: '0', minimum: '108', minimum_uncapped: '108', match: '500' },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '300', { ask: '1000', potential: '300' }, 'match'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '800',
    { r1: '300', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** 50% of $1,600 is $800; the $799 match leaves $1, so the $108 minimum is paid on top of it. */
export const MATCH_MINIMUM: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '1600',
    { source: 'override', resolved: '1600', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '108',
    { pct: '50', cost: '1600', grants: '0', minimum: '108', minimum_uncapped: '108', match: '799' },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '108', { ask: '1000', potential: '108' }, 'match'),
  traceStep('r1_match', 'Match', '799', {}, null),
  traceStep(
    'total',
    'Total award',
    '907',
    { r1: '108', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '799' },
    null
  ),
]

/** 50% of $4,000 less the $500 match is $1,500; the family asked for $1,000. */
export const MATCH_ASK: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '4000',
    { source: 'catalog', resolved: '4000', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '1500',
    { pct: '50', cost: '4000', grants: '0', minimum: '108', minimum_uncapped: '108', match: '500' },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '1000', { ask: '1000', potential: '1500' }, 'ask'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '1500',
    { r1: '1000', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** A program outside the grants offset: 50% of $3,000 is $1,500, held to the $1,000 a $2,000 match leaves of the cost. */
export const MATCH_OUTSIDE: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '3000',
    { source: 'override', resolved: '3000', incentive_reduction: '0' },
    null
  ),
  traceStep('grants', 'Outside grants', '0', {}, null),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '1000',
    {
      pct: '50',
      cost: '3000',
      grants: '0',
      minimum: '108',
      minimum_uncapped: '108',
      match: '2000',
    },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '1000', { ask: '5000', potential: '1000' }, 'match'),
  traceStep('r1_match', 'Match', '2000', {}, null),
  traceStep(
    'total',
    'Total award',
    '3000',
    { r1: '1000', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '2000' },
    null
  ),
]

/** The $1,550 match leaves $50 of the $1,600 cost, less than the $108 minimum. */
export const MATCH_LESS_THAN_MINIMUM: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '1600',
    { source: 'override', resolved: '1600', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '50',
    {
      pct: '50',
      cost: '1600',
      grants: '0',
      minimum: '108',
      minimum_uncapped: '108',
      match: '1550',
    },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '50', { ask: '1000', potential: '50' }, 'match'),
  traceStep('r1_match', 'Match', '1550', {}, null),
  traceStep(
    'total',
    'Total award',
    '1600',
    { r1: '50', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '1550' },
    null
  ),
]

/** The match covers the whole cost: no regular aid. */
export const MATCH_COVERS: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '1600',
    { source: 'override', resolved: '1600', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '0',
    {
      pct: '50',
      cost: '1600',
      grants: '0',
      minimum: '108',
      minimum_uncapped: '108',
      match: '1600',
    },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '0', { ask: '1000', potential: '0' }, 'match'),
  traceStep('r1_match', 'Match', '1600', {}, null),
  traceStep(
    'total',
    'Total award',
    '1600',
    { r1: '0', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '1600' },
    null
  ),
]

/** A $300 outside grant and the $500 match both come off the award. */
export const MATCH_GRANT_AND_MATCH: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '4000',
    { source: 'catalog', resolved: '4000', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '300',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '1200',
    {
      pct: '50',
      cost: '4000',
      grants: '300',
      minimum: '108',
      minimum_uncapped: '108',
      match: '500',
    },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '1200', { ask: '4000', potential: '1200' }, 'match'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '1700',
    { r1: '1200', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** The match and a grant come off the cost before the percentage (offset mode reduce_cost_basis). */
export const MATCH_REDUCE_GRANT: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '4000',
    { source: 'catalog', resolved: '4000', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '1000',
    { count_when: 'committed', offset_mode: 'reduce_cost_basis', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '1250',
    {
      pct: '50',
      cost: '4000',
      grants: '1000',
      minimum: '108',
      minimum_uncapped: '108',
      match: '500',
    },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '1250', { ask: '4000', potential: '1250' }, 'match'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '1750',
    { r1: '1250', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** The $108 minimum is paid with or without the match: it lowered nothing. */
export const MATCH_MIN_UNTOUCHED: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '250000',
    { base: '250000.0', after_dependents: '250000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 6, { adjusted_income: '250000' }, null),
  traceStep(
    'cost',
    'Cost',
    '2000',
    { source: 'catalog', resolved: '2000', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep('r1_pct', 'Round 1 percentage', '2', { table: 'camp', tier: 6, source: 'table' }, null),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '108',
    { pct: '2', cost: '2000', grants: '0', minimum: '108', minimum_uncapped: '108', match: '500' },
    'minimum'
  ),
  traceStep('r1', 'Round 1 award', '108', { ask: '1000', potential: '108' }, 'minimum'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '608',
    { r1: '108', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** 50% of $1,601 less $500 is $300.50, rounded to $301. */
export const MATCH_CENTS: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '60000',
    { base: '60000.0', after_dependents: '60000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 2, { adjusted_income: '60000' }, null),
  traceStep(
    'cost',
    'Cost',
    '1601',
    { source: 'override', resolved: '1601', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep(
    'r1_pct',
    'Round 1 percentage',
    '50',
    { table: 'camp', tier: 2, source: 'table' },
    null
  ),
  traceStep(
    'r1_potential',
    'Round 1 potential',
    '300.5',
    { pct: '50', cost: '1601', grants: '0', minimum: '108', minimum_uncapped: '108', match: '500' },
    'match'
  ),
  traceStep('r1', 'Round 1 award', '301', { ask: '1000', potential: '300.5' }, 'match'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '801',
    { r1: '301', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]

/** Above the income ceiling: no regular aid, but the family still gets the match. */
export const MATCH_CEILING: readonly AidTraceStep[] = [
  traceStep(
    'adjusted_income',
    'Adjusted household income',
    '230000',
    { base: '230000.0', after_dependents: '230000.0', floor: '0' },
    null
  ),
  traceStep('income_tier', 'Income tier', 6, { adjusted_income: '230000' }, null),
  traceStep(
    'cost',
    'Cost',
    '4000',
    { source: 'catalog', resolved: '4000', incentive_reduction: '0' },
    null
  ),
  traceStep(
    'grants',
    'Outside grants',
    '0',
    { count_when: 'committed', offset_mode: 'dollar', late_left_out: 0 },
    null
  ),
  traceStep('r1', 'Round 1 award', '0', {}, 'income_ceiling'),
  traceStep('r1_match', 'Match', '500', {}, null),
  traceStep(
    'total',
    'Total award',
    '500',
    { r1: '0', r2: null, r3: null, top_up: '0', discretionary: '0', r1_match: '500' },
    null
  ),
]
