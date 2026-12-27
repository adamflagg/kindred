/**
 * The four verdicts' colour, order and column words, in one place.
 *
 * `classify_push` emits `add | match | conflict | remove` for write-ins
 * (kindred#2477) and `compare_placements` emits the same four words for
 * placements (kindred#2478 §5). Two dialogs render them, and the ruling that
 * made them share a vocabulary is undone the moment they stop sharing a
 * palette: an amber conflict on one screen and a red one on the other reads
 * as two different kinds of answer.
 *
 * What differs comes first and what agrees comes last, folded (owner,
 * 2026-12-26, look review 4: "The list says it").
 */
import type { SidesTone } from '../../kit/SidesList'

export type Verdict = 'add' | 'match' | 'conflict' | 'remove'

export const VERDICT_ORDER: readonly Verdict[] = ['conflict', 'add', 'remove', 'match']

export const VERDICT_TONE: Record<Verdict, SidesTone> = {
  conflict: 'amber',
  add: 'ok',
  remove: 'red',
  match: 'stone',
}

/** The two sides, named once over their columns. */
export const PLAN_AND_CAMPMINDER = ['In this plan', 'In CampMinder'] as const
