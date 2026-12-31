/** The words beside the solver settings on Summer > Setup: a value is compared with the one Kindred comes with. */
import type { ChipTone } from '../kit/chipLooks'

export function formatSetting(value: number): string {
  return value.toLocaleString('en-US')
}

export function standardChip(value: number, standard: number): { label: string; tone: ChipTone } {
  if (value === standard) return { label: 'Standard', tone: 'stone' }
  return value > standard
    ? { label: `Above standard (${formatSetting(standard)})`, tone: 'amber' }
    : { label: `Below standard (${formatSetting(standard)})`, tone: 'sky' }
}

export interface SettingMeaning {
  /** Written behind the number: "1.75x". */
  unit: string
  /** What the solver does with the value the setting holds. */
  explain: (value: number) => string
}

// A first wish counts 40 x weight x 10 (bunking/solver/direct_solver.py, add_objective).
const FIRST_WISH = 400

function weightOf(what: string, more = ''): SettingMeaning {
  return {
    unit: 'x',
    explain: (v) =>
      (v === 1
        ? `1x: ${what} counts the same as a request with no weight of its own, ${FIRST_WISH} points as a first wish.`
        : `${formatSetting(v)}x: ${what} counts ${formatSetting(v)} times a request with no weight of its own, so ${formatSetting(Math.round(FIRST_WISH * v))} points as a first wish instead of ${FIRST_WISH}.`) +
      more,
  }
}

function pointsFor(effect: string, atZero: string): SettingMeaning {
  return {
    unit: ' points',
    explain: (v) =>
      v === 0
        ? `0: ${atZero}`
        : `${formatSetting(v)} points ${effect} For comparison: a first wish with no weight of its own is worth ${FIRST_WISH}.`,
  }
}

/**
 * What each number does, by category.subcategory.key. A setting that is not here gets no chip, bar
 * or tip: add it together with a sentence that is true in the solver.
 */
export const SETTING_MEANINGS: Partial<Record<string, SettingMeaning>> = {
  'objective.source_multipliers.share_bunk_with': weightOf("a parent's bunk-with request"),
  'objective.source_multipliers.do_not_share_with': weightOf(
    "a parent's keep-apart request",
    ' Staff keep-aparts do not go by this weight.'
  ),
  'objective.source_multipliers.bunking_notes': weightOf(
    'a bunk-with or keep-apart request from the bunking notes'
  ),
  'objective.source_multipliers.internal_notes': weightOf(
    'a bunk-with or keep-apart request from the internal notes'
  ),
  'objective.mutual_request_boost': {
    unit: 'x',
    explain: (v) =>
      v === 1
        ? '1x: a request counts the same whether or not the other camper asked too.'
        : `${formatSetting(v)}x: when two campers ask for each other, each of the two requests counts ${formatSetting(v)} times, on top of its own weight.`,
  },
  'constraint.cabin_minimum_occupancy.penalty': pointsFor(
    'lost for each camper a cabin in use is short of 10.',
    'a cabin short of 10 campers loses no points.'
  ),
  'constraint.level_progression.no_regression_penalty': pointsFor(
    'lost for each camper put in a lower cabin than last year, while Prevent Level Regression is on. That makes it less likely, not impossible.',
    'a lower cabin than last year loses no points.'
  ),
  'constraint.age_spread.preferred_bonus': pointsFor(
    'won for each cabin whose campers are within 18 months of each other.',
    'a cabin of close ages wins no points.'
  ),
}
