import { describe, expect, it } from 'vitest'
import { SETTING_MEANINGS, standardChip } from './settingStandard'

describe('standardChip', () => {
  it.each([
    [1.75, 1.75, 'Standard', 'stone'],
    [1.7, 1.75, 'Below standard (1.75)', 'sky'],
    [1.5, 1, 'Above standard (1)', 'amber'],
    [0, 2000, 'Below standard (2,000)', 'sky'],
    [10000, 2000, 'Above standard (2,000)', 'amber'],
  ])('%s against %s reads %s', (value, standard, label, tone) => {
    expect(standardChip(value, standard)).toEqual({ label, tone })
  })
})

describe('SETTING_MEANINGS', () => {
  it('explains each setting on the page, and no other', () => {
    expect(Object.keys(SETTING_MEANINGS).sort()).toEqual([
      'constraint.age_spread.preferred_bonus',
      'constraint.cabin_minimum_occupancy.penalty',
      'objective.mutual_request_boost',
      'objective.source_multipliers.bunking_notes',
      'objective.source_multipliers.do_not_share_with',
      'objective.source_multipliers.internal_notes',
      'objective.source_multipliers.share_bunk_with',
    ])
  })

  const says = (key: string, value: number) => SETTING_MEANINGS[key]?.explain(value)

  // 40 points x weight x 10 for the first wish: bunking/solver/direct_solver.py, add_objective.
  it.each([
    ['share_bunk_with', "a parent's bunk-with request"],
    ['do_not_share_with', "a parent's keep-apart request"],
    ['bunking_notes', 'a bunk-with or keep-apart request from the bunking notes'],
    ['internal_notes', 'a bunk-with or keep-apart request from the internal notes'],
  ])('%s multiplies the points of its requests', (key, what) => {
    const full = `objective.source_multipliers.${key}`
    expect(says(full, 1.1)).toContain(
      `1.1x: ${what} counts 1.1 times a request with no weight of its own, so 440 points as a first wish instead of 400.`
    )
    expect(says(full, 1)).toContain(
      `1x: ${what} counts the same as a request with no weight of its own, 400 points as a first wish.`
    )
  })

  // They are a rule, which gives way in two cases: bunking/solver/constraints/staff_separation.py.
  it('says that staff keep-aparts do not go by the weight, without promising they are always kept', () => {
    expect(says('objective.source_multipliers.do_not_share_with', 1.5)).toContain(
      'Staff keep-aparts do not go by this weight.'
    )
  })

  it('says the mutual boost multiplies', () => {
    expect(says('objective.mutual_request_boost', 2)).toBe(
      '2x: when two campers ask for each other, each of the two requests counts 2 times, on top of its own weight.'
    )
    expect(says('objective.mutual_request_boost', 1)).toBe(
      '1x: a request counts the same whether or not the other camper asked too.'
    )
  })

  it.each([
    [
      'constraint.cabin_minimum_occupancy.penalty',
      '2,000 points lost for each camper a cabin in use is short of 10.',
      '0: a cabin short of 10 campers loses no points.',
    ],
    [
      'constraint.age_spread.preferred_bonus',
      '2,000 points won for each cabin whose campers are within 18 months of each other.',
      '0: a cabin of close ages wins no points.',
    ],
  ])('%s says what its points are for', (key, at2000, at0) => {
    expect(says(key, 2000)).toBe(
      `${at2000} For comparison: a first wish with no weight of its own is worth 400.`
    )
    expect(says(key, 0)).toBe(at0)
  })
})
